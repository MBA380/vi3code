import {
  parseContext, statusFromEvent, type VcsEvent, type HostResources, type Automation,
  type ThreadServer, type Repository,
} from "./threadDetails";
import { devicePreferences } from "../state/preferences";
import { parseUsageProviders, usageRange, type UsageProvider, type UsageSummary } from "./usage";
import { EffectRpcSocket } from "./rpcClient";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, decodeDataUrlBytes, encodeSpeechPcmRequest } from "./voice";
import { parseInlineImageRefs, toImageContextId } from "../state/composerInlineImages";
import {
  ORCHESTRATION_PROTOCOL_VERSION,
  type ApprovalDecision,
  type AttachTerminalOptions,
  type ThreadMessageRecord,
  type ThreadPlanRecord,
  type ThreadRunRecord,
  type RuntimeRequestRecord,
  type CheckpointRecord,
  type AssetResourceRequest,
  type BackendAdapter,
  type BranchCommitInfo,
  type BranchRefInfo,
  type ChatAttachmentInput,
  type CommandOutputFrame,
  type ComposerContextPayload,
  type ComposerContextRecord,
  type ContentSearchMatch,
  type DesktopEnvironmentBootstrap,
  type DiffFileContentsInput,
  type DiffFileContentsResult,
  type DiffFileStat,
  type DiffPreviewData,
  type FilesystemBrowseEntry,
  type FilesystemBrowseResult,
  type ForceStopThreadResult,
  type GitStackedAction,
  type GitStackedActionOptions,
  type GitStackedActionResult,
  type ImageContextRecord,
  type LaunchThreadOptions,
  type ModelSelection,
  type OlderSettledCount,
  type OlderSettledThreadsInfo,
  type OpenInEditorOptions,
  type PreviewSessionInfo,
  type DesktopPreviewNavStatus,
  type PreviewStreamEvent,
  type PromptSuggestion,
  type TerminalMetadataEvent,
  type ProjectFileEntry,
  type ProjectScript,
  type ProjectShell,
  type ProviderModelInfo,
  type ProviderModelOption,
  type RuntimeMode,
  type ServerConfigSnapshot,
  type ServerInstallationInfo,
  type ServerProviderInfo,
  type ServerProviderSkill,
  type ServerProviderSlashCommand,
  type ServerProviderWorkspaceSnapshot,
  type ShellEvent,
  type TerminalEvent,
  type ThreadGroup,
  type ThreadSearchHit,
  type ThreadShell,
  type ThreadStreamEvent,
  type ThreadTurnDiff,
  type ThreadTurnDiffRepository,
  type ThreadWorkspaceDestination,
  type TurnItem,
  type TurnItemAttachment,
  type VcsStatusInfo,
} from "./types";

const CHECKPOINT_DIFF_TRUNCATED_MARKER = "\n\n[truncated]";

const OAUTH_TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange";
const OAUTH_BOOTSTRAP_TOKEN_TYPE = "urn:t3:params:oauth:token-type:environment-bootstrap";
const OAUTH_ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token";

const MAX_TITLE_SEED_LENGTH = 80;
const MAX_PERSISTED_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const PERSISTED_IMAGE_MIME_RE = /^image\/(gif|jpeg|png|webp)$/i;

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl.length;
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (/;base64$/i.test(header)) {
    const cleanLen = body.replace(/\s+/g, "").length;
    const trimmed = body.trimEnd();
    const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((cleanLen * 3) / 4) - padding);
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(body)).byteLength;
  } catch {
    return body.length;
  }
}

export function deriveTitleSeed(
  text: string,
  attachments?: ReadonlyArray<{ readonly name?: string; readonly mimeType?: string }>,
): string | undefined {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact) {
    return compact.length > MAX_TITLE_SEED_LENGTH
      ? `${compact.slice(0, MAX_TITLE_SEED_LENGTH - 1).trimEnd()}…`
      : compact;
  }
  if (!attachments?.length) return undefined;
  const count = attachments.length;
  if (attachments.every((a) => a.mimeType?.startsWith("audio/"))) {
    return count > 1 ? `${count} audio clips` : "Voice note";
  }
  if (attachments.every((a) => a.mimeType?.startsWith("video/"))) {
    return count > 1 ? `${count} videos` : "Attached video";
  }
  if (attachments.every((a) => a.mimeType?.startsWith("image/"))) {
    return count > 1 ? `${count} images` : "Attached image";
  }
  if (count > 1) return `${count} files`;
  const name = attachments[0]?.name?.trim();
  if (!name) return "Attached file";
  return name.length > MAX_TITLE_SEED_LENGTH
    ? `${name.slice(0, MAX_TITLE_SEED_LENGTH - 1).trimEnd()}…`
    : name;
}

function randomId(prefix: string): string {
  const uuid =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${uuid}`;
}

function normalizeHttpBaseUrl(url: string): string {
  const parsed = new URL(url.trim());
  parsed.pathname = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

function deriveWsBaseUrl(httpBaseUrl: string, explicitWsUrl?: string): string {
  if (explicitWsUrl) {
    const u = new URL(explicitWsUrl);
    if (!u.pathname || u.pathname === "/") u.pathname = "/ws";
    return u.toString();
  }
  const u = new URL(httpBaseUrl);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = "/ws";
  u.search = "";
  u.hash = "";
  return u.toString();
}

async function exchangeBootstrapToken(httpBaseUrl: string, credential: string): Promise<string> {
  const body = new URLSearchParams({
    grant_type: OAUTH_TOKEN_EXCHANGE_GRANT,
    subject_token: credential,
    subject_token_type: OAUTH_BOOTSTRAP_TOKEN_TYPE,
    requested_token_type: OAUTH_ACCESS_TOKEN_TYPE,
    client_label: "vi3code",
    client_device_type: "desktop",
  });
  const res = await fetch(`${httpBaseUrl}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`Token exchange failed (${res.status})`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("Token exchange did not return access_token");
  }
  return data.access_token;
}

async function issueWebSocketTicket(httpBaseUrl: string, bearerToken: string): Promise<string> {
  const headers = { Authorization: `Bearer ${bearerToken}` };
  let res = await fetch(`${httpBaseUrl}/api/auth/websocket-ticket/rpc`, {
    method: "POST",
    headers,
  });
  if (res.status === 404) {
    res = await fetch(`${httpBaseUrl}/api/auth/websocket-ticket`, {
      method: "POST",
      headers,
    });
  }
  if (!res.ok) {
    throw new Error(`Failed to mint WebSocket ticket (${res.status})`);
  }
  const data = (await res.json()) as { ticket?: string };
  if (!data.ticket) {
    throw new Error("Server returned no WebSocket ticket");
  }
  return data.ticket;
}

function isMessage(value: unknown): value is ThreadMessageRecord {
  const record = value as Partial<ThreadMessageRecord> | null;
  return typeof record?.id === "string" && typeof record.role === "string" && typeof record.text === "string";
}

function isPlan(value: unknown): value is ThreadPlanRecord {
  const record = value as Partial<ThreadPlanRecord> | null;
  return typeof record?.id === "string" && (typeof record.markdown === "string" ||
    (record.kind === "todo_list" && Array.isArray(record.steps)));
}

function isRunRecord(value: unknown): value is ThreadRunRecord {
  const record = value as Partial<ThreadRunRecord> | null;
  return Boolean(record && typeof record === "object" && typeof record.id === "string" && typeof record.status === "string");
}

function isRuntimeRequestRecord(value: unknown): value is RuntimeRequestRecord {
  const record = value as Partial<RuntimeRequestRecord> | null;
  return Boolean(record && typeof record === "object" && typeof record.id === "string" && typeof record.status === "string");
}

function isCheckpointRecord(value: unknown): value is CheckpointRecord {
  const record = value as Partial<CheckpointRecord> | null;
  return Boolean(record && typeof record === "object" && typeof record.id === "string");
}

function normalizeRawTurnItems(proj: Record<string, unknown>): TurnItem[] {
  const raw = Array.isArray(proj.turnItems) ? proj.turnItems : [];
  const items: TurnItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = ("item" in entry && entry.item && typeof entry.item === "object"
      ? entry.item
      : entry) as Record<string, unknown>;
    if (typeof item.id === "string" && typeof item.type === "string") {
      items.push(item as unknown as TurnItem);
    }
  }
  return items;
}

function normalizeTurnItems(projection: Record<string, unknown>): TurnItem[] {
  const messages = new Map<string, ThreadMessageRecord>();
  if (Array.isArray(projection.messages)) {
    for (const msg of projection.messages) {
      if (msg && typeof msg === "object") {
        const rec = msg as Record<string, unknown>;
        if (typeof rec.id === "string" && typeof rec.text === "string") {
          messages.set(rec.id, msg as ThreadMessageRecord);
        }
      }
    }
  }

  const hydrateItem = (candidate: TurnItem): TurnItem => {
    if (
      (candidate.type === "user_message" || candidate.type === "assistant_message") &&
      candidate.messageId
    ) {
      const message = messages.get(candidate.messageId);
      if (message) {
        return {
          ...candidate,
          text: candidate.text || message.text,
          ...(!candidate.attachments?.length && message.attachments?.length
            ? { attachments: message.attachments }
            : {}),
          ...(!candidate.createdAt && message.createdAt ? { createdAt: message.createdAt } : {}),
          ...(!candidate.updatedAt && (message.updatedAt ?? message.createdAt)
            ? { updatedAt: message.updatedAt ?? message.createdAt }
            : {}),
        };
      }
    }
    return candidate;
  };

  const rawVisible = Array.isArray(projection.visibleTurnItems)
    ? projection.visibleTurnItems
    : null;
  if (rawVisible) {
    const entries: Array<{ position: number; item: TurnItem }> = [];
    for (let idx = 0; idx < rawVisible.length; idx++) {
      const entry = rawVisible[idx];
      if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        const candidate = (record.item && typeof record.item === "object"
          ? record.item
          : record) as TurnItem;
        if (candidate && typeof candidate.id === "string") {
          const position =
            typeof record.position === "number" ? record.position : (candidate.ordinal ?? idx);
          entries.push({ position, item: hydrateItem(candidate) });
        }
      }
    }
    return entries.sort((a, b) => a.position - b.position).map((e) => e.item);
  }
  const rawTurnItems = Array.isArray(projection.turnItems) ? projection.turnItems : [];
  return (rawTurnItems as TurnItem[])
    .filter((i) => i && typeof i.id === "string")
    .map(hydrateItem)
    .sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
}

function normalizeModelOptions(raw: unknown): Record<string, string | boolean> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const entries = Array.isArray(raw)
    ? raw.map((entry) => [entry?.id, entry?.value])
    : Object.entries(raw);
  const options = new Map<string, string | boolean>();
  for (const [id, value] of entries) {
    if (typeof id !== "string" || !id.trim()) continue;
    if (typeof value === "boolean") options.set(id.trim(), value);
    if (typeof value === "string" && value.trim()) options.set(id.trim(), value.trim());
  }
  return options.size ? Object.fromEntries(options) : undefined;
}

function normalizeOlderSettledCounts(raw: unknown): OlderSettledCount[] {
  if (!Array.isArray(raw)) return [];
  const counts: OlderSettledCount[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.projectId !== "string" || typeof rec.count !== "number" || !Number.isFinite(rec.count)) continue;
    counts.push({ projectId: rec.projectId, count: rec.count });
  }
  return counts;
}

function normalizeOlderSettled(raw: unknown): OlderSettledThreadsInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.before !== "string") return null;
  return {
    before: rec.before,
    asOfSequence: typeof rec.asOfSequence === "number" && Number.isFinite(rec.asOfSequence) ? rec.asOfSequence : 0,
    counts: normalizeOlderSettledCounts(rec.counts),
  };
}

function normalizeThread<T extends Partial<ThreadShell>>(thread: T): T {
  const extra: Record<string, unknown> = {};
  let changed = false;

  if ("snoozedUntil" in thread) {
    const v = thread.snoozedUntil;
    const next = typeof v === "string" ? v : v === null ? null : undefined;
    if (next !== v) {
      extra.snoozedUntil = next;
      changed = true;
    }
  }
  if ("snoozedAt" in thread) {
    const v = thread.snoozedAt;
    const next = typeof v === "string" ? v : v === null ? null : undefined;
    if (next !== v) {
      extra.snoozedAt = next;
      changed = true;
    }
  }
  if ("autoSettleDisabledAt" in thread) {
    const v = thread.autoSettleDisabledAt;
    const next = typeof v === "string" ? v : v === null ? null : undefined;
    if (next !== v) {
      extra.autoSettleDisabledAt = next;
      changed = true;
    }
  }
  if ("tags" in thread) {
    const rawTags = thread.tags;
    if (Array.isArray(rawTags)) {
      extra.tags = rawTags.filter((tag): tag is string => typeof tag === "string");
      changed = true;
    } else if (rawTags !== undefined) {
      extra.tags = [];
      changed = true;
    }
  }
  if ("pendingBackgroundTasks" in thread) {
    const rawTasks = thread.pendingBackgroundTasks;
    if (Array.isArray(rawTasks)) {
      extra.pendingBackgroundTasks = rawTasks.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const rec = entry as Record<string, unknown>;
        if (typeof rec.kind !== "string" || !rec.kind) return [];
        return [
          {
            ...(typeof rec.id === "string" ? { id: rec.id } : {}),
            kind: rec.kind,
            ...(typeof rec.label === "string" ? { label: rec.label } : {}),
            ...(typeof rec.title === "string" ? { title: rec.title } : {}),
            ...(typeof rec.startedAt === "string" ? { startedAt: rec.startedAt } : {}),
            ...(typeof rec.childThreadId === "string" ? { childThreadId: rec.childThreadId } : {}),
          },
        ];
      });
      changed = true;
    } else if (rawTasks !== undefined) {
      extra.pendingBackgroundTasks = [];
      changed = true;
    }
  }
  if ("runningSubagentCount" in thread) {
    const v = thread.runningSubagentCount;
    const next = typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
    if (next !== v) {
      extra.runningSubagentCount = next;
      changed = true;
    }
  }
  if ("latestRunBackgroundWake" in thread) {
    const v = thread.latestRunBackgroundWake;
    const next = typeof v === "boolean" ? v : undefined;
    if (next !== v) {
      extra.latestRunBackgroundWake = next;
      changed = true;
    }
  }

  const sel = thread.modelSelection;
  if (!sel) return changed ? ({ ...thread, ...extra } as T) : thread;
  const instanceId = sel.instanceId ?? sel.provider ?? thread.providerInstanceId;
  return {
    ...thread,
    ...extra,
    modelSelection: {
      ...sel,
      ...(instanceId ? { instanceId } : {}),
      options: normalizeModelOptions(sel.options),
    },
  };
}

function encodeModelSelection(sel: ModelSelection) {
  const options = normalizeModelOptions(sel.options);
  const instanceId = sel.instanceId ?? sel.provider;
  return {
    ...(instanceId ? { instanceId } : {}),
    model: sel.model,
    ...(options ? { options: Object.entries(options).map(([id, value]) => ({ id, value })) } : {}),
  };
}

function normalizePreviewSession(s: Record<string, unknown>, threadId = "", url = ""): PreviewSessionInfo {
  const nav = (s.navStatus ?? {}) as Record<string, unknown>;
  const kind = nav._tag ?? nav.kind;
  return {
    threadId: String(s.threadId ?? threadId),
    tabId: String(s.tabId ?? "tab-1"),
    url: String(nav.url ?? s.url ?? url),
    title: String(nav.title ?? s.title ?? (url || "Browser")),
    loading: kind === "Loading",
    canGoBack: Boolean(s.canGoBack),
    canGoForward: Boolean(s.canGoForward),
    runtime: s.runtime === "desktop" || s.runtime === "server" ? s.runtime : undefined,
    headless: typeof s.headless === "boolean" ? s.headless : undefined,
    profileId: typeof s.profileId === "string" ? s.profileId : undefined,
    reveal: typeof s.reveal === "boolean" ? s.reveal : undefined,
    navStatusKind: kind === "Idle" || kind === "Loading" || kind === "Success" || kind === "LoadFailed" ? kind : undefined,
    errorDescription: typeof nav.description === "string" ? nav.description : undefined,
  };
}

function parseModelOptions(raw: unknown): ProviderModelOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parsed: ProviderModelOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id : "";
    if (!id) continue;
    const label = typeof rec.label === "string" ? rec.label : undefined;
    const role = typeof rec.role === "string" ? rec.role : undefined;
    if (rec.type === "boolean") {
      const currentValue = typeof rec.currentValue === "boolean" ? rec.currentValue : undefined;
      parsed.push({ id, label, role, type: "boolean", values: [true, false], currentValue, default: currentValue ?? false });
      continue;
    }
    if (rec.type === "select" && Array.isArray(rec.options)) {
      const options = rec.options.filter((o) => typeof o?.id === "string" && typeof o.label === "string");
      if (options.length === 0) continue;
      const currentValue = typeof rec.currentValue === "string" ? rec.currentValue : undefined;
      parsed.push({ id, label, role, type: "select", options, values: options.map((o) => o.id),
        currentValue, default: options.find((o) => o.isDefault)?.id ?? currentValue ?? options[0]?.id });
      continue;
    }
    const values = Array.isArray(rec.values)
      ? rec.values.filter((v): v is string | boolean => typeof v === "string" || typeof v === "boolean")
      : [];
    if (!id || values.length === 0) continue;
    parsed.push({
      id,
      label: typeof rec.label === "string" ? rec.label : undefined,
      values,
      default: typeof rec.default === "string" || typeof rec.default === "boolean" ? rec.default : undefined,
    });
  }
  return parsed.length > 0 ? parsed : undefined;
}

function parseProviderModels(rawModels: unknown, profiles?: Record<string, unknown>): ProviderModelInfo[] {
  if (!Array.isArray(rawModels)) return [];
  const models: ProviderModelInfo[] = [];
  for (const m of rawModels) {
    if (!m || typeof m !== "object") continue;
    const rec = m as Record<string, unknown>;
    const id = String(rec.id ?? rec.slug ?? "");
    if (!id) continue;
    const caps = (rec.capabilities ?? {}) as Record<string, unknown>;
    const profile = typeof caps.optionProfileId === "string" ? profiles?.[caps.optionProfileId] : undefined;
    const options = parseModelOptions(caps.optionDescriptors ?? profile ?? caps.options ?? rec.options);
    models.push({
      id,
      label:
        typeof rec.label === "string"
          ? rec.label
          : typeof rec.name === "string"
            ? rec.name
            : undefined,
      favorite: Boolean(rec.favorite),
      ...(typeof rec.supportsAudioInput==="boolean"?{supportsAudioInput:rec.supportsAudioInput}:{}),
      ...(options ? { options } : {}),
    });
  }
  return models;
}

function threadDefaults(value:unknown) {
  const {defaultRuntimeMode,defaultModelSelection,defaultThreadEnvMode} = (value ?? {}) as import("./types").ThreadDefaults;
  return {defaultRuntimeMode,defaultModelSelection,defaultThreadEnvMode};
}

function parseProviderSkills(raw: unknown): ServerProviderSkill[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const skills: ServerProviderSkill[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name !== "string" || !rec.name) continue;
    skills.push({
      name: rec.name,
      ...(typeof rec.description === "string" ? { description: rec.description } : {}),
      ...(typeof rec.path === "string" ? { path: rec.path } : {}),
      ...(typeof rec.scope === "string" ? { scope: rec.scope } : {}),
      ...(typeof rec.enabled === "boolean" ? { enabled: rec.enabled } : {}),
      ...(typeof rec.displayName === "string" ? { displayName: rec.displayName } : {}),
      ...(typeof rec.shortDescription === "string" ? { shortDescription: rec.shortDescription } : {}),
      ...(typeof rec.userInvocationOnly === "boolean" ? { userInvocationOnly: rec.userInvocationOnly } : {}),
      ...(typeof rec.userInvocable === "boolean" ? { userInvocable: rec.userInvocable } : {}),
    });
  }
  return skills;
}

function parseProviderSlashCommands(raw: unknown): ServerProviderSlashCommand[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const commands: ServerProviderSlashCommand[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name !== "string" || !rec.name) continue;
    const rawInput = rec.input && typeof rec.input === "object"
      ? (rec.input as Record<string, unknown>)
      : undefined;
    commands.push({
      name: rec.name,
      ...(typeof rec.description === "string" ? { description: rec.description } : {}),
      ...(rawInput && typeof rawInput.hint === "string" ? { input: { hint: rawInput.hint } } : {}),
    });
  }
  return commands;
}

function parseWorkspaceSnapshots(raw: unknown): ServerProviderWorkspaceSnapshot[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const snapshots: ServerProviderWorkspaceSnapshot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.cwd !== "string" || !rec.cwd) continue;
    const slashCommands = parseProviderSlashCommands(rec.slashCommands);
    const skills = parseProviderSkills(rec.skills);
    snapshots.push({
      cwd: rec.cwd,
      ...(typeof rec.fallbackCwd === "string" ? { fallbackCwd: rec.fallbackCwd } : {}),
      ...(typeof rec.checkedAt === "string" ? { checkedAt: rec.checkedAt } : {}),
      ...(slashCommands ? { slashCommands } : {}),
      ...(rec.slashCommandsPending === true ? { slashCommandsPending: true } : {}),
      ...(skills ? { skills } : {}),
    });
  }
  return snapshots;
}

function parseServerInstallation(raw: unknown): ServerInstallationInfo | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.kind !== "string" || !rec.kind) return undefined;
  return {
    kind: rec.kind,
    ...(typeof rec.command === "string" ? { command: rec.command } : {}),
  };
}

function sanitizeComposerContext(context: ComposerContextPayload): ComposerContextPayload {
  const seen = new Set<string>();
  const records: ComposerContextRecord[] = [];
  for (const rec of context.records) {
    if (seen.has(rec.contextId)) continue;
    seen.add(rec.contextId);
    if (rec.kind === "image") {
      records.push({
        version: 1,
        contextId: rec.contextId,
        kind: "image",
        label: rec.label,
        attachmentId: rec.attachmentId,
        name: rec.name,
        mimeType: rec.mimeType,
        sizeBytes: Math.max(1, Math.round(Number.isFinite(rec.sizeBytes) ? rec.sizeBytes : 1)),
      });
      continue;
    }
    records.push({
      version: 1,
      contextId: rec.contextId,
      kind: "review-comment",
      label: rec.label,
      sectionId: rec.sectionId,
      sectionTitle: rec.sectionTitle,
      filePath: rec.filePath,
      startIndex: rec.startIndex,
      endIndex: rec.endIndex,
      rangeLabel: rec.rangeLabel,
      text: rec.text,
      diff: rec.diff,
      ...(rec.fenceLanguage !== undefined ? { fenceLanguage: rec.fenceLanguage } : {}),
    });
  }
  return { version: 1, records };
}

function buildInlineImageContextRecords(
  text: string,
  inputAttachments: ReadonlyArray<ChatAttachmentInput>,
  outgoingAttachments: ReadonlyArray<unknown>,
  byContextId: Map<string, unknown>,
): ImageContextRecord[] {
  const refs = parseInlineImageRefs(text).filter((ref) => ref.kind === "image");
  if (refs.length === 0) return [];

  const inputByContextId = new Map<string, ChatAttachmentInput>();
  for (const att of inputAttachments) {
    if (att.id) inputByContextId.set(toImageContextId(att.id), att);
  }

  const seen = new Set<string>();
  const records: ImageContextRecord[] = [];
  for (const ref of refs) {
    if (seen.has(ref.contextId)) continue;
    const rawOut =
      byContextId.get(ref.contextId) ??
      outgoingAttachments.find((item) => {
        if (!item || typeof item !== "object") return false;
        const id = (item as { id?: unknown }).id;
        return typeof id === "string" && toImageContextId(id) === ref.contextId;
      });
    if (!rawOut || typeof rawOut !== "object") continue;
    const out = rawOut as {
      id?: unknown;
      name?: unknown;
      mimeType?: unknown;
      sizeBytes?: unknown;
    };
    const attachmentId = typeof out.id === "string" && out.id ? out.id : null;
    if (!attachmentId) continue;
    const input = inputByContextId.get(ref.contextId);
    const rawSize =
      typeof out.sizeBytes === "number" && Number.isFinite(out.sizeBytes) && out.sizeBytes > 0
        ? out.sizeBytes
        : typeof input?.sizeBytes === "number" && Number.isFinite(input.sizeBytes) && input.sizeBytes > 0
          ? input.sizeBytes
          : input?.file?.size
            ? input.file.size
            : input?.dataUrl
              ? estimateDataUrlBytes(input.dataUrl)
              : 1;
    const name =
      typeof out.name === "string" && out.name
        ? out.name
        : input?.name || ref.label;
    const mimeType =
      typeof out.mimeType === "string" && out.mimeType
        ? out.mimeType
        : input?.mimeType || "image/png";
    seen.add(ref.contextId);
    records.push({
      version: 1,
      contextId: ref.contextId,
      kind: "image",
      label: ref.label,
      attachmentId,
      name,
      mimeType,
      sizeBytes: Math.max(1, Math.round(rawSize)),
    });
  }
  return records;
}

function normalizeThreadTurnDiff(
  raw: unknown,
  fallback: { threadId: string; fromTurnCount: number; toTurnCount: number },
): ThreadTurnDiff {
  const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const diff = typeof rec.diff === "string" ? rec.diff : "";
  const rawRepos = Array.isArray(rec.repositories) ? rec.repositories : undefined;
  const repositories: ThreadTurnDiffRepository[] | undefined = rawRepos
    ? rawRepos
        .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
        .map((entry) => ({
          name: typeof entry.name === "string" ? entry.name : "",
          repositoryPath: typeof entry.repositoryPath === "string" ? entry.repositoryPath : "",
          relativePath: typeof entry.relativePath === "string" ? entry.relativePath : "",
          diff: typeof entry.diff === "string" ? entry.diff : "",
        }))
    : undefined;
  const truncated = rec.truncated === true || diff.includes(CHECKPOINT_DIFF_TRUNCATED_MARKER);
  return {
    threadId: typeof rec.threadId === "string" ? rec.threadId : fallback.threadId,
    fromTurnCount: typeof rec.fromTurnCount === "number" ? rec.fromTurnCount : fallback.fromTurnCount,
    toTurnCount: typeof rec.toTurnCount === "number" ? rec.toTurnCount : fallback.toTurnCount,
    diff,
    ...(truncated ? { truncated: true } : {}),
    ...(repositories ? { repositories } : {}),
  };
}

function parseProviderList(
  rawProviders: unknown,
  modelCapabilityProfiles?: Record<string, unknown>,
): ServerProviderInfo[] {
  const providers: ServerProviderInfo[] = [];

  const pushProvider = (rec: Record<string, unknown>, fallbackKey: string) => {
    const runtimeModes = Array.isArray(rec.supportedRuntimeModes)
      ? (rec.supportedRuntimeModes.filter((m): m is RuntimeMode => typeof m === "string"))
      : undefined;
    const skills = parseProviderSkills(rec.skills);
    const slashCommands = parseProviderSlashCommands(rec.slashCommands);
    const workspaceSnapshots = parseWorkspaceSnapshots(rec.workspaceSnapshots);
    providers.push({
      instanceId: String(rec.instanceId ?? rec.id ?? rec.provider ?? fallbackKey),
      driverKind:
        typeof rec.driver === "string"
          ? rec.driver
          : typeof rec.driverKind === "string"
            ? rec.driverKind
            : typeof rec.provider === "string"
              ? rec.provider
              : fallbackKey,
      displayName:
        typeof rec.displayName === "string"
          ? rec.displayName
          : typeof rec.label === "string"
            ? rec.label
            : fallbackKey,
      enabled: rec.enabled !== false,
      status: typeof rec.status === "string" ? rec.status : undefined,
      ...(runtimeModes ? { supportedRuntimeModes: runtimeModes } : {}),
      models: parseProviderModels(rec.models, modelCapabilityProfiles),
      ...(skills ? { skills } : {}),
      ...(slashCommands ? { slashCommands } : {}),
      ...(workspaceSnapshots ? { workspaceSnapshots } : {}),
      ...(typeof rec.workspaceRescannedAt === "string"
        ? { workspaceRescannedAt: rec.workspaceRescannedAt }
        : {}),
    });
  };

  if (Array.isArray(rawProviders)) {
    for (const p of rawProviders) {
      if (p && typeof p === "object") pushProvider(p as Record<string, unknown>, "default");
    }
  } else if (rawProviders && typeof rawProviders === "object") {
    for (const [key, value] of Object.entries(rawProviders as Record<string, unknown>)) {
      if (value && typeof value === "object") pushProvider(value as Record<string, unknown>, key);
    }
  }

  return providers;
}

function mergeWorkspaceSnapshotArrays(
  previous: ReadonlyArray<ServerProviderWorkspaceSnapshot> | undefined,
  incoming: ReadonlyArray<ServerProviderWorkspaceSnapshot> | undefined,
): ReadonlyArray<ServerProviderWorkspaceSnapshot> | undefined {
  if (!incoming?.length) return previous;
  if (!previous?.length) return incoming;
  const byCwd = new Map<string, ServerProviderWorkspaceSnapshot>();
  for (const snap of previous) byCwd.set(snap.cwd, snap);
  for (const snap of incoming) byCwd.set(snap.cwd, snap);
  return Array.from(byCwd.values());
}

function mergeProviderSnapshots(
  previous: ReadonlyArray<ServerProviderInfo> | undefined,
  incoming: ReadonlyArray<ServerProviderInfo>,
): ServerProviderInfo[] {
  if (!previous?.length) return [...incoming];
  const prevById = new Map(previous.map((p) => [p.instanceId, p]));
  return incoming.map((next) => {
    const prev = prevById.get(next.instanceId);
    if (!prev) return next;
    // If the server rescanned the workspace, drop cached on-demand snapshots so callers refetch fresh data.
    const rescanned =
      Boolean(next.workspaceRescannedAt) && next.workspaceRescannedAt !== prev.workspaceRescannedAt;
    const workspaceSnapshots = rescanned
      ? next.workspaceSnapshots
      : mergeWorkspaceSnapshotArrays(prev.workspaceSnapshots, next.workspaceSnapshots);
    return {
      ...next,
      ...(workspaceSnapshots ? { workspaceSnapshots } : {}),
    };
  });
}

function parseServerConfig(raw: unknown): ServerConfigSnapshot {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const env = (data.environment && typeof data.environment === "object"
    ? data.environment
    : {}) as Record<string, unknown>;
  const capabilities = (env.capabilities && typeof env.capabilities === "object"
    ? env.capabilities
    : {}) as Record<string, unknown>;
  const rawProviders = data.providers;
  const providers = parseProviderList(
    rawProviders,
    data.modelCapabilityProfiles as Record<string, unknown> | undefined,
  );

  const settings = (data.settings && typeof data.settings === "object"
    ? data.settings
    : {}) as Record<string, unknown>;
  const rawFavorites = Array.isArray(settings.favorites) ? settings.favorites : [];
  const favoriteModels = rawFavorites
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
    .map((f) => ({
      provider: String(f.provider ?? f.instanceId ?? ""),
      model: String(f.model ?? ""),
    }))
    .filter((f) => f.provider && f.model);

  const serverVersion =
    typeof env.serverVersion === "string"
      ? env.serverVersion
      : typeof data.serverVersion === "string"
        ? data.serverVersion
        : undefined;
  const rawProtocolVersion =
    env.orchestrationProtocolVersion ?? data.orchestrationProtocolVersion;
  const orchestrationProtocolVersion =
    typeof rawProtocolVersion === "number" && Number.isFinite(rawProtocolVersion)
      ? rawProtocolVersion
      : undefined;
  const serverInstallation = parseServerInstallation(
    capabilities.serverInstallation ?? env.serverInstallation ?? data.serverInstallation,
  );
  const rawSelfUpdate =
    capabilities.serverSelfUpdate ?? env.serverSelfUpdate ?? data.serverSelfUpdate;
  const serverSelfUpdate = typeof rawSelfUpdate === "boolean" ? rawSelfUpdate : undefined;

  return {
    environmentId: typeof env.environmentId === "string" ? env.environmentId : undefined,
    label: typeof env.label === "string" ? env.label : undefined,
    cwd: typeof data.cwd === "string" ? data.cwd : undefined,
    hostname: typeof data.hostname === "string" ? data.hostname : undefined,
    ...(serverVersion !== undefined ? { serverVersion } : {}),
    ...(orchestrationProtocolVersion !== undefined ? { orchestrationProtocolVersion } : {}),
    ...(serverInstallation ? { serverInstallation } : {}),
    ...(serverSelfUpdate !== undefined ? { serverSelfUpdate } : {}),
    availableEditors: Array.isArray(data.availableEditors)
      ? data.availableEditors.filter((e): e is string => typeof e === "string")
      : undefined,
    usageProviders: parseUsageProviders(rawProviders),
    defaults: threadDefaults(settings),
    projectDefaults:
      typeof settings.projectSettingsOverrides === "object" &&
      settings.projectSettingsOverrides !== null &&
      !Array.isArray(settings.projectSettingsOverrides)
        ? Object.fromEntries(
            Object.entries(settings.projectSettingsOverrides as Record<string, unknown>).map(
              ([id, value]) => [id, threadDefaults(value)],
            ),
          )
        : {},
    ...(favoriteModels.length > 0 ? { favoriteModels } : {}),
    promptSuggestionsEnabled: settings.promptSuggestionsEnabled === true,
    threadGroupsEnabled: settings.threadGroupsEnabled === true,
    threadGroupsSupported: capabilities.threadGroups === true,
    freshContextSupported: capabilities.freshContext === true,
    pastedSecretFiles: data.pastedSecretFiles === true || capabilities.pastedSecretFiles === true,
    providers,
  };
}

export function detectDesktopBootstrap(): DesktopEnvironmentBootstrap | null {
  try {
    const bridge = window.desktopBridge;
    if (!bridge?.getLocalEnvironmentBootstraps) return null;
    const list = bridge.getLocalEnvironmentBootstraps();
    if (!Array.isArray(list) || list.length === 0) return null;
    return list.find((item) => item.id === "primary" || item.id === "local") ?? list[0] ?? null;
  } catch {
    return null;
  }
}

export interface LiveBackendConfig {
  readonly mode: "desktop" | "remote";
  readonly label: string;
  readonly httpBaseUrl: string;
  readonly wsBaseUrl?: string;
  readonly bearerToken?: string;
  readonly bootstrapToken?: string;
  readonly onDisconnect?: (reason: string) => void;
}

export class T3LiveBackend implements BackendAdapter {
  readonly mode: "desktop" | "remote";
  readonly label: string;
  readonly httpBaseUrl: string;
  private socket: EffectRpcSocket | null = null;
  private cachedConfig: ServerConfigSnapshot | null = null;
  private cachedModelCapabilityProfiles?: Record<string, unknown>;
  private bearerToken: string | undefined;
  private connectGeneration = 0;

  constructor(private readonly config: LiveBackendConfig) {
    this.mode = config.mode;
    this.label = config.label;
    this.httpBaseUrl = normalizeHttpBaseUrl(config.httpBaseUrl);
    this.bearerToken = config.bearerToken;
  }

  async connect(): Promise<void> {
    const gen = ++this.connectGeneration;
    const isStale = () => this.connectGeneration !== gen;
    let bearerToken = this.bearerToken;

    if (!bearerToken && this.mode === "desktop" && window.desktopBridge?.getLocalEnvironmentBearerToken) {
      try {
        const desktopToken = await window.desktopBridge.getLocalEnvironmentBearerToken();
        if (desktopToken) bearerToken = desktopToken;
      } catch {
        // Fall through to bootstrap token exchange if available.
      }
      if (isStale()) return;
    }

    if (!bearerToken && this.config.bootstrapToken) {
      bearerToken = await exchangeBootstrapToken(this.httpBaseUrl, this.config.bootstrapToken);
      if (isStale()) return;
    }

    const wsUrl = new URL(deriveWsBaseUrl(this.httpBaseUrl, this.config.wsBaseUrl));
    wsUrl.searchParams.set("orchestrationProtocol", String(ORCHESTRATION_PROTOCOL_VERSION));
    wsUrl.searchParams.set("clientSurface", this.mode === "desktop" ? "desktop" : "web");

    if (bearerToken) {
      try {
        const ticket = await issueWebSocketTicket(this.httpBaseUrl, bearerToken);
        if (isStale()) return;
        wsUrl.searchParams.set("wsTicket", ticket);
      } catch (err) {
        if (isStale()) return;
        if (!this.config.bootstrapToken) {
          bearerToken = await exchangeBootstrapToken(this.httpBaseUrl, bearerToken);
          if (isStale()) return;
          const ticket = await issueWebSocketTicket(this.httpBaseUrl, bearerToken);
          if (isStale()) return;
          wsUrl.searchParams.set("wsTicket", ticket);
        } else {
          throw err;
        }
      }
    }
    this.bearerToken = bearerToken;

    const socket = new EffectRpcSocket(wsUrl.toString(), {
      onDisconnect: (reason) => {
        if (this.socket !== socket) return;
        this.socket = null;
        this.config.onDisconnect?.(reason);
      },
    });
    try {
      await socket.connect();
    } catch (err) {
      socket.close();
      if (isStale()) return;
      throw err;
    }
    if (isStale()) {
      socket.close();
      return;
    }
    this.socket = socket;
  }

  disconnect(): void {
    this.connectGeneration += 1;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private requireSocket(): EffectRpcSocket {
    if (!this.socket) throw new Error("Not connected to T3 Code server");
    return this.socket;
  }

  private applyRawServerConfig(raw: unknown): ServerConfigSnapshot {
    if (raw && typeof raw === "object" && "modelCapabilityProfiles" in raw) {
      const profiles = (raw as Record<string, unknown>).modelCapabilityProfiles;
      if (profiles && typeof profiles === "object") {
        this.cachedModelCapabilityProfiles = profiles as Record<string, unknown>;
      }
    }
    const parsed = parseServerConfig(raw);
    const mergedProviders = mergeProviderSnapshots(this.cachedConfig?.providers, parsed.providers);
    this.cachedConfig = { ...parsed, providers: mergedProviders };
    return this.cachedConfig;
  }

  async getServerConfig(refresh = false): Promise<ServerConfigSnapshot> {
    if (!refresh && this.cachedConfig) return this.cachedConfig;
    const raw = await this.requireSocket().call("server.getConfig", {});
    return this.applyRawServerConfig(raw);
  }

  async refreshProviderWorkspace(
    instanceId: string,
    cwd: string,
    options?: { readonly fresh?: boolean },
  ): Promise<ReadonlyArray<ServerProviderInfo> | null> {
    const raw = (await this.requireSocket().call("server.refreshProviders", {
      instanceId,
      cwd,
      ...(options?.fresh ? { fresh: true } : {}),
    })) as { providers?: unknown } | null;
    if (!raw || !Array.isArray(raw.providers)) return null;
    const parsed = parseProviderList(raw.providers, this.cachedModelCapabilityProfiles);
    const merged = mergeProviderSnapshots(this.cachedConfig?.providers, parsed);
    if (this.cachedConfig) {
      this.cachedConfig = {
        ...this.cachedConfig,
        providers: merged,
        usageProviders: parseUsageProviders(raw.providers),
      };
    }
    return merged;
  }

  async updateServerSettings(patch: Record<string, unknown>): Promise<void> {
    await this.requireSocket().call("server.updateSettings", { patch });
    this.cachedConfig = null;
  }

  subscribeServerConfig(onUpdate: (config: ServerConfigSnapshot) => void): () => void {
    return this.subscribeWithRetry("subscribeServerConfig", { workspaceSnapshotsOnDemand: true }, (event) => {
      if (event.type === "snapshot" && event.config && typeof event.config === "object") {
        onUpdate(this.applyRawServerConfig(event.config));
      } else if (event.type === "providerStatuses") {
        const payload = event.payload as { providers?: unknown } | undefined;
        if (payload && Array.isArray(payload.providers) && this.cachedConfig) {
          const parsed = parseProviderList(payload.providers, this.cachedModelCapabilityProfiles);
          const merged = mergeProviderSnapshots(this.cachedConfig.providers, parsed);
          this.cachedConfig = {
            ...this.cachedConfig,
            providers: merged,
            usageProviders: parseUsageProviders(payload.providers),
          };
          onUpdate(this.cachedConfig);
        }
      } else if (event.type === "settingsUpdated") {
        void this.getServerConfig(true)
          .then((cfg) => onUpdate(cfg))
          .catch(() => {});
      }
    });
  }

  subscribeUsage(onUpdate: (providers: readonly UsageProvider[]) => void): () => void {
    // Without providerStatusDeltas the server sends the entire ordered provider list.
    return this.subscribeWithRetry("subscribeServerConfig", { workspaceSnapshotsOnDemand: true }, (event) => {
      const data = event.type === "snapshot" ? event.config
        : event.type === "providerStatuses" ? event.payload : null;
      if (!data || typeof data !== "object" || !("providers" in data) || !Array.isArray(data.providers)) return;
      onUpdate(parseUsageProviders(data.providers));
    });
  }

  async getUsageSummary(days: number): Promise<UsageSummary> {
    const range = usageRange(days);
    const raw = await this.requireSocket().call<Partial<Omit<UsageSummary, "range">> | null>(
      "server.getUsageSummary", { ...range, awaitRefresh: true },
    );
    return {
      buckets: Array.isArray(raw?.buckets) ? raw.buckets : [],
      sources: Array.isArray(raw?.sources) ? raw.sources : undefined,
      accessRequests: Array.isArray(raw?.accessRequests) ? raw.accessRequests : undefined,
      range,
    };
  }

  async refreshUsage(fresh: boolean): Promise<void> {
    await this.requireSocket().call("server.refreshProviders", { limitsOnly: true, fresh, omitProviders: true });
  }

  private subscribeWithRetry<T = Record<string, unknown>>(
    tag: string, payload: Record<string, unknown>, onItem: (item: T) => void,
    onStreamEnd?: () => void,
  ): () => void {
    const socket = this.requireSocket();
    const delays = [400, 1200, 3000];
    let attempts = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    const start = () => {
      if (stopped || this.socket !== socket) return;
      unsubscribe = socket.subscribe<T>(
        tag,
        payload,
        (item) => {
          if (stopped || this.socket !== socket) return;
          attempts = 0;
          onItem(item);
        },
        () => {
          if (stopped || this.socket !== socket) return;
          onStreamEnd?.();
          if (stopped || this.socket !== socket) return;
          const delay = delays[attempts++];
          if (delay !== undefined) timer = setTimeout(start, delay);
        },
      );
    };
    start();
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }

  subscribeShell(onEvent: (event: ShellEvent) => void): () => void {
    const socket = this.requireSocket();
    let stopped = false;
    // Replay moves and archive patches that arrive while the archive RPC is in flight.
    let pendingMoves: Map<string, ThreadShell | null> | undefined;
    let pendingArchivePatches: Map<string, Partial<ThreadShell>> | undefined;
    let archiveRetryTimer: ReturnType<typeof setTimeout> | undefined;
    let archiveRetries = 0;
    const loadArchive = async () => {
      clearTimeout(archiveRetryTimer);
      archiveRetryTimer = undefined;
      const moves = new Map<string, ThreadShell | null>();
      const patches = new Map<string, Partial<ThreadShell>>();
      pendingMoves = moves;
      pendingArchivePatches = patches;
      const result = await socket.call<{ threads?: ThreadShell[] }>("orchestration.getArchivedShellSnapshot", {})
        .catch(() => null);
      if (stopped || moves !== pendingMoves || this.socket !== socket) return;
      pendingMoves = undefined;
      pendingArchivePatches = undefined;
      if (!result || !Array.isArray(result.threads)) {
        for (const [id, thread] of moves) {
          if (thread) onEvent({ kind: "thread.updated", location: "archive", thread });
          else onEvent({ kind: "thread.removed", location: "archive", threadId: id });
        }
        if (archiveRetries < 3) {
          archiveRetries += 1;
          archiveRetryTimer = setTimeout(() => {
            if (!stopped && this.socket === socket) void loadArchive();
          }, 1000 * archiveRetries);
        }
        return;
      }
      archiveRetries = 0;
      const threads = new Map<string, ThreadShell>();
      for (const thread of result.threads) {
        if (thread && typeof thread.id === "string") threads.set(thread.id, normalizeThread(thread));
      }
      for (const [id, thread] of moves) {
        if (thread) threads.set(id, thread);
        else threads.delete(id);
      }
      for (const [id, patch] of patches) {
        const existing = threads.get(id);
        if (existing) threads.set(id, { ...existing, ...patch });
      }
      onEvent({ kind: "archive.snapshot", threads: [...threads.values()] });
    };

    const unsubscribe = this.subscribeWithRetry(
      "orchestration.subscribeShell",
      {},
      (item) => {
        if (!item || typeof item !== "object") return;
        const kind = item.kind;
        if (kind === "snapshot" && item.snapshot && typeof item.snapshot === "object") {
          const snap = item.snapshot as Record<string, unknown>;
          const enrichedRoots = Array.isArray(item.resolvedRepositoryIdentityRoots)
            ? item.resolvedRepositoryIdentityRoots
            : [];
          const snapProjects = Array.isArray(snap.projects) ? (snap.projects as ProjectShell[]) : [];

          if (enrichedRoots.length > 0) {
            for (const project of snapProjects) {
              onEvent({ kind: "project.updated", project });
            }
            return;
          }

          onEvent({
            kind: "snapshot",
            snapshot: {
              sequence: Number(snap.snapshotSequence ?? 0),
              projects: snapProjects,
              threads: Array.isArray(snap.threads) ? (snap.threads as ThreadShell[]).map(normalizeThread) : [],
              archivedThreads: Array.isArray(snap.archivedThreads)
                ? (snap.archivedThreads as ThreadShell[]).map(normalizeThread)
                : [],
              olderSettled: normalizeOlderSettled(snap.olderSettled),
            },
          });
          void loadArchive();
        } else if (kind === "project.updated" && item.project) {
          onEvent({ kind: "project.updated", project: item.project as ProjectShell });
        } else if (kind === "project.removed" && typeof item.projectId === "string") {
          onEvent({ kind: "project.removed", projectId: item.projectId });
        } else if ((kind === "thread.updated" || kind === "thread.upserted") && item.thread) {
          const thread = normalizeThread(item.thread as ThreadShell);
          const location = item.location === "archive" ? "archive" : "active";
          pendingMoves?.set(thread.id, location === "archive" ? thread : null);
          pendingArchivePatches?.delete(thread.id);
          onEvent({ kind: "thread.updated", location, thread });
        } else if (kind === "thread.patched" && typeof item.threadId === "string") {
          const location = item.location === "archive" ? "archive" : "active";
          const patch = normalizeThread((item.patch ?? {}) as Partial<ThreadShell>);
          if (location === "archive" && pendingArchivePatches) {
            pendingArchivePatches.set(item.threadId, { ...pendingArchivePatches.get(item.threadId), ...patch });
          }
          onEvent({
            kind: "thread.patched",
            location,
            threadId: item.threadId,
            patch,
          });
        } else if (kind === "thread.removed" && typeof item.threadId === "string") {
          if (item.location === "archive") {
            pendingMoves?.set(item.threadId, null);
            pendingArchivePatches?.delete(item.threadId);
          }
          onEvent({
            kind: "thread.removed",
            location: item.location === "archive" ? "archive" : "active",
            threadId: item.threadId,
          });
        }
      },
    );
    return () => {
      stopped = true;
      clearTimeout(archiveRetryTimer);
      unsubscribe();
    };
  }

  subscribeThread(threadId: string, onEvent: (event: ThreadStreamEvent) => void): () => void {
    return this.subscribeWithRetry(
      "orchestration.subscribeThread",
      {
        threadId,
        acceptTextDeltas: true,
      },
      (item) => {
        if (!item || typeof item !== "object") return;
        const kind = item.kind;
        if (kind === "snapshot" && item.projection && typeof item.projection === "object") {
          const proj = item.projection as Record<string, unknown>;
          const thread = normalizeThread((proj.thread ?? {}) as ThreadShell);
          const items = normalizeTurnItems(proj);
          const rawTurnItems = normalizeRawTurnItems(proj);
          onEvent({
            kind: "snapshot",
            projection: {
              thread,
              items,
              providerContexts: Array.isArray(proj.providerThreads) ? proj.providerThreads.flatMap(parseContext) : [],
              rawTurnItems: rawTurnItems.length > 0 ? rawTurnItems : items,
              runs: Array.isArray(proj.runs) ? proj.runs.filter(isRunRecord) : [],
              runtimeRequests: Array.isArray(proj.runtimeRequests)
                ? proj.runtimeRequests.filter(isRuntimeRequestRecord)
                : [],
              checkpoints: Array.isArray(proj.checkpoints)
                ? proj.checkpoints.filter(isCheckpointRecord)
                : [],
              messages: Array.isArray(proj.messages) ? proj.messages.filter(isMessage) : [],
              plans: Array.isArray(proj.plans) ? proj.plans.filter(isPlan) : [],
              updatedAt: typeof proj.updatedAt === "string" ? proj.updatedAt : undefined,
            },
          });
          return;
        }
        if (kind === "text-delta" && typeof item.id === "string" && typeof item.chunk === "string") {
          const fallbackTs = typeof item.occurredAt === "string" ? item.occurredAt : undefined;
          onEvent({
            kind: "text-delta",
            target:
              item.target === "plan"
                ? "plan"
                : item.target === "message"
                  ? "message"
                  : "turn-item",
            id: item.id,
            chunk: item.chunk,
            mirrorItemId: typeof item.mirrorItemId === "string" ? item.mirrorItemId : undefined,
            updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : fallbackTs,
            mirrorUpdatedAt: typeof item.mirrorUpdatedAt === "string" ? item.mirrorUpdatedAt : fallbackTs,
            offset: typeof item.offset === "number" ? item.offset : undefined,
            done: item.done === true,
          });
          return;
        }
        if ((kind === "event" || kind === "domain-event") && item.event && typeof item.event === "object") {
          const ev = item.event as Record<string, unknown>;
          const evType = typeof ev.type === "string" ? ev.type : "";
          const payload = (ev.payload && typeof ev.payload === "object"
            ? ev.payload
            : {}) as Record<string, unknown>;

          if (evType === "provider-thread.updated") {
            for (const context of parseContext(payload)) onEvent({ kind: "provider-context", context });
            return;
          }
          if (evType === "message.updated" && isMessage(payload)) {
            onEvent({ kind: "message.updated", message: payload });
            return;
          }
          if (evType === "plan.updated" && isPlan(payload)) {
            onEvent({ kind: "plan.updated", plan: payload });
            return;
          }

          // OrchestrationV2DomainEvent: `turn-item.updated` carries OrchestrationV2TurnItem directly as payload!
          if (evType === "turn-item.updated" && typeof payload.id === "string") {
            onEvent({ kind: "item.upserted", item: payload as unknown as TurnItem });
            return;
          }
          if ((evType === "run.created" || evType === "run.updated") && isRunRecord(payload)) {
            onEvent({ kind: "run.upserted", run: payload });
            if (payload.status === "rolled_back") {
              onEvent({ kind: "resync" });
            }
            return;
          }
          if (evType === "runtime-request.updated" && isRuntimeRequestRecord(payload)) {
            onEvent({ kind: "runtime-request.upserted", request: payload });
            return;
          }
          if (
            (evType === "checkpoint.captured" ||
              evType === "checkpoint.rollback-requested" ||
              evType === "checkpoint.rolled-back") &&
            isCheckpointRecord(payload)
          ) {
            onEvent({ kind: "checkpoint.upserted", checkpoint: payload });
            if (evType !== "checkpoint.captured") onEvent({ kind: "resync" });
            return;
          }
          if (
            evType.startsWith("run-attempt.") ||
            evType.startsWith("attempt.") ||
            evType === "run.background-work-cancelled" ||
            evType === "run.output-submitted" ||
            evType === "subagent.updated" ||
            evType.startsWith("context-handoff.") ||
            evType.startsWith("context-transfer.") ||
            evType === "checkpoint.rollback-requested" ||
            evType === "thread.rolled-back" ||
            evType === "checkpoint.rolled-back"
          ) {
            onEvent({ kind: "resync" });
            return;
          }
          if (evType.startsWith("thread.") && typeof payload.id === "string") {
            onEvent({ kind: "thread.updated", patch: normalizeThread(payload as unknown as Partial<ThreadShell>) });
          }
        }
      },
    );
  }

  async getTurnItem(threadId: string, itemId: string): Promise<TurnItem | null> {
    const res = (await this.requireSocket().call("orchestration.getTurnItem", {
      threadId,
      itemId,
    })) as { item?: TurnItem | null };
    return res?.item ?? null;
  }

  subscribeCommandOutput(
    threadId: string,
    itemId: string,
    onFrame: (frame: CommandOutputFrame) => void,
  ): () => void {
    return this.requireSocket().subscribe<CommandOutputFrame>(
      "orchestration.subscribeCommandOutput",
      { threadId, itemId },
      (frame) => {
        if (frame && typeof frame === "object" && typeof frame.text === "string") {
          onFrame(frame);
        }
      },
      (error) => {
        if (error) onFrame({ kind: "append", text: error.message, truncated: false, running: false });
      },
    );
  }

  async createAssetUrl(resource: AssetResourceRequest): Promise<string | null> {
    try {
      const res = (await this.requireSocket().call("assets.createUrl", {
        resource,
      })) as { relativeUrl?: string };
      if (!res?.relativeUrl) return null;
      return new URL(res.relativeUrl, this.httpBaseUrl).toString();
    } catch {
      return null;
    }
  }

  private async prepareOutgoingAttachments(
    threadId: string,
    messageId: string,
    files: ReadonlyArray<TurnItemAttachment | ChatAttachmentInput>,
    uploadedFileIds?: string[],
    byContextId?: Map<string, unknown>,
  ): Promise<unknown[]> {
    const socket = this.requireSocket();
    const newImages: Array<{
      index: number;
      payload: { id?: string; type: "image"; name: string; mimeType: string; sizeBytes?: number; dataUrl: string };
    }> = [];
    const newFiles: Array<{
      index: number;
      file: { name: string; mimeType: string; blob?: Blob; dataUrl?: string };
    }> = [];
    const ordered: Array<unknown | undefined> = new Array(files.length);

    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      const blob = "file" in f && f.file instanceof Blob ? f.file : undefined;
      const mimeType =
        (f.mimeType || blob?.type || "application/octet-stream").trim() || "application/octet-stream";
      const rawSize = f.sizeBytes ?? blob?.size ?? (f.dataUrl ? estimateDataUrlBytes(f.dataUrl) : 0);

      if (f.dataUrl && PERSISTED_IMAGE_MIME_RE.test(mimeType) && rawSize <= MAX_PERSISTED_IMAGE_BYTES) {
        newImages.push({
          index: i,
          payload: {
            id: f.id,
            type: "image",
            name: f.name || "image.png",
            mimeType,
            sizeBytes: f.sizeBytes,
            dataUrl: f.dataUrl,
          },
        });
      } else if (blob || f.dataUrl) {
        const fallbackName = mimeType.startsWith("audio/")
          ? "recording.wav"
          : mimeType.startsWith("video/")
            ? "video.mp4"
            : "attachment";
        newFiles.push({
          index: i,
          file: {
            name: f.name || fallbackName,
            mimeType,
            blob,
            dataUrl: f.dataUrl,
          },
        });
      } else if (f.id) {
        const persistedType =
          ("type" in f && f.type) || (mimeType.startsWith("image/") ? "image" : "file");
        ordered[i] = {
          type: persistedType,
          id: f.id,
          name: f.name || "Attachment",
          mimeType,
          sizeBytes: Math.max(1, f.sizeBytes ?? 1),
          ...("source" in f && f.source !== undefined ? { source: f.source } : {}),
        };
      }
    }

    if (newImages.length) {
      const result = await socket.call<{ attachments?: unknown[] }>("assets.persistChatAttachments", {
        threadId,
        messageId,
        attachments: newImages.map((entry) => entry.payload),
      });
      if (
        !Array.isArray(result.attachments) ||
        result.attachments.length !== newImages.length ||
        result.attachments.some((a) => !a || typeof a !== "object" || "dataUrl" in a)
      ) {
        throw new Error("Failed to persist message attachments");
      }
      for (let j = 0; j < newImages.length; j++) {
        ordered[newImages[j]!.index] = result.attachments[j];
      }
    }

    const pendingFileIds: string[] = [];
    try {
      for (const entry of newFiles) {
        const { name, mimeType, blob, dataUrl } = entry.file;
        let body: Blob | Uint8Array<ArrayBuffer>;
        if (blob) {
          body = blob;
        } else {
          const decoded = decodeDataUrlBytes(dataUrl!);
          if (!decoded) {
            throw new Error("Invalid data URL");
          }
          body = decoded.bytes;
        }
        const rawBytes = body instanceof Blob ? body.size : body.byteLength;
        const meta = {
          type: "file" as const,
          name,
          mimeType,
          sizeBytes: rawBytes > MAX_FILE_ATTACHMENT_BYTES ? MAX_FILE_ATTACHMENT_BYTES : Math.max(1, rawBytes),
          ...(rawBytes > MAX_FILE_ATTACHMENT_BYTES ? { fullSizeBytes: rawBytes } : {}),
        };
        const { relativeUrl, attachmentId } = await socket.call<{ relativeUrl: string; attachmentId: string }>(
          "attachments.createUploadUrl",
          meta,
        );
        if (!attachmentId || !/^\/api\/attachments\/upload\/[\w.-]+$/.test(relativeUrl)) {
          throw new Error("Invalid attachment upload URL");
        }
        pendingFileIds.push(attachmentId);
        const response = await fetch(this.httpBaseUrl + relativeUrl, {
          method: "POST",
          headers: { "Content-Type": mimeType },
          body,
          redirect: "error",
        });
        if (!response.ok) {
          const label = mimeType.startsWith("audio/") ? "Voice" : "File";
          throw new Error(`${label} upload failed (${response.status})`);
        }
        ordered[entry.index] = { ...meta, id: attachmentId };
      }
    } catch (error) {
      for (const attachmentId of pendingFileIds) {
        void socket.call("attachments.delete", { attachmentId }).catch(() => {});
      }
      throw error;
    }

    if (uploadedFileIds && pendingFileIds.length > 0) {
      uploadedFileIds.push(...pendingFileIds);
    }
    if (byContextId) {
      for (let i = 0; i < files.length; i += 1) {
        const input = files[i];
        const out = ordered[i];
        if (input?.id && out !== undefined) {
          byContextId.set(toImageContextId(input.id), out);
        }
      }
    }
    return ordered.filter((a) => a !== undefined);
  }

  private async prepareOutgoingAttachmentsWithMap(
    threadId: string,
    messageId: string,
    items: ReadonlyArray<ChatAttachmentInput>,
    uploadedFileIds?: string[],
  ): Promise<{ attachments: unknown[]; byContextId: Map<string, unknown> }> {
    const byContextId = new Map<string, unknown>();
    const attachments = await this.prepareOutgoingAttachments(
      threadId,
      messageId,
      items,
      uploadedFileIds,
      byContextId,
    );
    return { attachments, byContextId };
  }

  async sendMessage(
    threadId: string,
    text: string,
    options?: {
      readonly modelSelection?: ModelSelection;
      readonly activeRunId?: string | null;
      readonly steer?: boolean;
      readonly attachments?: ReadonlyArray<ChatAttachmentInput>;
      readonly sourcePlanRef?: { readonly threadId: string; readonly planId: string };
      readonly context?: ComposerContextPayload;
      readonly freshContext?: boolean;
    },
  ): Promise<void> {
    const messageId = randomId("msg");
    const socket = this.requireSocket();
    const canSteer = Boolean(options?.steer) && !options?.freshContext;
    const dispatchMode =
      options?.activeRunId && canSteer
        ? { type: "steer_active", targetRunId: options.activeRunId }
        : options?.activeRunId
          ? { type: "queue_after_active" }
          : { type: "start_immediately" };

    const prepared = options?.attachments?.length
      ? await this.prepareOutgoingAttachmentsWithMap(threadId, messageId, options.attachments)
      : { attachments: [], byContextId: new Map<string, unknown>() };
    const attachments = prepared.attachments;
    const imageContextRecords = options?.attachments?.length
      ? buildInlineImageContextRecords(text, options.attachments, attachments, prepared.byContextId)
      : [];
    const mergedRecords: ComposerContextRecord[] = [
      ...(options?.context?.records ?? []),
      ...imageContextRecords,
    ];
    const titleSeed = deriveTitleSeed(text, options?.attachments);
    const context = mergedRecords.length
      ? sanitizeComposerContext({ version: 1, records: mergedRecords })
      : undefined;
    await socket.call("orchestration.dispatchCommand", {
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: randomId("cmd"),
      threadId,
      messageId,
      text,
      attachments,
      ...(context ? { context } : {}),
      ...(titleSeed ? { titleSeed } : {}),
      ...(options?.modelSelection ? { modelSelection: encodeModelSelection(options.modelSelection) } : {}),
      ...(options?.sourcePlanRef ? { sourcePlanRef: options.sourcePlanRef } : {}),
      ...(options?.freshContext ? { freshContext: true } : {}),
      dispatchMode,
    });
  }

  async stopThread(threadId: string, activeRunId?: string | null): Promise<void> {
    if (activeRunId) {
      await this.requireSocket().call("orchestration.dispatchCommand", {
        type: "run.interrupt",
        commandId: randomId("cmd"),
        threadId,
        runId: activeRunId,
        holdQueue: true,
      });
    } else {
      await this.requireSocket().call("orchestration.dispatchCommand", {
        type: "thread.stop",
        commandId: randomId("cmd"),
        threadId,
      });
    }
  }

  async snoozeThread(threadId: string, snoozedUntil: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "thread.snooze",
      commandId: randomId("cmd"),
      threadId,
      snoozedUntil,
    });
  }

  async unsnoozeThread(threadId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "thread.unsnooze",
      commandId: randomId("cmd"),
      threadId,
      reason: "user",
    });
  }

  async setAutoSettle(threadId: string, enabled: boolean): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "thread.auto-settle.set",
      commandId: randomId("cmd"),
      threadId,
      enabled,
    });
  }

  async setThreadTag(threadId: string, tag: string, tagged: boolean): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "thread.tag.set",
      commandId: randomId("cmd"),
      threadId,
      tag: tag.trim(),
      tagged,
    });
  }

  async reorderQueuedRun(threadId: string, runId: string, beforeRunId: string | null): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "queued-run.reorder",
      commandId: randomId("cmd"),
      threadId,
      runId,
      beforeRunId,
    });
  }

  async stopSubagent(threadId: string, runId: string, subagentId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "subagent.stop",
      commandId: randomId("cmd"),
      threadId,
      runId,
      subagentId,
    });
  }

  async forceStopThread(threadId: string, runId?: string): Promise<ForceStopThreadResult> {
    const res = (await this.requireSocket().call("orchestration.forceStopThread", {
      threadId,
      ...(runId ? { runId } : {}),
    })) as { outcome?: string; sharedWithThreadIds?: unknown };
    const outcome: ForceStopThreadResult["outcome"] =
      res?.outcome === "killed" ||
      res?.outcome === "released" ||
      res?.outcome === "releasing" ||
      res?.outcome === "shared"
        ? res.outcome
        : "released";
    const sharedWithThreadIds = Array.isArray(res?.sharedWithThreadIds)
      ? res.sharedWithThreadIds.filter((id): id is string => typeof id === "string")
      : [];
    return { outcome, sharedWithThreadIds };
  }

  async getOlderSettledThreads(input: {
    readonly before: { readonly settledAt: string; readonly threadId?: string };
    readonly projectIds?: readonly string[];
    readonly limit: number;
  }): Promise<{
    readonly threads: readonly ThreadShell[];
    readonly counts: readonly OlderSettledCount[];
  }> {
    const res = (await this.requireSocket().call("orchestration.getOlderSettledThreads", {
      before: input.before,
      ...(input.projectIds ? { projectIds: input.projectIds } : {}),
      limit: input.limit,
    })) as { threads?: unknown; counts?: unknown };
    const threads = Array.isArray(res?.threads)
      ? (res.threads as ThreadShell[]).filter((t) => t && typeof t.id === "string").map(normalizeThread)
      : [];
    return {
      threads,
      counts: normalizeOlderSettledCounts(res?.counts),
    };
  }

  subscribePromptSuggestion(
    threadId: string,
    onSuggestion: (suggestion: PromptSuggestion | null) => void,
  ): () => void {
    // T3 streams a nullable prediction directly. Older adapters used a wrapper or a clear event.
    return this.subscribeWithRetry<Record<string, unknown> | null>(
      "orchestration.subscribePromptSuggestion",
      { threadId },
      (item) => {
        const raw = item && typeof item === "object" && "suggestion" in item ? item.suggestion : item;
        if (raw && typeof raw === "object" && "runId" in raw && "text" in raw &&
          typeof raw.runId === "string" && raw.runId && typeof raw.text === "string" && raw.text.trim()) {
          onSuggestion({ runId: raw.runId, text: raw.text });
        } else {
          onSuggestion(null);
        }
      },
      () => onSuggestion(null),
    );
  }

  async moveThreadWorkspace(
    threadId: string,
    target: ThreadWorkspaceDestination,
  ): Promise<{ readonly projectId: string; readonly cwd: string }> {
    const res = (await this.requireSocket().call("threads.moveWorkspace", {
      threadId,
      target,
    })) as { projectId?: unknown; cwd?: unknown };
    return {
      projectId: typeof res?.projectId === "string" ? res.projectId : "",
      cwd: typeof res?.cwd === "string" ? res.cwd : "",
    };
  }

  async createProjectFromThread(threadId: string): Promise<{ readonly projectId: string }> {
    const res = (await this.requireSocket().call("projects.createFromThread", {
      threadId,
    })) as { projectId?: unknown };
    if (typeof res?.projectId !== "string" || !res.projectId) {
      throw new Error("Server did not return a projectId");
    }
    return { projectId: res.projectId };
  }

  async promoteQueuedMessage(threadId: string, queuedRunId: string, targetRunId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "queued-message.promote-to-steer",
      commandId: randomId("cmd"),
      threadId,
      queuedRunId,
      targetRunId,
    });
  }

  async startQueuedRun(threadId: string, runId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "queued-run.start",
      commandId: randomId("cmd"),
      threadId,
      runId,
    });
  }

  async editQueuedRun(
    threadId: string,
    runId: string,
    text: string,
    options?: {
      readonly messageId?: string | null;
      readonly attachments?: ReadonlyArray<TurnItemAttachment | ChatAttachmentInput>;
    },
  ): Promise<void> {
    const attachments =
      options?.attachments !== undefined
        ? await this.prepareOutgoingAttachments(
            threadId,
            options.messageId || randomId("msg"),
            options.attachments,
          )
        : undefined;
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "queued-run.edit",
      commandId: randomId("cmd"),
      threadId,
      runId,
      text,
      ...(attachments !== undefined ? { attachments } : {}),
    });
  }

  async cancelQueuedRun(threadId: string, runId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "queued-run.cancel",
      commandId: randomId("cmd"),
      threadId,
      runId,
    });
  }

  async resumeQueue(threadId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "queue.resume",
      commandId: randomId("cmd"),
      threadId,
    });
  }

  async dismissUserInput(threadId: string, requestId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "thread.user-input.dismiss",
      commandId: randomId("cmd"),
      threadId,
      requestId,
    });
  }

  async answerSecretRequest(threadId: string, turnItemId: string, answer: Parameters<BackendAdapter["answerSecretRequest"]>[2]) {
    await this.requireSocket().call("secrets.answerRequest", { threadId, turnItemId, answer });
  }

  async storePastedSecret(threadId: string, value: string): Promise<{ readonly file: string }> {
    const trimmed = value.trim();
    if (!trimmed) throw new Error("Secret value cannot be empty");
    const res = (await this.requireSocket().call("secrets.storePasted", {
      threadId,
      value: trimmed,
    })) as { file?: unknown };
    if (typeof res?.file !== "string" || !res.file) {
      throw new Error("Server did not return a secret file path");
    }
    return { file: res.file };
  }

  async uploadFeedback(threadId: string, reason?: string): Promise<{ readonly feedbackId: string }> {
    const trimmed = reason?.trim();
    const res = (await this.requireSocket().call("provider.uploadFeedback", {
      threadId,
      ...(trimmed ? { reason: trimmed } : {}),
    })) as { feedbackId?: unknown };
    if (typeof res?.feedbackId !== "string" || !res.feedbackId) {
      throw new Error("Server did not return a feedbackId");
    }
    return { feedbackId: res.feedbackId };
  }

  async respondToRequest(
    threadId: string,
    requestId: string,
    decision: ApprovalDecision,
    feedback?: string,
    answers?: Record<string, string | ReadonlyArray<string>>,
    filesByQuestion?: Record<string, readonly ChatAttachmentInput[]>,
  ): Promise<void> {
    const socket = this.requireSocket();
    const uploadedFileIds: string[] = [];
    const attachments: [string, unknown[]][] = [];
    try {
      for (const [id, files] of Object.entries(filesByQuestion ?? {})) {
        if (files.length) {
          attachments.push([
            id,
            await this.prepareOutgoingAttachments(threadId, randomId("msg"), files, uploadedFileIds),
          ]);
        }
      }
      await socket.call("orchestration.dispatchCommand", {
        type: "runtime-request.respond",
        commandId: randomId("cmd"),
        threadId,
        requestId,
        ...(answers ? { answers } : { decision }),
        ...(attachments.length ? { attachmentsByQuestionId: Object.fromEntries(attachments) } : {}),
        ...(feedback ? { feedback } : {}),
      });
    } catch (error) {
      for (const attachmentId of uploadedFileIds) {
        void socket.call("attachments.delete", { attachmentId }).catch(() => {});
      }
      throw error;
    }
  }

  async launchThread(options: LaunchThreadOptions): Promise<string> {
    const config = await this.getServerConfig().catch(() => null);
    const defaultProvider = config?.providers.find((p) => p.enabled !== false && p.models.length > 0);
    const project=config?.projectDefaults?.[options.projectId];
    const fallbackModel: ModelSelection = options.modelSelection ?? project?.defaultModelSelection ?? config?.defaults?.defaultModelSelection ?? {
      instanceId: defaultProvider?.instanceId ?? "default",
      model: defaultProvider?.models[0]?.id ?? "default",
    };

    const workspaceStrategy = (options.worktree ?? ((project?.defaultThreadEnvMode ?? config?.defaults?.defaultThreadEnvMode)==="worktree"))
      ? {
          type: "worktree",
          ...(options.baseRef ? { baseRef: options.baseRef } : {}),
        }
      : { type: "root" };

    const explicitTitle = options.title.trim();
    const initialSeed = options.initialPrompt?.trim() ? deriveTitleSeed(options.initialPrompt) : undefined;
    const result = (await this.requireSocket().call("orchestration.launchThread", {
      commandId: randomId("cmd"),
      creationSource: "web",
      projectId: options.projectId,
      title: explicitTitle || initialSeed || "New thread",
      generateTitle: !explicitTitle,
      modelSelection: encodeModelSelection(fallbackModel),
      runtimeMode: options.runtimeMode ?? project?.defaultRuntimeMode ?? config?.defaults?.defaultRuntimeMode ?? "full-access",
      interactionMode: options.interactionMode ?? "default",
      workspaceStrategy,
      ...(options.initialPrompt?.trim()
        ? {
            initialMessage: {
              messageId: randomId("msg"),
              text: options.initialPrompt.trim(),
              attachments: [],
            },
          }
        : {}),
    })) as { threadId?: string };

    if (!result?.threadId) {
      throw new Error("Server did not return a threadId");
    }
    if (options.group) {
      await this.updateThread(result.threadId, {
        type: "group",
        group: options.group,
        expectedGroup: null,
      }).catch(() => {});
    }
    return result.threadId;
  }

  async forkThread(
    threadId: string,
    title?: string,
    options?: { readonly sideChat?: boolean },
  ): Promise<string | null> {
    const targetThreadId = randomId("thread");
    let sourcePoint: { type: "latest_stable" } | { type: "run"; runId: string } = {
      type: "latest_stable",
    };
    if (!options?.sideChat) {
      const proj = (await this.requireSocket().call("orchestration.getThreadProjection", {
        threadId,
        fields: ["runs"],
      })) as { runs?: Array<{ id: string; status?: string }> };
      const eligibleRuns = (proj?.runs ?? []).filter((r) => r.status !== "queued");
      const latestRun = eligibleRuns[eligibleRuns.length - 1];
      if (!latestRun) {
        throw new Error("Cannot fork an empty thread without runs");
      }
      sourcePoint = { type: "run", runId: latestRun.id };
    }
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "thread.fork",
      createdBy: "user",
      creationSource: "web",
      commandId: randomId("cmd"),
      sourceThreadId: threadId,
      targetThreadId,
      sourcePoint,
      ...(options?.sideChat ? { sideChat: true } : {}),
      ...(title ? { title } : {}),
    });
    return targetThreadId;
  }

  async getThreadFamily(threadId: string): Promise<ReadonlyArray<ThreadShell>> {
    try {
      const res = (await this.requireSocket().call("orchestration.getThreadFamily", {
        threadId,
      })) as { threads?: ThreadShell[] };
      return Array.isArray(res?.threads) ? res.threads.map(normalizeThread) : [];
    } catch {
      return [];
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "thread.delete",
      commandId: randomId("cmd"),
      threadId,
    });
  }

  async rollbackCheckpoint(
    threadId: string,
    scopeId: string,
    checkpointId: string,
    restoreFiles = true,
  ): Promise<string> {
    const commandId = randomId("cmd");
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "checkpoint.rollback",
      commandId,
      threadId,
      scopeId,
      checkpointId,
      restoreFiles,
    });
    return commandId;
  }

  async searchThreads(query: string): Promise<ReadonlyArray<ThreadSearchHit>> {
    const trimmed = query.trim().slice(0, 200);
    if (trimmed.length < 2) return [];
    const res = (await this.requireSocket().call("orchestration.searchThreads", {
      query: trimmed,
      limit: 40,
    })) as {
      matches?: Array<Record<string, unknown>>;
      results?: Array<Record<string, unknown>>;
      threads?: Array<ThreadShell>;
    };
    const byId = new Map((res.threads ?? []).map((t) => [t.id, t]));
    const matches = res.matches ?? res.results;
    if (Array.isArray(matches)) {
      return matches.map((r) => {
        const tid = String(r.threadId ?? r.id ?? "");
        const shell = byId.get(tid);
        return {
          threadId: tid,
          projectId: shell?.projectId ?? (typeof r.projectId === "string" ? r.projectId : undefined),
          title: String(r.title ?? shell?.title ?? ""),
          snippet: typeof r.snippet === "string" ? r.snippet : typeof r.preview === "string" ? r.preview : undefined,
          branch: typeof r.branch === "string" ? r.branch : shell?.branch ?? null,
        };
      });
    }
    return (res.threads ?? []).map((t) => ({
      threadId: t.id,
      projectId: t.projectId,
      title: t.title,
      branch: t.branch,
    }));
  }

  async addProject(workspaceRoot: string, title?: string): Promise<string> {
    const trimmed = workspaceRoot.trim();
    const cleaned = trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") || "/" : trimmed;
    const derivedTitle = title?.trim() || cleaned.split(/[\\/]/).filter(Boolean).pop() || cleaned;
    const projectId = randomId("proj");
    await this.requireSocket().call("projects.mutate", {
      type: "project.create",
      commandId: randomId("cmd"),
      projectId,
      title: derivedTitle,
      workspaceRoot: cleaned,
    });
    return projectId;
  }

  async createNewProject(name: string): Promise<string | void> {
    const res = (await this.requireSocket().call("projects.createNew", {
      name: name.trim(),
    })) as { projectId?: string; project?: { id?: string } } | null | undefined;
    return res?.projectId ?? res?.project?.id;
  }

  async ensureScratchProject(): Promise<string> {
    const res = (await this.requireSocket().call("projects.ensureScratch", {})) as {
      projectId?: string;
    };
    if (!res?.projectId) {
      throw new Error("Server did not return a scratch projectId");
    }
    return res.projectId;
  }

  async updateProjectScripts(projectId: string, scripts: ReadonlyArray<ProjectScript>): Promise<void> {
    await this.requireSocket().call("projects.mutate", {
      type: "project.update",
      commandId: randomId("cmd"),
      projectId,
      scripts,
    });
  }

  async transcribeVoice(pcm16k: Float32Array): Promise<string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/octet-stream",
    };
    if (this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }
    const {speechLanguage,speechTranslateToEnglish,speechCustomWords,speechSilenceFiltering,speechRemoveFillerWords}={...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,...devicePreferences()};
    const body = encodeSpeechPcmRequest(pcm16k,{speechLanguage,speechTranslateToEnglish,speechCustomWords,speechSilenceFiltering,speechRemoveFillerWords});

    const postTranscribe = async (path: string) => {
      const res = await fetch(`${this.httpBaseUrl}${path}`, {
        method: "POST",
        headers,
        body,
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        throw new Error(msg || `Voice transcription failed (${res.status})`);
      }
      const data = (await res.json()) as { text?: string };
      return (data.text ?? "").trim();
    };

    try {
      return await postTranscribe("/api/voice/transcribe");
    } catch (localErr) {
      // Fallback to any configured cloud speech provider on the T3 Code server
      let lastErr: unknown = localErr;
      try {
        const keysRes = await fetch(`${this.httpBaseUrl}/api/voice/cloud/keys`, {
          headers: this.bearerToken ? { Authorization: `Bearer ${this.bearerToken}` } : {},
        });
        if (keysRes.ok) {
          const keys = (await keysRes.json()) as Record<string, boolean>;
          for (const provider of ["openai", "xai", "openrouter", "elevenlabs"] as const) {
            if (!keys[provider]) continue;
            try {
              return await postTranscribe(`/api/voice/cloud/${provider}/transcribe`);
            } catch (providerErr) {
              lastErr = providerErr;
            }
          }
        }
      } catch {}
      throw lastErr;
    }
  }

  async updateThread(
    threadId: string,
    action:
      | { readonly type: "pin"; readonly pinned: boolean; readonly orderKey?: string }
      | { readonly type: "reorderPin"; readonly orderKey: string }
      | { readonly type: "reorderActive"; readonly orderKey: string }
      | { readonly type: "settle"; readonly settled: boolean }
      | { readonly type: "archive"; readonly archived: boolean }
      | { readonly type: "markUnread" }
      | { readonly type: "rename"; readonly title: string }
      | { readonly type: "group"; readonly group: ThreadGroup | null; readonly expectedGroup?: ThreadGroup | null }
      | { readonly type: "model"; readonly modelSelection: ModelSelection }
      | { readonly type: "runtimeMode"; readonly mode: RuntimeMode }
      | { readonly type: "interactionMode"; readonly mode: "default" | "plan" }
      | { readonly type: "visit" },
  ): Promise<void> {
    const commandId = randomId("cmd");
    const socket = this.requireSocket();
    switch (action.type) {
      case "pin":
        await socket.call("orchestration.dispatchCommand", {
          type: action.pinned ? "thread.pin" : "thread.unpin",
          commandId,
          threadId,
          ...(action.pinned && action.orderKey ? { orderKey: action.orderKey } : {}),
        });
        break;
      case "reorderPin":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.pin.reorder",
          commandId,
          threadId,
          orderKey: action.orderKey,
        });
        break;
      case "reorderActive":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.active.reorder",
          commandId,
          threadId,
          orderKey: action.orderKey,
        });
        break;
      case "settle":
        await socket.call("orchestration.dispatchCommand", {
          type: action.settled ? "thread.settle" : "thread.unsettle",
          commandId,
          threadId,
          ...(action.settled ? {} : { reason: "user" }),
        });
        break;
      case "archive":
        await socket.call("orchestration.dispatchCommand", {
          type: action.archived ? "thread.archive" : "thread.unarchive",
          commandId,
          threadId,
        });
        break;
      case "markUnread":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.mark-unread",
          commandId,
          threadId,
        });
        break;
      case "rename":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.metadata.update",
          commandId,
          threadId,
          title: action.title,
        });
        break;
      case "group":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.group.set",
          commandId,
          threadId,
          group: action.group,
          ...(action.expectedGroup !== undefined ? { expectedGroup: action.expectedGroup } : {}),
        });
        break;
      case "model":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.model-selection.set",
          commandId,
          threadId,
          modelSelection: encodeModelSelection(action.modelSelection),
        });
        break;
      case "runtimeMode":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.runtime-mode.set",
          commandId,
          threadId,
          runtimeMode: action.mode,
        });
        break;
      case "interactionMode":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.interaction-mode.set",
          commandId,
          threadId,
          interactionMode: action.mode,
        });
        break;
      case "visit":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.visit",
          commandId,
          threadId,
          visitedAt: new Date().toISOString(),
          opened: true,
        });
        break;
    }
  }

  async getDiffPreview(
    cwd: string,
    options?: {
      readonly sourceKind?: "working-tree" | "branch-range";
      readonly commitSha?: string;
      readonly threadId?: string;
    },
  ): Promise<DiffPreviewData> {
    const result = (await this.requireSocket().call("review.getDiffPreview", {
      cwd,
      ...(options?.commitSha
        ? { commitSha: options.commitSha }
        : { sourceKind: options?.sourceKind ?? "working-tree" }),
    })) as Record<string, unknown>;

    const sources = Array.isArray(result.sources)
      ? (result.sources as Array<Record<string, unknown>>)
      : [];
    const primary = sources[0] ?? result;
    const files: DiffFileStat[] = Array.isArray(primary.files)
      ? (primary.files as DiffFileStat[])
      : [];
    return {
      title: typeof primary.title === "string" ? primary.title : "Working Tree",
      baseRef: typeof primary.baseRef === "string" ? primary.baseRef : null,
      headRef: typeof primary.headRef === "string" ? primary.headRef : null,
      diff: typeof primary.diff === "string" ? primary.diff : "",
      files,
      truncated: Boolean(primary.truncated),
    };
  }

  async getTurnDiff(
    threadId: string,
    fromTurnCount: number,
    toTurnCount: number,
    ignoreWhitespace?: boolean,
  ): Promise<ThreadTurnDiff> {
    const res = await this.requireSocket().call("orchestration.getTurnDiff", {
      threadId,
      fromTurnCount,
      toTurnCount,
      ...(ignoreWhitespace !== undefined ? { ignoreWhitespace } : {}),
    });
    return normalizeThreadTurnDiff(res, { threadId, fromTurnCount, toTurnCount });
  }

  async getFullThreadDiff(
    threadId: string,
    toTurnCount: number,
    ignoreWhitespace?: boolean,
  ): Promise<ThreadTurnDiff> {
    const res = await this.requireSocket().call("orchestration.getFullThreadDiff", {
      threadId,
      toTurnCount,
      ...(ignoreWhitespace !== undefined ? { ignoreWhitespace } : {}),
    });
    return normalizeThreadTurnDiff(res, { threadId, fromTurnCount: 0, toTurnCount });
  }

  async getDiffFileContents(input: DiffFileContentsInput): Promise<DiffFileContentsResult> {
    const res = (await this.requireSocket().call("review.getDiffFileContents", {
      cwd: input.cwd,
      sourceKind: input.sourceKind,
      changeType: input.changeType,
      baseRef: input.baseRef ?? null,
      headRef: input.headRef ?? null,
      oldPath: input.oldPath ?? null,
      newPath: input.newPath ?? null,
    })) as { oldContents?: unknown; newContents?: unknown } | null;
    return {
      oldContents: typeof res?.oldContents === "string" ? res.oldContents : null,
      newContents: typeof res?.newContents === "string" ? res.newContents : null,
    };
  }

  async getBranchCommits(cwd: string): Promise<ReadonlyArray<BranchCommitInfo>> {
    try {
      const res = (await this.requireSocket().call("review.getBranchCommits", { cwd })) as {
        commits?: BranchCommitInfo[];
      };
      return Array.isArray(res?.commits) ? res.commits : [];
    } catch {
      return [];
    }
  }

  getHostResources() {
    return this.requireSocket().call<HostResources>("server.getHostResources", {});
  }

  subscribeServers(fn: (servers: ThreadServer[]) => void) {
    return this.subscribeWithRetry("subscribeDiscoveredLocalServers", {}, (data) => {
      if (Array.isArray(data.servers)) fn(data.servers);
    });
  }

  async stopServer(pid: number, port: number) {
    await this.requireSocket().call("preview.stopLocalServer", { pid, port });
  }

  subscribeAutomations(fn: (tasks: Automation[]) => void) {
    return this.subscribeWithRetry("scheduledTasks.subscribe", {}, (data) => {
      if (Array.isArray(data.tasks)) fn(data.tasks);
    });
  }

  async changeAutomation(id: string, action: "run" | "pause" | "resume") {
    if (action === "run") await this.requireSocket().call("scheduledTasks.runNow", { id });
    else await this.requireSocket().call("scheduledTasks.setEnabled", { id, enabled: action === "resume" });
  }

  async getRepositories(projectId: string, worktreePath?: string | null): Promise<Repository[]> {
    const socket = this.requireSocket();
    if (worktreePath) {
      const res = await socket.call<{
        taskFolder?: { repositories?: Array<{ name: string; worktreePath: string }> } | null;
      } | null>("workspace.taskFolder", { worktreePath });
      const repos = res?.taskFolder?.repositories;
      return Array.isArray(repos) ? repos.map((r) => ({ name: r.name, path: r.worktreePath })) : [];
    }
    const res = await socket.call<{ folders?: Array<Repository & { state: string }> } | null>(
      "workspace.listFolders",
      { projectId },
    );
    return Array.isArray(res?.folders) ? res.folders.filter((f) => f?.state === "git") : [];
  }

  subscribeVcs(cwd: string, fn: (status: VcsStatusInfo) => void, includeRemote = false) {
    let state: VcsEvent = {};
    return this.subscribeWithRetry(
      "subscribeVcsStatus",
      { cwd, includeRemote, omitWorkingTreeFiles: true },
      (event) => {
        state = { ...state, ...event };
        const status = statusFromEvent(state);
        if (status) fn(status);
      },
    );
  }

  async getVcsStatus(cwd: string): Promise<VcsStatusInfo> {
    try {
      const res = (await this.requireSocket().call("vcs.refreshStatus", {
        cwd,
        localOnly: true,
      })) as Record<string, unknown>;
      const local = (res.local ?? res) as Record<string, unknown>;
      const branch = local.refName ?? res.refName ?? local.branch ?? res.branch;
      const wt = (local.workingTree ?? res.workingTree) as Record<string, unknown> | undefined;
      const changedFilesCount = typeof wt?.fileCount === "number" ? wt.fileCount : Array.isArray(wt?.files) ? wt.files.length : 0;
      return {
        isRepo: (local.isRepo ?? res.isRepo) !== false,
        branch: typeof branch === "string" ? branch : null,
        ahead: typeof res.aheadCount === "number" ? res.aheadCount : 0,
        behind: typeof res.behindCount === "number" ? res.behindCount : 0,
        hasWorkingTreeChanges: Boolean(local.hasWorkingTreeChanges ?? res.hasWorkingTreeChanges ?? changedFilesCount > 0),
        changedFilesCount,
      };
    } catch {
      return {
        isRepo: false,
        branch: null,
        ahead: 0,
        behind: 0,
        hasWorkingTreeChanges: false,
        changedFilesCount: 0,
      };
    }
  }

  async listBranches(cwd: string, query?: string): Promise<ReadonlyArray<BranchRefInfo>> {
    const res = (await this.requireSocket().call("vcs.listRefs", {
      cwd,
      ...(query?.trim() ? { query: query.trim() } : {}),
      limit: 60,
    })) as { branches?: Array<Record<string, unknown>>; refs?: Array<Record<string, unknown>> };
    const list = res.branches ?? res.refs ?? [];
    return list.map((b) => ({
      name: String(b.name ?? ""),
      current: Boolean(b.current),
      isRemote: Boolean(b.isRemote),
    }));
  }

  async switchBranch(cwd: string, refName: string): Promise<void> {
    await this.requireSocket().call("vcs.switchRef", { cwd, refName });
  }

  async createBranch(cwd: string, refName: string): Promise<void> {
    await this.requireSocket().call("vcs.createRef", { cwd, refName, switchRef: true });
  }

  async gitPull(cwd: string): Promise<void> {
    await this.requireSocket().call("vcs.pull", { cwd });
  }

  async gitRunStackedAction(
    cwd: string,
    action: GitStackedAction,
    commitMessage?: string,
    threadId?: string,
    options?: GitStackedActionOptions,
  ): Promise<GitStackedActionResult | void> {
    const socket = this.requireSocket();
    const payload = {
      actionId: randomId("git"),
      cwd,
      action,
      ...(commitMessage?.trim() ? { commitMessage: commitMessage.trim() } : {}),
      ...(threadId ? { threadId } : {}),
      ...(options?.expectedBranch?.trim() ? { expectedBranch: options.expectedBranch.trim() } : {}),
      ...(options?.featureBranch !== undefined ? { featureBranch: options.featureBranch } : {}),
      ...(options?.filePaths?.length ? { filePaths: [...options.filePaths] } : {}),
    };
    let unsubscribe: (() => void) | undefined;
    return new Promise<GitStackedActionResult | void>((resolve, reject) => {
      unsubscribe = socket.subscribe<Record<string, unknown>>(
        "git.runStackedAction",
        payload,
        (event) => {
          if (!event || typeof event !== "object") return;
          if (event.kind === "action_finished") {
            const result = event.result as {
              toast?: { title?: string };
              pr?: { url?: string };
              commit?: { subject?: string; sha?: string };
            } | undefined;
            const prUrl = typeof result?.pr?.url === "string" && result.pr.url ? result.pr.url : undefined;
            const commitSha =
              typeof result?.commit?.sha === "string" && result.commit.sha ? result.commit.sha : undefined;
            const summary = result?.toast?.title || prUrl || result?.commit?.subject || action;
            resolve({
              summary,
              ...(prUrl ? { prUrl } : {}),
              ...(commitSha ? { commitSha } : {}),
            });
          } else if (event.kind === "action_failed") {
            reject(new Error(String(event.message || "Git action failed")));
          }
        },
        (error) => (error ? reject(error) : resolve()),
      );
    }).finally(() => unsubscribe?.());
  }

  async gitRunAction(
    cwd: string,
    action: GitStackedAction,
    commitMessage?: string,
    threadId?: string,
    options?: GitStackedActionOptions,
  ): Promise<string | void> {
    const result = await this.gitRunStackedAction(cwd, action, commitMessage, threadId, options);
    return result?.summary;
  }

  async listFiles(cwd: string, query?: string): Promise<ReadonlyArray<ProjectFileEntry>> {
    const socket = this.requireSocket();
    if (query?.trim()) {
      const res = (await socket.call("projects.searchEntries", {
        cwd,
        query: query.trim(),
        limit: 80,
      })) as { entries?: Array<Record<string, unknown>> };
      return (res.entries ?? []).map((e) => {
        const path = String(e.path ?? e.relativePath ?? "");
        return {
          path,
          name: path.split("/").pop() ?? path,
          kind: e.kind === "directory" ? "directory" : "file",
        };
      });
    }
    const res = (await socket.call("projects.listEntries", {
      cwd,
    })) as { entries?: Array<Record<string, unknown>> };
    return (res.entries ?? []).map((e) => {
      const path = String(e.path ?? e.relativePath ?? "");
      return {
        path,
        name: path.split("/").pop() ?? path,
        kind: e.kind === "directory" ? "directory" : "file",
      };
    });
  }

  async browseFilesystem(partialPath: string, cwd?: string): Promise<FilesystemBrowseResult> {
    const res = await this.requireSocket().call<Record<string, unknown> | null>(
      "filesystem.browse",
      { partialPath, ...(cwd ? { cwd } : {}) },
    );
    const parentPath = typeof res?.parentPath === "string" ? res.parentPath : "";
    const rawEntries = Array.isArray(res?.entries) ? res.entries : [];
    const entries: FilesystemBrowseEntry[] = [];
    for (const entry of rawEntries) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.name === "string" && typeof rec.fullPath === "string") {
        entries.push({ name: rec.name, fullPath: rec.fullPath });
      }
    }
    return { parentPath, entries };
  }

  async searchContents(cwd: string, query: string): Promise<ReadonlyArray<ContentSearchMatch>> {
    if (!query.trim()) return [];
    const res = (await this.requireSocket().call("projects.searchContents", {
      cwd,
      query,
      limit: 80,
      caseSensitive: false,
      wholeWord: false,
      useRegex: false,
    })) as { matches?: Array<Record<string, unknown>> };
    return (res.matches ?? []).map((m) => {
      const start = Array.isArray(m.matchRanges) ? m.matchRanges[0]?.start : undefined;
      return {
        path: String(m.path ?? m.relativePath ?? ""),
        line: Number(m.lineNumber ?? m.line ?? 1),
        column: typeof start === "number" ? start + 1 : typeof m.column === "number" ? m.column : undefined,
        text: String(m.lineContent ?? m.text ?? m.lineText ?? m.preview ?? m.line ?? ""),
      };
    });
  }

  async readFile(cwd: string, relativePath: string): Promise<string> {
    const res = (await this.requireSocket().call("projects.readFile", {
      cwd,
      relativePath,
    })) as { contents?: string; content?: string; text?: string };
    return res.contents ?? res.content ?? res.text ?? "";
  }

  async openInEditor(
    targetPath: string,
    editor?: string,
    options?: OpenInEditorOptions,
  ): Promise<void> {
    const config = await this.getServerConfig().catch(() => null);
    const chosen = editor ?? config?.availableEditors?.[0] ?? "vscode";
    await this.requireSocket().call("shell.openInEditor", {
      cwd: targetPath,
      editor: chosen,
      ...(options?.reveal !== undefined ? { reveal: options.reveal } : {}),
      ...(typeof options?.line === "number" ? { line: options.line } : {}),
      ...(typeof options?.column === "number" ? { column: options.column } : {}),
    });
  }

  async listPreviewSessions(threadId: string): Promise<ReadonlyArray<PreviewSessionInfo>> {
    try {
      const res = (await this.requireSocket().call("preview.list", { threadId })) as {
        sessions?: Array<Record<string, unknown>>;
      };
      return (res.sessions ?? []).map((s) => normalizePreviewSession(s, threadId));
    } catch {
      return [];
    }
  }

  async openPreviewSession(threadId: string, url?: string): Promise<PreviewSessionInfo | null> {
    try {
      const runtime = typeof window !== "undefined" && window.desktopBridge?.preview ? "desktop" : undefined;
      const s = (await this.requireSocket().call("preview.open", {
        threadId,
        ...(url ? { url } : {}),
        ...(runtime ? { runtime } : {}),
      })) as Record<string, unknown>;
      return normalizePreviewSession(s, threadId, url);
    } catch {
      return null;
    }
  }

  async closePreviewSession(threadId: string, tabId: string): Promise<void> {
    try {
      await this.requireSocket().call("preview.close", { threadId, tabId });
    } catch {}
  }

  async reportPreviewStatus(threadId: string, tabId: string, status: DesktopPreviewNavStatus, canGoBack: boolean, canGoForward: boolean) {
    const { kind: _tag, ...details } = status;
    await this.requireSocket().call("preview.reportStatus", {
      threadId, tabId, navStatus: { _tag, ...details }, canGoBack, canGoForward,
    });
  }

  subscribePreviewEvents(onEvent: (event: PreviewStreamEvent) => void) {
    return this.subscribeWithRetry("subscribePreviewEvents", {}, (raw) => {
      if (!raw || typeof raw !== "object") return;
      const event = raw as unknown as PreviewStreamEvent;
      if ("snapshot" in event && event.snapshot && typeof event.snapshot === "object") {
        onEvent({ ...event, snapshot: normalizePreviewSession({ ...event.snapshot }) });
      } else {
        onEvent(event);
      }
    });
  }

  subscribeTerminalMetadata(onEvent: (event: TerminalMetadataEvent) => void) {
    return this.subscribeWithRetry("subscribeTerminalMetadata", {}, (raw) => {
      if (!raw || typeof raw !== "object") return;
      onEvent(raw as unknown as TerminalMetadataEvent);
    });
  }

  attachTerminal(
    threadId: string,
    cwd: string,
    cols: number,
    rows: number,
    onEvent: (event: TerminalEvent) => void,
    terminalId = "term-1",
    options?: AttachTerminalOptions,
  ): () => void {
    return this.requireSocket().subscribe<Record<string, unknown>>(
      "terminal.attach",
      {
        threadId,
        terminalId,
        cwd,
        cols,
        rows,
        restartIfNotRunning: true,
        ...(typeof options?.afterSequence === "number" ? { afterSequence: options.afterSequence } : {}),
        ...(typeof options?.sessionGeneration === "number"
          ? { sessionGeneration: options.sessionGeneration }
          : {}),
        ...(typeof options?.maxHistoryBytes === "number"
          ? { maxHistoryBytes: options.maxHistoryBytes }
          : {}),
        ...(typeof options?.resume === "boolean" ? { resume: options.resume } : {}),
      },
      (frame) => {
        if (!frame || typeof frame !== "object") return;
        const type = frame.type;
        if (type === "snapshot" || type === "restarted") {
          const nestedSnapshot = frame.snapshot as Record<string, unknown> | undefined;
          const nested = nestedSnapshot?.history;
          const data = [nested, frame.history, frame.data].find((value) => typeof value === "string");
          const sequence =
            typeof nestedSnapshot?.sequence === "number"
              ? nestedSnapshot.sequence
              : typeof frame.sequence === "number"
                ? frame.sequence
                : undefined;
          const sessionGeneration =
            typeof nestedSnapshot?.sessionGeneration === "number"
              ? nestedSnapshot.sessionGeneration
              : typeof frame.sessionGeneration === "number"
                ? frame.sessionGeneration
                : undefined;
          onEvent({
            type,
            data: data ?? "",
            ...(sequence !== undefined ? { sequence } : {}),
            ...(sessionGeneration !== undefined ? { sessionGeneration } : {}),
          });
        } else if (type === "closed") {
          onEvent({ type });
        } else if (type === "output" && typeof frame.data === "string") {
          onEvent({ type: "output", data: frame.data });
        } else if (type === "exited") {
          onEvent({
            type: "exited",
            exitCode: typeof frame.exitCode === "number" ? frame.exitCode : 0,
          });
        } else if (type === "cleared") {
          onEvent({ type: "cleared" });
        } else if (type === "error") {
          onEvent({
            type: "error",
            message: typeof frame.message === "string" ? frame.message : "Terminal error",
          });
        }
      },
      (error) => onEvent(error ? { type: "error", message: error.message } : { type: "closed" }),
    );
  }

  async writeTerminal(threadId: string, data: string, terminalId = "term-1"): Promise<void> {
    const socket = this.requireSocket();
    for (let start = 0; start < data.length;) {
      let end = Math.min(start + 60_000, data.length);
      const code = data.charCodeAt(end - 1);
      if (end < data.length && code >= 0xd800 && code <= 0xdbff) end--;
      await socket.call("terminal.write", { threadId, terminalId, data: data.slice(start, end) });
      start = end;
    }
  }

  async resizeTerminal(
    threadId: string,
    cols: number,
    rows: number,
    terminalId = "term-1",
  ): Promise<void> {
    await this.requireSocket().call("terminal.resize", {
      threadId,
      terminalId,
      cols,
      rows,
    });
  }

  async clearTerminal(threadId: string, terminalId = "term-1"): Promise<void> {
    await this.requireSocket().call("terminal.clear", { threadId, terminalId });
  }

  async closeTerminal(threadId: string, terminalId = "term-1"): Promise<void> {
    await this.requireSocket().call("terminal.close", { threadId, terminalId });
  }
}
