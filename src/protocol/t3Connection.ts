import { EffectRpcSocket } from "./rpcClient";
import {
  ORCHESTRATION_PROTOCOL_VERSION,
  type BackendAdapter,
  type DesktopEnvironmentBootstrap,
  type DiffFileStat,
  type DiffPreviewData,
  type LaunchThreadOptions,
  type ModelSelection,
  type ProjectFileEntry,
  type ProjectShell,
  type ServerConfigSnapshot,
  type ServerProviderInfo,
  type ShellEvent,
  type TerminalEvent,
  type ThreadShell,
  type ThreadStreamEvent,
  type TurnItem,
} from "./types";

const OAUTH_TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange";
const OAUTH_BOOTSTRAP_TOKEN_TYPE = "urn:t3:params:oauth:token-type:environment-bootstrap";
const OAUTH_ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token";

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

function normalizeTurnItems(projection: Record<string, unknown>): TurnItem[] {
  // Build message text lookup in case any user/assistant item uses textOmitted deduplication
  const messageTextById = new Map<string, string>();
  if (Array.isArray(projection.messages)) {
    for (const msg of projection.messages) {
      if (msg && typeof msg === "object") {
        const rec = msg as Record<string, unknown>;
        if (typeof rec.id === "string" && typeof rec.text === "string") {
          messageTextById.set(rec.id, rec.text);
        }
      }
    }
  }

  const hydrateItem = (candidate: TurnItem): TurnItem => {
    if (
      (candidate.type === "user_message" || candidate.type === "assistant_message") &&
      !candidate.text &&
      candidate.messageId
    ) {
      const text = messageTextById.get(candidate.messageId);
      if (text !== undefined) {
        return { ...candidate, text };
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

function parseServerConfig(raw: unknown): ServerConfigSnapshot {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const env = (data.environment && typeof data.environment === "object"
    ? data.environment
    : {}) as Record<string, unknown>;
  const rawProviders = data.providers;
  const providers: ServerProviderInfo[] = [];

  if (Array.isArray(rawProviders)) {
    for (const p of rawProviders) {
      if (!p || typeof p !== "object") continue;
      const rec = p as Record<string, unknown>;
      const models = Array.isArray(rec.models)
        ? rec.models
            .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
            .map((m) => ({
              id: String(m.id ?? m.slug ?? ""),
              label: typeof m.label === "string" ? m.label : typeof m.name === "string" ? m.name : undefined,
              favorite: Boolean(m.favorite),
            }))
            .filter((m) => m.id.length > 0)
        : [];
      providers.push({
        instanceId: String(rec.instanceId ?? rec.id ?? rec.provider ?? "default"),
        driverKind: typeof rec.driverKind === "string" ? rec.driverKind : typeof rec.provider === "string" ? rec.provider : undefined,
        displayName: typeof rec.displayName === "string" ? rec.displayName : typeof rec.label === "string" ? rec.label : undefined,
        enabled: rec.enabled !== false,
        status: typeof rec.status === "string" ? rec.status : undefined,
        models,
      });
    }
  } else if (rawProviders && typeof rawProviders === "object") {
    for (const [key, value] of Object.entries(rawProviders as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const rec = value as Record<string, unknown>;
      const models = Array.isArray(rec.models)
        ? rec.models
            .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
            .map((m) => ({
              id: String(m.id ?? m.slug ?? ""),
              label: typeof m.label === "string" ? m.label : typeof m.name === "string" ? m.name : undefined,
              favorite: Boolean(m.favorite),
            }))
            .filter((m) => m.id.length > 0)
        : [];
      providers.push({
        instanceId: String(rec.instanceId ?? key),
        driverKind: typeof rec.driverKind === "string" ? rec.driverKind : key,
        displayName: typeof rec.displayName === "string" ? rec.displayName : key,
        enabled: rec.enabled !== false,
        status: typeof rec.status === "string" ? rec.status : undefined,
        models,
      });
    }
  }

  return {
    environmentId: typeof env.environmentId === "string" ? env.environmentId : undefined,
    label: typeof env.label === "string" ? env.label : undefined,
    cwd: typeof data.cwd === "string" ? data.cwd : undefined,
    hostname: typeof data.hostname === "string" ? data.hostname : undefined,
    providers,
  };
}

export function detectDesktopBootstrap(): DesktopEnvironmentBootstrap | null {
  try {
    const bridge = window.desktopBridge;
    if (!bridge?.getLocalEnvironmentBootstraps) return null;
    const list = bridge.getLocalEnvironmentBootstraps();
    if (!Array.isArray(list) || list.length === 0) return null;
    return list.find((item) => item.id === "local" || item.id === "primary") ?? list[0] ?? null;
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

  constructor(private readonly config: LiveBackendConfig) {
    this.mode = config.mode;
    this.label = config.label;
    this.httpBaseUrl = normalizeHttpBaseUrl(config.httpBaseUrl);
  }

  async connect(): Promise<void> {
    let bearerToken = this.config.bearerToken;

    if (!bearerToken && this.mode === "desktop" && window.desktopBridge?.getLocalEnvironmentBearerToken) {
      try {
        const desktopToken = await window.desktopBridge.getLocalEnvironmentBearerToken();
        if (desktopToken) bearerToken = desktopToken;
      } catch {
        // Fall through to bootstrap token exchange if available.
      }
    }

    if (!bearerToken && this.config.bootstrapToken) {
      bearerToken = await exchangeBootstrapToken(this.httpBaseUrl, this.config.bootstrapToken);
    }

    const wsUrl = new URL(deriveWsBaseUrl(this.httpBaseUrl, this.config.wsBaseUrl));
    wsUrl.searchParams.set("orchestrationProtocol", String(ORCHESTRATION_PROTOCOL_VERSION));
    wsUrl.searchParams.set("clientSurface", this.mode === "desktop" ? "desktop" : "web");

    if (bearerToken) {
      try {
        const ticket = await issueWebSocketTicket(this.httpBaseUrl, bearerToken);
        wsUrl.searchParams.set("wsTicket", ticket);
      } catch (err) {
        // If bearerToken was actually a one-time pairing/bootstrap token, exchange it once and retry.
        if (!this.config.bootstrapToken) {
          const exchanged = await exchangeBootstrapToken(this.httpBaseUrl, bearerToken);
          const ticket = await issueWebSocketTicket(this.httpBaseUrl, exchanged);
          wsUrl.searchParams.set("wsTicket", ticket);
        } else {
          throw err;
        }
      }
    }

    const socket = new EffectRpcSocket(wsUrl.toString(), {
      onDisconnect: this.config.onDisconnect,
    });
    await socket.connect();
    this.socket = socket;
  }

  disconnect(): void {
    this.socket?.close();
    this.socket = null;
  }

  private requireSocket(): EffectRpcSocket {
    if (!this.socket) throw new Error("Not connected to T3 Code server");
    return this.socket;
  }

  async getServerConfig(): Promise<ServerConfigSnapshot> {
    if (this.cachedConfig) return this.cachedConfig;
    const raw = await this.requireSocket().call("server.getConfig", {});
    this.cachedConfig = parseServerConfig(raw);
    return this.cachedConfig;
  }

  subscribeShell(onEvent: (event: ShellEvent) => void): () => void {
    const socket = this.requireSocket();
    let archivedLoaded = false;

    const loadArchivedOnce = () => {
      if (archivedLoaded) return;
      archivedLoaded = true;
      socket
        .call<Record<string, unknown>>("orchestration.getArchivedShellSnapshot", {})
        .then((res) => {
          if (res && Array.isArray(res.threads)) {
            onEvent({
              kind: "archive.snapshot",
              threads: res.threads as ThreadShell[],
            });
          }
        })
        .catch(() => {});
    };

    // Opt out of compactShell/compactIds so the server delivers plain, uncompacted JSON.
    return socket.subscribe<Record<string, unknown>>(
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

          // T3 Code emits follow-up enrichment frames with `kind: "snapshot"` and
          // `resolvedRepositoryIdentityRoots` containing ONLY enriched project metadata and
          // empty `threads: []`. Never wipe active threads on enrichment frames!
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
              threads: Array.isArray(snap.threads) ? (snap.threads as ThreadShell[]) : [],
              archivedThreads: Array.isArray(snap.archivedThreads)
                ? (snap.archivedThreads as ThreadShell[])
                : [],
            },
          });
          loadArchivedOnce();
        } else if (kind === "project.updated" && item.project) {
          onEvent({ kind: "project.updated", project: item.project as ProjectShell });
        } else if (kind === "project.removed" && typeof item.projectId === "string") {
          onEvent({ kind: "project.removed", projectId: item.projectId });
        } else if (kind === "thread.updated" && item.thread) {
          onEvent({
            kind: "thread.updated",
            location: item.location === "archive" ? "archive" : "active",
            thread: item.thread as ThreadShell,
          });
        } else if (kind === "thread.patched" && typeof item.threadId === "string") {
          onEvent({
            kind: "thread.patched",
            location: item.location === "archive" ? "archive" : "active",
            threadId: item.threadId,
            patch: (item.patch ?? {}) as Partial<ThreadShell>,
          });
        } else if (kind === "thread.removed" && typeof item.threadId === "string") {
          onEvent({
            kind: "thread.removed",
            location: item.location === "archive" ? "archive" : "active",
            threadId: item.threadId,
          });
        }
      },
    );
  }

  subscribeThread(threadId: string, onEvent: (event: ThreadStreamEvent) => void): () => void {
    const socket = this.requireSocket();
    return socket.subscribe<Record<string, unknown>>(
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
          const thread = (proj.thread ?? {}) as ThreadShell;
          const items = normalizeTurnItems(proj);
          onEvent({
            kind: "snapshot",
            projection: {
              thread,
              items,
              updatedAt: typeof proj.updatedAt === "string" ? proj.updatedAt : undefined,
            },
          });
          return;
        }
        if (kind === "text-delta" && typeof item.id === "string" && typeof item.chunk === "string") {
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
            offset: typeof item.offset === "number" ? item.offset : undefined,
            done: item.done === true,
          });
          return;
        }
        if (kind === "event" && item.event && typeof item.event === "object") {
          const ev = item.event as Record<string, unknown>;
          const evType = typeof ev.type === "string" ? ev.type : "";
          const payload = (ev.payload && typeof ev.payload === "object"
            ? ev.payload
            : ev) as Record<string, unknown>;
          if (payload.item && typeof payload.item === "object") {
            onEvent({ kind: "item.upserted", item: payload.item as TurnItem });
            return;
          }
          if (payload.turnItem && typeof payload.turnItem === "object") {
            onEvent({ kind: "item.upserted", item: payload.turnItem as TurnItem });
            return;
          }
          if (evType.startsWith("thread.") && payload.thread && typeof payload.thread === "object") {
            onEvent({ kind: "thread.updated", patch: payload.thread as Partial<ThreadShell> });
          } else if (evType.includes("run.") && typeof payload.status === "string") {
            onEvent({
              kind: "thread.updated",
              patch: { status: payload.status as ThreadShell["status"] },
            });
          }
        }
      },
    );
  }

  async sendMessage(
    threadId: string,
    text: string,
    options?: {
      readonly modelSelection?: ModelSelection;
      readonly activeRunId?: string | null;
      readonly steer?: boolean;
    },
  ): Promise<void> {
    const dispatchMode =
      options?.activeRunId && options.steer
        ? { type: "steer_active", targetRunId: options.activeRunId }
        : options?.activeRunId
          ? { type: "queue_after_active" }
          : { type: "start_immediately" };

    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "message.dispatch",
      commandId: randomId("cmd"),
      threadId,
      messageId: randomId("msg"),
      text,
      attachments: [],
      ...(options?.modelSelection ? { modelSelection: options.modelSelection } : {}),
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
      });
    } else {
      await this.requireSocket().call("orchestration.dispatchCommand", {
        type: "thread.stop",
        commandId: randomId("cmd"),
        threadId,
      });
    }
  }

  async respondToRequest(
    threadId: string,
    requestId: string,
    decision: "accept" | "acceptForSession" | "decline" | "cancel",
    feedback?: string,
    answers?: Record<string, string | ReadonlyArray<string>>,
  ): Promise<void> {
    await this.requireSocket().call("orchestration.dispatchCommand", {
      type: "runtime-request.respond",
      commandId: randomId("cmd"),
      threadId,
      requestId,
      ...(answers ? { answers } : { decision }),
      ...(feedback ? { feedback } : {}),
    });
  }

  async launchThread(options: LaunchThreadOptions): Promise<string> {
    const config = await this.getServerConfig().catch(() => null);
    const defaultProvider = config?.providers.find((p) => p.enabled !== false && p.models.length > 0);
    const fallbackModel: ModelSelection = options.modelSelection ?? {
      instanceId: defaultProvider?.instanceId ?? "default",
      model: defaultProvider?.models[0]?.id ?? "default",
    };

    const workspaceStrategy = options.worktree
      ? {
          type: "worktree",
          ...(options.baseRef ? { baseRef: options.baseRef } : {}),
        }
      : { type: "project_root" };

    const result = (await this.requireSocket().call("orchestration.launchThread", {
      commandId: randomId("cmd"),
      projectId: options.projectId,
      title: options.title.trim() || "New thread",
      generateTitle: !options.title.trim(),
      modelSelection: fallbackModel,
      runtimeMode: "full-access",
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
    return result.threadId;
  }

  async updateThread(
    threadId: string,
    action:
      | { readonly type: "pin"; readonly pinned: boolean }
      | { readonly type: "settle"; readonly settled: boolean }
      | { readonly type: "archive"; readonly archived: boolean }
      | { readonly type: "rename"; readonly title: string }
      | { readonly type: "model"; readonly modelSelection: ModelSelection }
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
      case "rename":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.metadata.update",
          commandId,
          threadId,
          title: action.title,
        });
        break;
      case "model":
        await socket.call("orchestration.dispatchCommand", {
          type: "thread.model-selection.set",
          commandId,
          threadId,
          modelSelection: action.modelSelection,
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

  async getDiffPreview(cwd: string, _threadId?: string): Promise<DiffPreviewData> {
    const result = (await this.requireSocket().call("review.getDiffPreview", {
      cwd,
      sourceKind: "working-tree",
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
      limit: 120,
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

  async readFile(cwd: string, relativePath: string): Promise<string> {
    const res = (await this.requireSocket().call("projects.readFile", {
      cwd,
      relativePath,
    })) as { contents?: string; content?: string; text?: string };
    return res.contents ?? res.content ?? res.text ?? "";
  }

  attachTerminal(
    threadId: string,
    cwd: string,
    cols: number,
    rows: number,
    onEvent: (event: TerminalEvent) => void,
  ): () => void {
    return this.requireSocket().subscribe<Record<string, unknown>>(
      "terminal.attach",
      {
        threadId,
        terminalId: "term-1",
        cwd,
        cols,
        rows,
        restartIfNotRunning: true,
      },
      (frame) => {
        if (!frame || typeof frame !== "object") return;
        const type = frame.type;
        if (type === "snapshot") {
          const history =
            typeof frame.history === "string"
              ? frame.history
              : typeof frame.data === "string"
                ? frame.data
                : "";
          onEvent({ type: "snapshot", data: history });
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
    );
  }

  async writeTerminal(threadId: string, data: string): Promise<void> {
    await this.requireSocket().call("terminal.write", {
      threadId,
      terminalId: "term-1",
      data,
    });
  }

  async resizeTerminal(threadId: string, cols: number, rows: number): Promise<void> {
    await this.requireSocket().call("terminal.resize", {
      threadId,
      terminalId: "term-1",
      cols,
      rows,
    });
  }
}
