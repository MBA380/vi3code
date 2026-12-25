import { clearThreadDraftState } from "./composerDrafts";
import { updatePreferences } from "./preferences";
import { clearDismissedSuggestions, compareRuns } from "./promptSuggestion";
import type { ReviewCommentContextPayload } from "./reviewComments";
import {
  INITIAL_JUMP_LIST,
  pruneMissingThreads,
  pushJump,
  stepJump,
  type JumpEntry,
  type JumpListState,
} from "../vim/jumpList";
import { useSyncExternalStore } from "react";
import { collectFoldableIds } from "../components/transcriptRows";
import { orderKeysBetween } from "../protocol/orderKeys";
import { T3LiveBackend, detectDesktopBootstrap } from "../protocol/t3Connection";
import type {
  ApprovalDecision,
  BackendAdapter,
  ChatAttachmentInput,
  CheckpointRecord,
  ConnectionState,
  ModelSelection,
  OlderSettledThreadsInfo,
  ProjectScript,
  ProjectShell,
  QueuedMessageView,
  RuntimeMode,
  ServerConfigSnapshot,
  ShellEvent,
  ThreadGroup,
  ThreadProjection,
  ThreadRunRecord,
  ThreadShell,
  ThreadStreamEvent,
  ThreadWorkspaceDestination,
  TerminalMetadataEvent,
  TerminalSummaryInfo,
  TurnItem,
  TurnItemAttachment,
} from "../protocol/types";
import {
  defaultRegion, resolveCycleFocus, resolveHorizontalFocus, resolveVerticalEdgeHint, resolveVerticalFocus,
  type WorkspaceLayout,
} from "../vim/navigation";
import type {
  InspectorTab,
  PaneId,
  PaneRegion,
  SidebarFilter,
  SidebarViewMode,
  ThemeId,
  VimMode,
} from "../vim/types";

// A pane opened at the end follows newly rendered rows, including folded work.
export const LATEST_ROW = Number.MAX_SAFE_INTEGER;
export const SIDEBAR_FILTERS: readonly SidebarFilter[] = ["all", "active", "running", "attention", "snoozed", "archived"];

export const RUNTIME_MODE_LABELS: Record<RuntimeMode, string> = {
  "full-access": "Full access",
  "auto": "Auto",
  "auto-accept-edits": "Auto-accept edits",
  "approval-required": "Approval required",
};

export interface ToastMessage {
  readonly id: string;
  readonly text: string;
  readonly tone: "info" | "success" | "warning" | "error";
}

export type ActiveModal =
  | null
  | "fuzzy"
  | "models"
  | "details"
  | "sidebar-rows"
  | "automations"
  | "settings"
  | "usage"
  | "usage-report"
  | "connection"
  | "help"
  | "new-thread"
  | "new-worktree"
  | "rename"
  | "add-project"
  | "git-branch"
  | "thread-search"
  | "thread-group"
  | "move-workspace"
  | "delete-thread"
  | "thread-tags";

export interface ThreadGroupModalRequest {
  readonly mode: "assign" | "edit";
  readonly threadId?: string;
  readonly threadIds?: ReadonlyArray<string>;
  readonly group?: ThreadGroup;
}

export interface WorkspaceState {
  readonly composerInjections: Readonly<Record<string, {
    readonly text: string;
    readonly attachments?: ReadonlyArray<ChatAttachmentInput>;
    readonly nonce: number;
  }>>;
  readonly focusComposerRequest: { readonly threadId: string; readonly nonce: number } | null;
  readonly voiceToggleRequest: { readonly threadId: string; readonly nonce: number; readonly paneId?: PaneId } | null;
  readonly editQueuedRequest: { readonly threadId: string; readonly runId: string; readonly nonce: number; readonly paneId?: PaneId } | null;
  readonly focusTerminalNonce: number;
  readonly connection: ConnectionState;
  readonly liveUsage?: ServerConfigSnapshot["usageProviders"];
  readonly serverConfig: ServerConfigSnapshot | null;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly archivedThreads: ReadonlyArray<ThreadShell>;
  readonly olderSettled: OlderSettledThreadsInfo | null;
  readonly loadingOlderSettled: boolean;
  readonly projections: Readonly<Record<string, ThreadProjection>>;
  readonly threadFamilies: Readonly<Record<string, ReadonlyArray<ThreadShell>>>;
  readonly runningTerminalsByThread: Readonly<Record<string, number>>;
  readonly primaryThreadId: string | null;
  readonly secondaryThreadId: string | null;
  readonly activePane: PaneId;
  readonly previousPane: PaneId | null;
  readonly activeRegion: PaneRegion;
  readonly focusRequest: { readonly pane: PaneId; readonly region?: PaneRegion; readonly nonce: number } | null;
  readonly splitRatio: number;
  readonly maximized: boolean;
  readonly edgeHint: { readonly side: Direction; readonly text: string; readonly nonce: number } | null;
  readonly lastThreadPane: "primary" | "secondary";
  readonly vimMode: VimMode;
  readonly sidebarOpen: boolean;
  readonly sidebarViewMode: SidebarViewMode;
  readonly zenMode: boolean;
  readonly sidebarFilter: SidebarFilter;
  readonly sidebarSearch: string;
  readonly sidebarCursor: number;
  readonly collapsedProjects: Readonly<Record<string, boolean>>;
  readonly collapsedGroups: Readonly<Record<string, boolean>>;
  readonly workingShelfOpen: boolean;
  readonly settledShelfOpen: boolean;
  readonly groupModalRequest: ThreadGroupModalRequest | null;
  readonly newThreadGroup: ThreadGroup | null;
  readonly itemCursorByPane: Readonly<{ primary: number; secondary: number }>;
  readonly expandedItems: Readonly<Record<string, boolean>>;
  readonly inspectorOpen: boolean;
  readonly contextRailOpen: boolean;
  readonly inspectorTab: InspectorTab;
  readonly inspectorCursor: number;
  readonly inspectorFileToOpen: string | null;
  readonly fileToOpenNonce: number;
  readonly inspectorFilesMode: "tree" | "grep";
  readonly inspectorGrepQuery: string;
  readonly browserPendingUrl: string | null;
  readonly activeModal: ActiveModal;
  readonly deleteTargetThreadId: string | null;
  readonly modalTargetThreadId: string | null;
  readonly theme: ThemeId;
  readonly toasts: ReadonlyArray<ToastMessage>;
}

type Direction = "left" | "right" | "up" | "down";
type MutationResult = { readonly ok: boolean; readonly error?: string };
type SavedLayout = Pick<WorkspaceState,
  "sidebarOpen" | "inspectorOpen" | "primaryThreadId" | "secondaryThreadId" | "splitRatio" |
  "activePane" | "lastThreadPane" | "activeRegion" | "inspectorTab" | "itemCursorByPane"
>;

function cursorForThread(state: SavedLayout, id: string | null): number {
  if (id && id === state.primaryThreadId) return state.itemCursorByPane.primary;
  if (id && id === state.secondaryThreadId) return state.itemCursorByPane.secondary;
  return LATEST_ROW;
}

const THEME_STORAGE_KEY = "vi3code:theme";
const LAST_REMOTE_STORAGE_KEY = "vi3code:last-remote";

function loadSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "tokyo-night" || raw === "catppuccin" || raw === "gruvbox" || raw === "obsidian") {
      return raw;
    }
  } catch {}
  return "tokyo-night";
}

export function loadSavedRemoteConfig(): { httpBaseUrl: string; token: string } {
  try {
    const raw = localStorage.getItem(LAST_REMOTE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { httpBaseUrl?: string; token?: string };
      return {
        httpBaseUrl: parsed.httpBaseUrl ?? "http://127.0.0.1:3773",
        token: parsed.token ?? "",
      };
    }
  } catch {}
  return { httpBaseUrl: "http://127.0.0.1:3773", token: "" };
}

function saveRemoteConfig(httpBaseUrl: string, token: string): void {
  try {
    localStorage.setItem(LAST_REMOTE_STORAGE_KEY, JSON.stringify({ httpBaseUrl, token }));
  } catch {}
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseHashRoute(): { primary: string | null; secondary: string | null } {
  if (typeof window === "undefined") return { primary: null, secondary: null };
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (hash.startsWith("split/")) {
    const parts = hash.slice("split/".length).split("/");
    const primary = parts[0] ? safeDecode(parts[0]) : null;
    const secondary = parts[1] ? safeDecode(parts[1]) : null;
    return { primary: primary ?? secondary, secondary: primary && secondary !== primary ? secondary : null };
  }
  if (hash.startsWith("thread/")) {
    const id = safeDecode(hash.slice("thread/".length));
    return { primary: id || null, secondary: null };
  }
  return { primary: null, secondary: null };
}

function writeHashRoute(primary: string | null, secondary: string | null): void {
  if (typeof window === "undefined") return;
  try {
    const next =
      primary && secondary
        ? `#/split/${encodeURIComponent(primary)}/${encodeURIComponent(secondary)}`
        : primary
          ? `#/thread/${encodeURIComponent(primary)}`
          : "#/";
    if (window.location.hash !== next) {
      window.history.replaceState(null, "", next);
    }
  } catch {}
}

export function isThreadAttention(thread: ThreadShell): boolean {
  if (thread.archivedAt || thread.settledAt) return false;
  if (thread.pendingRuntimeRequest) return true;
  if (thread.status === "waiting" || thread.status === "failed") return true;
  if (
    thread.status === "idle" &&
    thread.latestRunCompletedAt &&
    (!thread.lastVisitedAt || thread.latestRunCompletedAt > thread.lastVisitedAt)
  ) {
    return true;
  }
  return false;
}

export function isThreadRunning(thread: ThreadShell): boolean {
  return (
    thread.status === "running" ||
    thread.status === "starting" ||
    thread.status === "preparing" ||
    thread.status === "queued"
  );
}

const ACTIVE_RUN_STATUSES = new Set<string>(["preparing", "starting", "running", "waiting"]);
const WORKING_RUN_STATUSES = new Set<string>(["preparing", "starting", "running"]);

export interface PendingApprovalView {
  readonly requestId: string;
  readonly requestKind: string;
  readonly createdAt?: string;
  readonly detail?: string;
  readonly reason?: string;
  readonly appName?: string;
  readonly options?: ReadonlyArray<{ readonly id?: string; readonly label?: string; readonly decision?: string }>;
  readonly responseCapability: "live" | "not_resumable";
  readonly supportsFeedback: boolean;
  readonly hasTurnItem: boolean;
}

export interface PendingUserInputView {
  readonly createdAt: string;
  readonly questions: Extract<TurnItem, { type: "user_input_request" }>["questions"];
  readonly requestId: string;
  readonly responseCapability: string;
  readonly dismissible: boolean;
}

export interface ThreadExecutionState {
  readonly activeRun: ThreadRunRecord | null;
  readonly interruptibleRun: ThreadRunRecord | null;
  readonly isWorking: boolean;
  readonly isWaiting: boolean;
  readonly isWaitingForBackground: boolean;
  readonly pendingBackgroundCount: number;
  readonly isHeldQueue: boolean;
  readonly queuedMessages: ReadonlyArray<QueuedMessageView>;
  readonly pendingApprovals: ReadonlyArray<PendingApprovalView>;
  readonly pendingUserInputs: ReadonlyArray<PendingUserInputView>;
  readonly latestRunError: string | null;
  readonly latestTerminalNotice: string | null;
  readonly pendingStopRequest: boolean;
}

export function deriveActiveRun(runs: ReadonlyArray<ThreadRunRecord> = []): ThreadRunRecord | null {
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    if (run && ACTIVE_RUN_STATUSES.has(run.status)) return run;
  }
  return null;
}

export function deriveThreadExecution(
  thread: ThreadShell | null,
  projection: ThreadProjection | null,
): ThreadExecutionState {
  const effectiveThread = projection?.thread ?? thread;
  const runs = projection?.runs ?? [];
  const messages = projection?.messages ?? [];
  const rawItems = projection?.rawTurnItems ?? projection?.items ?? [];
  const visibleItems = projection?.items ?? [];
  const runtimeRequests = projection?.runtimeRequests ?? [];

  const activeRun = deriveActiveRun(runs);
  const interruptibleRun =
    activeRun ??
    (effectiveThread?.activeRunId &&
    effectiveThread.status !== "queued" &&
    ACTIVE_RUN_STATUSES.has(effectiveThread.status)
      ? {
          id: effectiveThread.activeRunId,
          ordinal: 0,
          status: effectiveThread.status,
        }
      : null);

  const automaticMessageIds = new Set(
    messages
      .filter((m) => m.delegatedCompletion !== undefined || m.notification !== undefined)
      .map((m) => m.id),
  );

  const queuedRuns = runs
    .filter((r) => r.status === "queued" && (!r.userMessageId || !automaticMessageIds.has(r.userMessageId)))
    .slice()
    .sort((a, b) => (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal) || a.ordinal - b.ordinal);

  const queuedMessages: QueuedMessageView[] = queuedRuns.map((run, idx) => {
    const msg = run.userMessageId ? messages.find((m) => m.id === run.userMessageId) : undefined;
    const rawUserItem = rawItems.find(
      (it): it is Extract<TurnItem, { type: "user_message" }> =>
        it.type === "user_message" &&
        ((run.userMessageId && it.messageId === run.userMessageId) || it.runId === run.id),
    );
    const text =
      msg?.context?.guest?.text ??
      msg?.text ??
      rawUserItem?.text ??
      "Queued message";
    const attachments = msg?.attachments ?? rawUserItem?.attachments ?? [];
    return {
      runId: run.id,
      messageId: run.userMessageId ?? null,
      text,
      attachments,
      queuePosition: run.queuePosition ?? idx + 1,
      queueHeld: run.queueHeld === true,
      startsOwnTurn: run.freshContext === true || run.outputSchema !== undefined,
    };
  });

  const isHeldQueue = queuedRuns.some((r) => r.queueHeld === true);

  const pendingApprovals: PendingApprovalView[] = [];
  const pendingUserInputs: PendingUserInputView[] = [];
  for (const req of runtimeRequests) {
    if (req.status !== "pending") continue;
    const capType = req.responseCapability?.type ?? "live";
    if (req.kind === "user_input") {
      const item = rawItems.findLast(
        (it): it is Extract<TurnItem, { type: "user_input_request" }> =>
          it.type === "user_input_request" && it.requestId === req.id,
      );
      if (!item || !Array.isArray(item.questions) || !item.questions.length) continue;
      pendingUserInputs.push({
        createdAt: req.createdAt ?? "",
        questions: item.questions,
        requestId: req.id,
        responseCapability: capType,
        dismissible: item.responseMode === "message" || capType === "message",
      });
      continue;
    }
    if (req.kind === "auth_refresh" || req.kind === "dynamic_tool_call") continue;
    const item = visibleItems.find(
      (it): it is Extract<TurnItem, { type: "approval_request" }> =>
        it.type === "approval_request" && it.requestId === req.id,
    );
    pendingApprovals.push({
      requestId: req.id,
      requestKind: req.kind,
      createdAt: req.createdAt,
      detail: item?.prompt ?? req.prompt ?? req.detail,
      reason: item?.reason ?? req.reason,
      appName: item?.appName ?? req.appName,
      options: item?.options ?? req.options,
      responseCapability: capType === "live" ? "live" : "not_resumable",
      supportsFeedback: capType === "live" && req.responseCapability?.supportsFeedback !== false,
      hasTurnItem: Boolean(item),
    });
  }

  const bgTaskCount = effectiveThread?.pendingBackgroundTasks?.length ?? 0;
  const subagentCount = effectiveThread?.runningSubagentCount ?? 0;
  const pendingBackgroundCount = Math.max(bgTaskCount, subagentCount);
  const isWaitingForBackground = pendingBackgroundCount > 0;

  const isWaiting =
    activeRun?.status === "waiting" ||
    pendingApprovals.length > 0 ||
    pendingUserInputs.length > 0 ||
    effectiveThread?.status === "waiting" ||
    Boolean(effectiveThread?.pendingRuntimeRequest) ||
    isWaitingForBackground;

  const isWorking =
    (activeRun !== null && WORKING_RUN_STATUSES.has(activeRun.status)) ||
    (runs.length === 0 &&
      Boolean(effectiveThread && WORKING_RUN_STATUSES.has(effectiveThread.status)));

  const latestNonQueuedRun = [...runs].reverse().find((r) => r.status !== "queued") ?? null;
  const rawError =
    (latestNonQueuedRun?.status === "failed"
      ? latestNonQueuedRun.failure?.message || latestNonQueuedRun.error
      : null) ||
    (effectiveThread?.status === "failed" || (!isWorking && effectiveThread?.lastError)
      ? effectiveThread?.lastError ?? null
      : null);

  const hasMatchingErrorItem =
    Boolean(rawError) &&
    visibleItems.some(
      (it) =>
        it.type === "error" &&
        it.failure?.message &&
        it.failure.message.trim() === rawError!.trim(),
    );
  const latestRunError = rawError && !hasMatchingErrorItem ? rawError : null;

  const latestTerminalNotice =
    !isWorking && !isWaiting && !isWaitingForBackground && !latestRunError
      ? latestNonQueuedRun?.status === "interrupted" || effectiveThread?.status === "interrupted"
        ? "Run interrupted."
        : latestNonQueuedRun?.status === "cancelled" || effectiveThread?.status === "cancelled"
          ? "Run cancelled."
          : null
      : null;

  const pendingStopRequest = Boolean(
    activeRun &&
      rawItems.some(
        (it) =>
          it.type === "run_interrupt_request" &&
          it.runId === activeRun.id &&
          (it.status === "running" || it.status === "waiting"),
      ),
  );

  return {
    activeRun,
    interruptibleRun,
    isWorking,
    isWaiting,
    isWaitingForBackground,
    pendingBackgroundCount,
    isHeldQueue,
    queuedMessages,
    pendingApprovals,
    pendingUserInputs: pendingUserInputs.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    latestRunError,
    latestTerminalNotice,
    pendingStopRequest,
  };
}

function isQueuedUserItemHidden(
  item: TurnItem,
  runs: ReadonlyArray<ThreadRunRecord> = [],
): boolean {
  if (item.type !== "user_message" || item.inputIntent !== "queued_turn") return false;
  if (!item.runId) return item.status === "pending";
  const run = runs.find((r) => r.id === item.runId);
  return run ? run.status === "queued" : item.status === "pending";
}

function upsertByOrdinal(items: ReadonlyArray<TurnItem>, item: TurnItem): TurnItem[] {
  const idx = items.findIndex((i) => i.id === item.id);
  return idx >= 0
    ? items.map((i, pos) => (pos === idx ? item : i))
    : [...items, item].sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
}

function upsert<T extends { readonly id: string }>(records: readonly T[] = [], record: T): T[] {
  const index = records.findIndex((value) => value.id === record.id);
  return index < 0 ? [...records, record] : records.with(index, record);
}

function patchThreadInList(
  list: ReadonlyArray<ThreadShell>,
  threadId: string,
  patch: Partial<ThreadShell>,
): { readonly list: ReadonlyArray<ThreadShell>; readonly found: boolean } {
  let idx = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i]!.id === threadId) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return { list, found: false };
  const next = list.slice();
  next[idx] = { ...list[idx]!, ...patch };
  return { list: next, found: true };
}

function removeThreadFromList(
  list: ReadonlyArray<ThreadShell>,
  threadId: string,
): ReadonlyArray<ThreadShell> {
  const idx = list.findIndex((t) => t.id === threadId);
  if (idx < 0) return list;
  const next = list.slice();
  next.splice(idx, 1);
  return next;
}

// Build the record and its mirror together. A failed validation discards both changes.
function applyTextDelta(
  projection: ThreadProjection,
  event: Extract<ThreadStreamEvent, { kind: "text-delta" }>,
): ThreadProjection | null {
  const { target, id, offset, chunk, done, mirrorItemId } = event;
  const matches = (text: string) =>
    typeof text === "string" && (typeof offset !== "number" || text.length === offset);
  let next = projection;
  if (target === "message") {
    const messages = projection.messages;
    let msgIdx = -1;
    if (messages) {
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]!.id === id) {
          msgIdx = i;
          break;
        }
      }
    }
    const message = msgIdx >= 0 ? messages![msgIdx]! : undefined;
    if (!message || message.streaming === false || !matches(message.text)) return null;
    next = {
      ...projection,
      messages: messages!.with(msgIdx, {
        ...message,
        text: message.text + chunk,
        streaming: done ? false : message.streaming,
        updatedAt: event.updatedAt ?? message.updatedAt,
      }),
    };
  } else if (target === "plan") {
    const plans = projection.plans;
    let planIdx = -1;
    if (plans) {
      for (let i = plans.length - 1; i >= 0; i--) {
        if (plans[i]!.id === id) {
          planIdx = i;
          break;
        }
      }
    }
    const plan = planIdx >= 0 ? plans![planIdx]! : undefined;
    if (plan?.markdown == null || !matches(plan.markdown)) return null;
    next = {
      ...projection,
      plans: plans!.with(planIdx, {
        ...plan,
        markdown: plan.markdown + chunk,
        updatedAt: event.updatedAt ?? plan.updatedAt,
      }),
    };
  }

  const itemId = target === "turn-item" ? id : mirrorItemId;
  if (itemId === undefined) return next;
  const items = projection.items;
  let itemIdx = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i]!.id === itemId) {
      itemIdx = i;
      break;
    }
  }
  if (itemIdx < 0) return null;
  const item = items[itemIdx]!;
  if (item.type !== "assistant_message" && item.type !== "reasoning" && item.type !== "proposed_plan") return null;
  if (target === "message" && (item.type !== "assistant_message" || item.messageId !== id)) return null;
  if (target === "plan" && (item.type !== "proposed_plan" || item.planId !== id)) return null;
  if (item.streaming === false || item.status !== "running") return null;
  const text = item.type === "proposed_plan" ? item.markdown : item.text;
  if (!matches(text)) return null;
  const updatedAt = (target === "turn-item" ? undefined : event.mirrorUpdatedAt) ?? event.updatedAt ?? item.updatedAt;
  const patch = done ? { streaming: false, status: "completed", completedAt: updatedAt } : {};
  const nextItems = items.slice();
  nextItems[itemIdx] = item.type === "proposed_plan"
    ? { ...item, ...patch, updatedAt, markdown: text + chunk }
    : { ...item, ...patch, updatedAt, text: text + chunk };
  return { ...next, items: nextItems, updatedAt: event.updatedAt ?? projection.updatedAt };
}

export class WorkspaceStore {
  private connectionGen = 0;
  private serverConfigRev = 0;
  private archiveSnapshotLoaded = false;
  private pendingRoutePrimaryId: string | null = null;
  private pendingRouteSecondaryId: string | null = null;
  private preZenState: { sidebarOpen: boolean; inspectorOpen: boolean; activePane: PaneId } | null = null;
  private preMaximized: SavedLayout | null = null;
  private injectionNonce = 0;
  private state: WorkspaceState;
  private listeners = new Set<() => void>();
  private backend: BackendAdapter | null = null;
  private unsubShell: (() => void) | null = null;
  private lastResync = new Map<string, number>();
  private pendingResync = new Map<string, ReturnType<typeof setTimeout>>();
  private scriptTimers = new Set<ReturnType<typeof setTimeout>>();
  private inFlightFamilies = new Map<string, Promise<void>>();
  private pendingRollbacks = new Map<string, { threadId: string; checkpointId: string }>();
  private toastTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private threadSubs = new Map<string, () => void>();
  private unsubServerConfig: (() => void) | null = null;
  private unsubTerminalMetadata: (() => void) | null = null;
  private terminalSummaries = new Map<string, TerminalSummaryInfo>();
  private workspaceSnapshotInFlight = new Set<string>();
  private workspaceSnapshotMeta = new Map<string, { lastRequestedAt: number; failedAttempts: number; retryNotBefore: number }>();
  private workspaceSnapshotTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingTextDeltas = new Map<string, Array<Extract<ThreadStreamEvent, { kind: "text-delta" }>>>();
  private deltaFlushHandle: { kind: "raf" | "timeout"; id: number | ReturnType<typeof setTimeout> } | null = null;
  private jumpList: JumpListState = INITIAL_JUMP_LIST;

  constructor() {
    const theme = loadSavedTheme();
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", theme);
      if (
        typeof window !== "undefined" &&
        (window.desktopBridge || (typeof navigator !== "undefined" && /Electron\//i.test(navigator.userAgent)))
      ) {
        const plat =
          window.desktopBridge?.getClientPlatform?.() ??
          (typeof navigator !== "undefined" && /mac/i.test(navigator.platform) ? "darwin" : "linux");
        document.documentElement.dataset.desktopOverlay = plat === "darwin" ? "left" : "right";
      }
    }
    const route = parseHashRoute();
    this.state = {
      composerInjections: {},
      focusComposerRequest: null,
      voiceToggleRequest: null,
      editQueuedRequest: null,
      focusTerminalNonce: 0,
      connection: { status: "disconnected" },
      serverConfig: null,
      projects: [],
      threads: [],
      archivedThreads: [],
      olderSettled: null,
      loadingOlderSettled: false,
      projections: {},
      threadFamilies: {},
      runningTerminalsByThread: {},
      primaryThreadId: route.primary,
      secondaryThreadId: route.secondary,
      activePane: "primary",
      previousPane: null,
      activeRegion: "transcript",
      focusRequest: null,
      splitRatio: 0.5,
      maximized: false,
      edgeHint: null,
      lastThreadPane: "primary",
      vimMode: "NORMAL",
      sidebarOpen: true,
      sidebarViewMode: "activity",
      zenMode: false,
      sidebarFilter: "all",
      sidebarSearch: "",
      sidebarCursor: 0,
      collapsedProjects: {},
      collapsedGroups: {},
      workingShelfOpen: true,
      settledShelfOpen: false,
      groupModalRequest: null,
      newThreadGroup: null,
      itemCursorByPane: { primary: LATEST_ROW, secondary: LATEST_ROW },
      expandedItems: {},
      inspectorOpen: false,
      contextRailOpen: true,
      inspectorTab: "diff",
      inspectorCursor: 0,
      inspectorFileToOpen: null,
      fileToOpenNonce: 0,
      inspectorFilesMode: "tree",
      inspectorGrepQuery: "",
      browserPendingUrl: null,
      activeModal: null,
      deleteTargetThreadId: null,
      modalTargetThreadId: null,
      theme,
      toasts: [],
    };
  }

  getState = (): WorkspaceState => this.state;
  getBackend = (): BackendAdapter | null => this.backend;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(updater: Partial<WorkspaceState> | ((prev: WorkspaceState) => WorkspaceState)): void {
    const prev = this.state;
    const next = typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
    if (next === prev) return;
    let activePane = next.activePane;
    if (activePane === "sidebar" && !next.sidebarOpen) activePane = next.lastThreadPane;
    if (activePane === "inspector" && !next.inspectorOpen) activePane = next.lastThreadPane;
    if (activePane === "secondary" && !next.secondaryThreadId) activePane = "primary";
    const lastThreadPane = !next.secondaryThreadId ? "primary"
      : activePane === "primary" || activePane === "secondary" ? activePane : next.lastThreadPane;
    const paneChanged = activePane !== prev.activePane;
    const primaryChanged = next.primaryThreadId !== prev.primaryThreadId;
    const secondaryChanged = next.secondaryThreadId !== prev.secondaryThreadId;
    const threadsChanged = primaryChanged || secondaryChanged;
    const regionChanged = paneChanged || (activePane === "inspector" && next.inspectorTab !== prev.inspectorTab)
      || (activePane === "primary" && primaryChanged) || (activePane === "secondary" && secondaryChanged);
    const layoutChanged = threadsChanged || next.sidebarOpen !== prev.sidebarOpen || next.inspectorOpen !== prev.inspectorOpen;
    // Follow a conversation across a swap or promotion. Restoring a saved layout supplies its own cursors.
    const itemCursorByPane = threadsChanged && next.itemCursorByPane === prev.itemCursorByPane
      ? { primary: cursorForThread(prev, next.primaryThreadId), secondary: cursorForThread(prev, next.secondaryThreadId) }
      : next.itemCursorByPane;
    const requested = next.focusRequest !== prev.focusRequest && next.focusRequest?.pane === activePane;
    const activeRegion = regionChanged && !requested ? defaultRegion(activePane, next.inspectorTab) : next.activeRegion;
    const clearHint = layoutChanged || regionChanged || activeRegion !== prev.activeRegion;
    const clearDelete = next.activeModal !== "delete-thread" && next.deleteTargetThreadId !== null;
    // Most updates are streaming content and need no further state copy.
    this.state = activePane !== next.activePane || lastThreadPane !== next.lastThreadPane ||
      regionChanged || layoutChanged || clearDelete || (clearHint && next.edgeHint)
      ? {
          ...next,
          activePane,
          lastThreadPane,
          previousPane: paneChanged ? prev.activePane : next.previousPane,
          activeRegion,
          focusRequest: regionChanged && !requested ? null : next.focusRequest,
          edgeHint: clearHint ? null : next.edgeHint,
          itemCursorByPane,
          deleteTargetThreadId: clearDelete ? null : next.deleteTargetThreadId,
        }
      : next;
    for (const listener of this.listeners) listener();
  }

  pushToast(text: string, tone: ToastMessage["tone"] = "info"): void {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let evicted: ReadonlyArray<ToastMessage> = [];
    this.setState((prev) => {
      if (prev.toasts.length >= 4) {
        evicted = prev.toasts.slice(0, prev.toasts.length - 3);
      }
      return {
        ...prev,
        toasts: [...prev.toasts.slice(-3), { id, text, tone }],
      };
    });
    for (const old of evicted) {
      const timer = this.toastTimers.get(old.id);
      if (timer !== undefined) {
        clearTimeout(timer);
        this.toastTimers.delete(old.id);
      }
    }
    const timer = setTimeout(() => {
      this.toastTimers.delete(id);
      this.setState((prev) => ({
        ...prev,
        toasts: prev.toasts.filter((t) => t.id !== id),
      }));
    }, 3400);
    this.toastTimers.set(id, timer);
  }

  dismissToast(id: string): void {
    const timer = this.toastTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.toastTimers.delete(id);
    }
    this.setState((prev) => {
      const next = prev.toasts.filter((t) => t.id !== id);
      return next.length === prev.toasts.length ? prev : { ...prev, toasts: next };
    });
  }

  async copyMessage(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.pushToast("Copied to clipboard", "success");
    } catch {
      this.pushToast("Clipboard unavailable. Select the text and copy it manually.", "error");
    }
  }

  async boot(): Promise<void> {
    const desktopBootstrap = detectDesktopBootstrap();
    if (desktopBootstrap) {
      try {
        await this.connectDesktop(
          desktopBootstrap.httpBaseUrl,
          desktopBootstrap.wsBaseUrl,
          desktopBootstrap.bootstrapToken,
          desktopBootstrap.label ?? "T3 Code Desktop",
        );
        return;
      } catch (err) {
        this.pushToast(
          `Desktop backend unreachable (${err instanceof Error ? err.message : String(err)}). Loaded sandbox.`,
          "warning",
        );
      }
    }
    await this.connectDemo();
  }

  async connectDesktop(
    httpBaseUrl: string,
    wsBaseUrl?: string,
    bootstrapToken?: string,
    label = "T3 Code Local",
  ): Promise<void> {
    const live = new T3LiveBackend({
      mode: "desktop",
      label,
      httpBaseUrl,
      wsBaseUrl,
      bootstrapToken,
      onDisconnect: (reason) => {
        if (this.backend !== live) return;
        this.setState({ connection: { status: "error", message: reason, label } });
        this.pushToast(`Disconnected: ${reason}`, "error");
      },
    });
    await this.attachBackend(live);
  }

  async connectRemote(httpBaseUrl: string, token?: string): Promise<void> {
    const label = new URL(httpBaseUrl).host;
    const live = new T3LiveBackend({
      mode: "remote",
      label,
      httpBaseUrl,
      bearerToken: token?.trim() || undefined,
      onDisconnect: (reason) => {
        if (this.backend !== live) return;
        this.setState({ connection: { status: "error", message: reason, label } });
        this.pushToast(`Disconnected from ${label}: ${reason}`, "error");
      },
    });
    await this.attachBackend(live);
    if (this.backend === live) {
      saveRemoteConfig(httpBaseUrl, token ?? "");
      this.pushToast(`Connected to ${label}`, "success");
    }
  }

  async connectDemo(): Promise<void> {
    const gen = this.connectionGen;
    const { DemoBackend } = await import("../protocol/demoBackend");
    if (gen !== this.connectionGen) return;
    const demo = new DemoBackend();
    await this.attachBackend(demo);
  }

  private async attachBackend(adapter: BackendAdapter): Promise<void> {
    const gen = ++this.connectionGen;
    this.teardownBackend();
    const route = parseHashRoute();
    this.setState({
      primaryThreadId: route.primary,
      secondaryThreadId: route.secondary,
      composerInjections: {},
      serverConfig: null,
      liveUsage: undefined,
      connection: { status: "connecting", label: adapter.label },
      projects: [],
      threads: [],
      archivedThreads: [],
      olderSettled: null,
      loadingOlderSettled: false,
      projections: {},
      threadFamilies: {},
      runningTerminalsByThread: {},
    });

    try {
      await adapter.connect();
      if (gen !== this.connectionGen) return adapter.disconnect();
    } catch (err) {
      if (gen !== this.connectionGen) return adapter.disconnect();
      const message = err instanceof Error ? err.message : String(err);
      this.setState({ connection: { status: "error", message, label: adapter.label } });
      throw err;
    }

    this.backend = adapter;
    this.setState({
      connection: {
        status: "connected",
        mode: adapter.mode,
        label: adapter.label,
        httpBaseUrl: adapter.httpBaseUrl,
      },
    });

    const configRevAtCall = this.serverConfigRev;
    adapter
      .getServerConfig()
      .then((serverConfig) => {
        if (gen !== this.connectionGen) return;
        if (this.serverConfigRev !== configRevAtCall) return;
        this.serverConfigRev += 1;
        this.setState({ serverConfig });
      })
      .catch(() => {});

    this.unsubShell = adapter.subscribeShell((event) => {
      if (gen !== this.connectionGen) return;
      this.handleShellEvent(event);
    });

    this.unsubServerConfig = adapter.subscribeServerConfig?.((serverConfig) => {
      if (gen !== this.connectionGen) return;
      this.serverConfigRev += 1;
      this.setState({ serverConfig });
    }) ?? null;

    this.unsubTerminalMetadata = adapter.subscribeTerminalMetadata?.((event) => {
      if (gen !== this.connectionGen) return;
      this.handleTerminalMetadataEvent(event);
    }) ?? null;
  }

  private handleTerminalMetadataEvent(event: TerminalMetadataEvent): void {
    if (event.type === "snapshot") {
      this.terminalSummaries.clear();
      if (Array.isArray(event.terminals)) {
        for (const summary of event.terminals) {
          this.terminalSummaries.set(`${summary.threadId}\0${summary.terminalId}`, summary);
        }
      }
    } else if (event.type === "upsert") {
      this.terminalSummaries.set(
        `${event.terminal.threadId}\0${event.terminal.terminalId}`,
        event.terminal,
      );
    } else if (event.type === "remove") {
      this.terminalSummaries.delete(`${event.threadId}\0${event.terminalId}`);
    }
    const counts: Record<string, number> = {};
    for (const summary of this.terminalSummaries.values()) {
      const active =
        summary.hasRunningSubprocess === true ||
        (summary.hasRunningSubprocess !== false && summary.status === "running");
      if (!active) continue;
      counts[summary.threadId] = (counts[summary.threadId] ?? 0) + 1;
    }
    this.setState({ runningTerminalsByThread: counts });
  }

  disconnect(): void {
    ++this.connectionGen;
    this.teardownBackend();
    this.setState({ connection: { status: "disconnected" } });
  }

  private teardownBackend(): void {
    this.serverConfigRev = 0;
    this.archiveSnapshotLoaded = false;
    this.pendingRoutePrimaryId = null;
    this.pendingRouteSecondaryId = null;
    this.inFlightFamilies.clear();
    this.pendingRollbacks.clear();
    this.workspaceSnapshotInFlight.clear();
    this.workspaceSnapshotMeta.clear();
    for (const timer of this.workspaceSnapshotTimers.values()) clearTimeout(timer);
    this.workspaceSnapshotTimers.clear();
    this.cancelTextDeltaFlush();
    this.pendingTextDeltas.clear();
    this.unsubShell?.();
    this.unsubShell = null;
    this.unsubServerConfig?.();
    this.unsubServerConfig = null;
    this.unsubTerminalMetadata?.();
    this.unsubTerminalMetadata = null;
    this.terminalSummaries.clear();
    for (const unsub of this.threadSubs.values()) unsub();
    this.threadSubs.clear();
    this.lastResync.clear();
    for (const timer of this.pendingResync.values()) clearTimeout(timer);
    this.pendingResync.clear();
    for (const timer of this.scriptTimers) clearTimeout(timer);
    this.scriptTimers.clear();
    for (const timer of this.toastTimers.values()) clearTimeout(timer);
    this.toastTimers.clear();
    clearThreadDraftState();
    clearDismissedSuggestions();
    this.backend?.disconnect();
    this.backend = null;
    this.preMaximized = null;
    this.setState({ olderSettled: null, loadingOlderSettled: false, maximized: false });
  }

  private handleShellEvent(event: ShellEvent): void {
    if (event.kind === "archive.snapshot") {
      this.archiveSnapshotLoaded = true;
      const pendingPrimary = this.pendingRoutePrimaryId;
      const pendingSecondary = this.pendingRouteSecondaryId;
      this.pendingRoutePrimaryId = null;
      this.pendingRouteSecondaryId = null;
      this.setState((prev) => {
        const active = new Set(prev.threads.map((t) => t.id));
        const archivedThreads = event.threads.filter((t) => !active.has(t.id));
        const knownIds = new Set([...active, ...archivedThreads.map((t) => t.id)]);
        let primaryThreadId = prev.primaryThreadId;
        let secondaryThreadId = prev.secondaryThreadId;
        let changed = false;
        if (pendingPrimary && primaryThreadId === pendingPrimary && !knownIds.has(pendingPrimary)) {
          primaryThreadId = prev.threads[0]?.id ?? archivedThreads[0]?.id ?? null;
          changed = true;
        }
        if (pendingSecondary && secondaryThreadId === pendingSecondary && !knownIds.has(pendingSecondary)) {
          secondaryThreadId = null;
          changed = true;
        }
        if (secondaryThreadId && secondaryThreadId === primaryThreadId) {
          secondaryThreadId = null;
          changed = true;
        }
        if (changed) writeHashRoute(primaryThreadId, secondaryThreadId);
        return changed
          ? { ...prev, archivedThreads, primaryThreadId, secondaryThreadId }
          : { ...prev, archivedThreads };
      });
      this.syncThreadSubscriptions();
      return;
    }

    if (event.kind === "snapshot") {
      const { projects, threads, archivedThreads, olderSettled } = event.snapshot;
      const prev = this.state;
      const active = new Set(threads.map((t) => t.id));
      const nextArchived = (archivedThreads.length > 0 ? archivedThreads : prev.archivedThreads)
        .filter((t) => !active.has(t.id));
      const allIds = new Set([...threads.map((t) => t.id), ...nextArchived.map((t) => t.id)]);
      const nextPendingPrimary =
        !this.archiveSnapshotLoaded && prev.primaryThreadId && !allIds.has(prev.primaryThreadId)
          ? prev.primaryThreadId
          : null;
      const nextPendingSecondary =
        !this.archiveSnapshotLoaded && prev.secondaryThreadId && !allIds.has(prev.secondaryThreadId)
          ? prev.secondaryThreadId
          : null;
      const primaryThreadId =
        prev.primaryThreadId && (nextPendingPrimary || allIds.has(prev.primaryThreadId))
          ? prev.primaryThreadId
          : threads[0]?.id ?? nextArchived[0]?.id ?? null;
      const secondaryThreadId =
        prev.secondaryThreadId &&
        (nextPendingSecondary || allIds.has(prev.secondaryThreadId)) &&
        prev.secondaryThreadId !== primaryThreadId
          ? prev.secondaryThreadId
          : null;
      this.pendingRoutePrimaryId = nextPendingPrimary;
      this.pendingRouteSecondaryId = nextPendingSecondary;
      this.setState((current) => ({
        ...current,
        projects,
        threads,
        archivedThreads: nextArchived,
        olderSettled: olderSettled ?? null,
        primaryThreadId,
        secondaryThreadId,
      }));
      writeHashRoute(primaryThreadId, secondaryThreadId);
      this.syncThreadSubscriptions();
      return;
    }

    if (event.kind === "project.updated") {
      this.setState((prev) => {
        const exists = prev.projects.some((p) => p.id === event.project.id);
        return {
          ...prev,
          projects: exists
            ? prev.projects.map((p) => (p.id === event.project.id ? event.project : p))
            : [...prev.projects, event.project],
        };
      });
      return;
    }

    if (event.kind === "project.removed") {
      this.setState((prev) => ({
        ...prev,
        projects: prev.projects.filter((p) => p.id !== event.projectId),
      }));
      return;
    }

    if (event.kind === "thread.updated") {
      if (this.pendingTextDeltas.has(event.thread.id)) {
        this.flushTextDeltasForThread(event.thread.id);
      }
      this.setState((prev) => {
        const key = event.location === "archive" ? "archivedThreads" : "threads";
        const otherKey = key === "threads" ? "archivedThreads" : "threads";
        const list = prev[key];
        const idx = list.findIndex((t) => t.id === event.thread.id);
        let updatedList: ReadonlyArray<ThreadShell>;
        if (idx >= 0) {
          if (list[idx] === event.thread) {
            updatedList = list;
          } else {
            const copy = list.slice();
            copy[idx] = event.thread;
            updatedList = copy;
          }
        } else {
          updatedList = [event.thread, ...list];
        }
        const otherList = removeThreadFromList(prev[otherKey], event.thread.id);
        const existingProj = prev.projections[event.thread.id];
        const projections = existingProj
          ? {
              ...prev.projections,
              [event.thread.id]: { ...existingProj, thread: { ...existingProj.thread, ...event.thread } },
            }
          : prev.projections;
        if (updatedList === list && otherList === prev[otherKey] && projections === prev.projections) {
          return prev;
        }
        return {
          ...prev,
          [key]: updatedList,
          [otherKey]: otherList,
          projections,
        };
      });
      return;
    }

    if (event.kind === "thread.patched") {
      if (this.pendingTextDeltas.has(event.threadId)) {
        this.flushTextDeltasForThread(event.threadId);
      }
      this.setState((prev) => {
        const activeRes = patchThreadInList(prev.threads, event.threadId, event.patch);
        const threads = activeRes.list;
        const archivedThreads = activeRes.found
          ? prev.archivedThreads
          : patchThreadInList(prev.archivedThreads, event.threadId, event.patch).list;
        const existingProj = prev.projections[event.threadId];
        const projections = existingProj
          ? {
              ...prev.projections,
              [event.threadId]: { ...existingProj, thread: { ...existingProj.thread, ...event.patch } },
            }
          : prev.projections;
        if (threads === prev.threads && archivedThreads === prev.archivedThreads && projections === prev.projections) {
          return prev;
        }
        return {
          ...prev,
          threads,
          archivedThreads,
          projections,
        };
      });
      return;
    }

    if (event.kind === "thread.removed") {
      this.removeThread(event.threadId, event.location);
    }
  }

  private removeThread(threadId: string, location?: "active" | "archive"): void {
    this.pendingTextDeltas.delete(threadId);
    if (this.pendingTextDeltas.size === 0) this.cancelTextDeltaFlush();
    for (const [reqId, entry] of this.pendingRollbacks) {
      if (entry.threadId === threadId) this.pendingRollbacks.delete(reqId);
    }
    clearThreadDraftState(threadId);
    clearDismissedSuggestions(threadId);
    this.setState((prev) => {
      const threads = location === "archive" ? prev.threads : removeThreadFromList(prev.threads, threadId);
      const archivedThreads = location === "active" ? prev.archivedThreads : removeThreadFromList(prev.archivedThreads, threadId);
      if (threads.some((t) => t.id === threadId) || archivedThreads.some((t) => t.id === threadId)) {
        if (threads === prev.threads && archivedThreads === prev.archivedThreads) return prev;
        return { ...prev, threads, archivedThreads };
      }
      const projections = { ...prev.projections };
      delete projections[threadId];
      const threadFamilies = { ...prev.threadFamilies };
      delete threadFamilies[threadId];
      for (const [id, family] of Object.entries(threadFamilies)) {
        threadFamilies[id] = removeThreadFromList(family, threadId);
      }
      const saved = this.preMaximized;
      const archived = archivedThreads !== prev.archivedThreads;
      const index = (archived ? prev.archivedThreads : prev.threads).findIndex(t => t.id === threadId);
      const remaining = archived ? archivedThreads : threads;
      const nearest = remaining[index]?.id ?? remaining[index - 1]?.id ?? threads[0]?.id ?? archivedThreads[0]?.id ?? null;
      let savedSurvivor: string | null = null;
      if (saved && (saved.primaryThreadId === threadId || saved.secondaryThreadId === threadId)) {
        savedSurvivor = saved.primaryThreadId === threadId ? saved.secondaryThreadId : saved.primaryThreadId;
        this.preMaximized = {
          ...saved,
          primaryThreadId: savedSurvivor ?? nearest,
          secondaryThreadId: null,
          lastThreadPane: "primary",
          activePane: saved.activePane === "secondary" ? "primary" : saved.activePane,
          itemCursorByPane: { primary: cursorForThread(saved, savedSurvivor), secondary: LATEST_ROW },
        };
      }
      const primaryThreadId = prev.primaryThreadId === threadId
        ? prev.secondaryThreadId ?? savedSurvivor ?? nearest
        : prev.primaryThreadId;
      const secondaryThreadId = prev.secondaryThreadId === threadId || prev.secondaryThreadId === primaryThreadId
        ? null : prev.secondaryThreadId;
      writeHashRoute(primaryThreadId, secondaryThreadId);
      return {
        ...prev, threads, archivedThreads, projections, threadFamilies, primaryThreadId, secondaryThreadId,
        ...(this.preMaximized && savedSurvivor && primaryThreadId === savedSurvivor && prev.primaryThreadId === threadId &&
          { itemCursorByPane: this.preMaximized.itemCursorByPane }),
        ...(prev.deleteTargetThreadId === threadId && { activeModal: null, modalTargetThreadId: null }),
      };
    });
    this.syncThreadSubscriptions();
  }

  private resyncThread(threadId: string): void {
    const unsubscribe = this.threadSubs.get(threadId);
    const now = Date.now();
    if (!unsubscribe || this.pendingResync.has(threadId)) return;
    const remaining = 250 - (now - (this.lastResync.get(threadId) ?? -Infinity));
    if (remaining > 0) {
      // A second gap after a fresh snapshot still needs repair once the cooldown ends.
      this.pendingResync.set(threadId, setTimeout(() => {
        this.pendingResync.delete(threadId);
        this.resyncThread(threadId);
      }, remaining));
      return;
    }
    this.lastResync.set(threadId, now);
    this.pendingTextDeltas.delete(threadId);
    if (this.pendingTextDeltas.size === 0) this.cancelTextDeltaFlush();
    unsubscribe();
    this.threadSubs.delete(threadId);
    this.syncThreadSubscriptions();
  }

  private scheduleTextDeltaFlush(): void {
    if (this.deltaFlushHandle !== null) return;
    if (typeof requestAnimationFrame === "function") {
      const id = requestAnimationFrame(() => {
        this.deltaFlushHandle = null;
        this.flushAllTextDeltas();
      });
      this.deltaFlushHandle = { kind: "raf", id };
    } else {
      const id = setTimeout(() => {
        this.deltaFlushHandle = null;
        this.flushAllTextDeltas();
      }, 16);
      this.deltaFlushHandle = { kind: "timeout", id };
    }
  }

  private cancelTextDeltaFlush(): void {
    if (this.deltaFlushHandle === null) return;
    const handle = this.deltaFlushHandle;
    this.deltaFlushHandle = null;
    if (handle.kind === "raf") {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(handle.id as number);
      }
    } else {
      clearTimeout(handle.id as ReturnType<typeof setTimeout>);
    }
  }

  private flushTextDeltasForThread(threadId: string): void {
    const queue = this.pendingTextDeltas.get(threadId);
    if (!queue || queue.length === 0) return;
    this.pendingTextDeltas.delete(threadId);
    if (this.pendingTextDeltas.size === 0) this.cancelTextDeltaFlush();

    const current = this.state.projections[threadId];
    if (!current) {
      this.resyncThread(threadId);
      return;
    }
    let next = current;
    let applied = false;
    let needsResync = false;
    for (const delta of queue) {
      const updated = applyTextDelta(next, delta);
      if (!updated) {
        needsResync = true;
        break;
      }
      next = updated;
      applied = true;
    }
    if (applied) {
      this.setState({ projections: { ...this.state.projections, [threadId]: next } });
    }
    if (needsResync) {
      this.resyncThread(threadId);
    }
  }

  private flushAllTextDeltas(): void {
    if (this.pendingTextDeltas.size === 0) return;
    const threadIds = [...this.pendingTextDeltas.keys()];
    const nextProjections = { ...this.state.projections };
    const toResync: string[] = [];
    let anyApplied = false;

    for (const threadId of threadIds) {
      const queue = this.pendingTextDeltas.get(threadId);
      this.pendingTextDeltas.delete(threadId);
      if (!queue || queue.length === 0) continue;
      const current = nextProjections[threadId];
      if (!current) {
        toResync.push(threadId);
        continue;
      }
      let next = current;
      let applied = false;
      for (const delta of queue) {
        const updated = applyTextDelta(next, delta);
        if (!updated) {
          toResync.push(threadId);
          break;
        }
        next = updated;
        applied = true;
      }
      if (applied) {
        nextProjections[threadId] = next;
        anyApplied = true;
      }
    }

    if (anyApplied) {
      this.setState({ projections: nextProjections });
    }
    for (const threadId of toResync) {
      this.resyncThread(threadId);
    }
  }

  private syncThreadSubscriptions(): void {
    const backend = this.backend;
    if (!backend) return;
    if (this.state.primaryThreadId && !this.state.threadFamilies[this.state.primaryThreadId]) {
      void this.loadThreadFamily(this.state.primaryThreadId);
    }
    const wanted = new Set<string>();
    if (this.state.primaryThreadId) wanted.add(this.state.primaryThreadId);
    if (this.state.secondaryThreadId) wanted.add(this.state.secondaryThreadId);

    for (const [id, unsub] of this.threadSubs.entries()) {
      if (!wanted.has(id)) {
        unsub();
        this.threadSubs.delete(id);
        this.lastResync.delete(id);
        clearTimeout(this.pendingResync.get(id));
        this.pendingResync.delete(id);
        this.pendingTextDeltas.delete(id);
      }
    }
    if (this.pendingTextDeltas.size === 0) this.cancelTextDeltaFlush();

    for (const id of wanted) {
      if (!this.threadSubs.has(id)) {
        const gen = this.connectionGen;
        let active = true;
        const unsub = backend.subscribeThread(id, (ev) => {
          if (!active || gen !== this.connectionGen) return;
          this.handleThreadEvent(id, ev);
        });
        this.threadSubs.set(id, () => {
          active = false;
          unsub();
        });
      }
    }
  }

  private handleThreadEvent(threadId: string, event: ThreadStreamEvent): void {
    if (event.kind === "resync") {
      this.pendingTextDeltas.delete(threadId);
      if (this.pendingTextDeltas.size === 0) this.cancelTextDeltaFlush();
      if (this.pendingResync.has(threadId)) return;
      this.pendingResync.set(threadId, setTimeout(() => {
        this.pendingResync.delete(threadId);
        this.resyncThread(threadId);
      }, 250));
      return;
    }
    if (event.kind === "text-delta") {
      let queue = this.pendingTextDeltas.get(threadId);
      if (!queue) {
        queue = [];
        this.pendingTextDeltas.set(threadId, queue);
      }
      queue.push(event);
      if (event.done) {
        this.flushTextDeltasForThread(threadId);
      } else {
        this.scheduleTextDeltaFlush();
      }
      return;
    }
    if (event.kind === "snapshot") {
      this.pendingTextDeltas.delete(threadId);
      if (this.pendingTextDeltas.size === 0) this.cancelTextDeltaFlush();
    } else if (this.pendingTextDeltas.has(threadId)) {
      this.flushTextDeltasForThread(threadId);
    }
    const checkpointToasts: Array<{ message: string; level: "info" | "success" | "warning" | "error" }> = [];
    this.setState((prev) => {
      const existing = prev.projections[threadId];
      if (event.kind === "snapshot") {
        clearTimeout(this.pendingResync.get(threadId));
        this.pendingResync.delete(threadId);
        // Collect rollback notices outside setState so pushToast isn't overwritten by this updater.
        for (const cp of event.projection.checkpoints ?? []) {
          const notice = this.consumeCheckpointOutcome(cp);
          if (notice) checkpointToasts.push(notice);
        }
        return {
          ...prev,
          projections: { ...prev.projections, [threadId]: event.projection },
        };
      }
      if (!existing) return prev;
      if (event.kind === "provider-context") {
        const providerContexts = upsert(existing.providerContexts, event.context);
        return { ...prev, projections: { ...prev.projections, [threadId]: { ...existing, providerContexts } } };
      }
      if (event.kind === "message.updated" || event.kind === "plan.updated") {
        const patch = event.kind === "message.updated"
          ? { messages: upsert(existing.messages, event.message) }
          : { plans: upsert(existing.plans, event.plan) };
        return { ...prev, projections: { ...prev.projections, [threadId]: { ...existing, ...patch } } };
      }
      if (event.kind === "run.upserted") {
        const nextRuns = upsert(existing.runs, event.run);
        const nextActiveRun = deriveActiveRun(nextRuns);
        let nextItems = existing.items;
        if (event.run.status !== "queued" && event.run.status !== "cancelled") {
          for (const raw of existing.rawTurnItems ?? []) {
            if (
              raw.type === "user_message" &&
              raw.inputIntent === "queued_turn" &&
              raw.runId === event.run.id
            ) {
              nextItems = upsertByOrdinal(nextItems, raw);
            }
          }
        }
        const latestNonQueued = [...nextRuns]
          .filter((r) => r.status !== "queued")
          .sort(compareRuns)
          .at(-1);
        const nextStatus: ThreadShell["status"] = nextActiveRun
          ? (nextActiveRun.status as ThreadShell["status"])
          : latestNonQueued && latestNonQueued.status !== "rolled_back"
            ? (latestNonQueued.status === "completed" ? "idle" : (latestNonQueued.status as ThreadShell["status"]))
            : existing.thread.status;
        const lastErrorPatch = latestNonQueued
          ? latestNonQueued.status === "failed"
            ? { lastError: latestNonQueued.failure?.message || latestNonQueued.error || null }
            : { lastError: null }
          : {};
        const nextThread: ThreadShell = {
          ...existing.thread,
          status: nextStatus,
          activeRunId: nextActiveRun?.id ?? null,
          ...(latestNonQueued ? { latestRunId: latestNonQueued.id } : {}),
          ...lastErrorPatch,
        };
        const shellPatch = {
          status: nextStatus,
          activeRunId: nextActiveRun?.id ?? null,
          ...(latestNonQueued ? { latestRunId: latestNonQueued.id } : {}),
          ...lastErrorPatch,
        };
        const activeRes = patchThreadInList(prev.threads, threadId, shellPatch);
        const threads = activeRes.list;
        const archivedThreads = activeRes.found
          ? prev.archivedThreads
          : patchThreadInList(prev.archivedThreads, threadId, shellPatch).list;
        return {
          ...prev,
          threads,
          archivedThreads,
          projections: {
            ...prev.projections,
            [threadId]: {
              ...existing,
              runs: nextRuns,
              items: nextItems,
              thread: nextThread,
            },
          },
        };
      }
      if (event.kind === "runtime-request.upserted") {
        const nextRequests = upsert(existing.runtimeRequests, event.request);
        const firstPending = nextRequests.find((r) => r.status === "pending");
        const pendingRuntimeRequest = firstPending
          ? { id: firstPending.id, kind: firstPending.kind, createdAt: firstPending.createdAt }
          : null;
        const activeRes = patchThreadInList(prev.threads, threadId, { pendingRuntimeRequest });
        const threads = activeRes.list;
        const archivedThreads = activeRes.found
          ? prev.archivedThreads
          : patchThreadInList(prev.archivedThreads, threadId, { pendingRuntimeRequest }).list;
        return {
          ...prev,
          threads,
          archivedThreads,
          projections: {
            ...prev.projections,
            [threadId]: {
              ...existing,
              runtimeRequests: nextRequests,
              thread: {
                ...existing.thread,
                pendingRuntimeRequest,
              },
            },
          },
        };
      }
      if (event.kind === "checkpoint.upserted") {
        const notice = this.consumeCheckpointOutcome(event.checkpoint);
        if (notice) checkpointToasts.push(notice);
        const nextCheckpoints = upsert(existing.checkpoints, event.checkpoint);
        return {
          ...prev,
          projections: {
            ...prev.projections,
            [threadId]: { ...existing, checkpoints: nextCheckpoints },
          },
        };
      }
      if (event.kind === "item.upserted") {
        const nextRaw = upsertByOrdinal(existing.rawTurnItems ?? existing.items, event.item);
        const nextItems = isQueuedUserItemHidden(event.item, existing.runs)
          ? existing.items.filter((i) => i.id !== event.item.id)
          : upsertByOrdinal(existing.items, event.item);
        return {
          ...prev,
          projections: {
            ...prev.projections,
            [threadId]: { ...existing, items: nextItems, rawTurnItems: nextRaw },
          },
        };
      }
      if (event.kind === "thread.updated") {
        const activeRes = patchThreadInList(prev.threads, threadId, event.patch);
        const threads = activeRes.list;
        const archivedThreads = activeRes.found
          ? prev.archivedThreads
          : patchThreadInList(prev.archivedThreads, threadId, event.patch).list;
        return {
          ...prev,
          threads,
          archivedThreads,
          projections: {
            ...prev.projections,
            [threadId]: { ...existing, thread: { ...existing.thread, ...event.patch } },
          },
        };
      }
      return prev;
    });
    for (const toast of checkpointToasts) {
      this.pushToast(toast.message, toast.level);
    }
  }

  private consumeCheckpointOutcome(
    checkpoint: CheckpointRecord,
  ): { message: string; level: "info" | "success" | "warning" | "error" } | null {
    const reqId = checkpoint.rollbackRequestId;
    if (!reqId || !this.pendingRollbacks.has(reqId)) return null;
    if (checkpoint.rollbackFailure) {
      this.pendingRollbacks.delete(reqId);
      const msg =
        typeof checkpoint.rollbackFailure === "string"
          ? checkpoint.rollbackFailure
          : checkpoint.rollbackFailure.message || "Checkpoint rollback failed";
      return { message: `Rollback failed: ${msg}`, level: "error" };
    } else if (checkpoint.status === "rolled_back" || checkpoint.rollbackUnrestored !== undefined) {
      this.pendingRollbacks.delete(reqId);
      const unrestored = checkpoint.rollbackUnrestored?.length ?? 0;
      if (unrestored > 0) {
        return { message: `Rolled back checkpoint (${unrestored} repo(s) left unrestored)`, level: "warning" };
      } else {
        return { message: "Rolled back checkpoint", level: "success" };
      }
    }
    return null;
  }

  // ---- Navigation & UI state mutations ----

  setVimMode(vimMode: VimMode): void {
    this.setState({ vimMode });
  }

  setActivePane(activePane: PaneId): void {
    this.setState({ activePane });
  }

  private get layout(): WorkspaceLayout {
    const { sidebarOpen, secondaryThreadId, inspectorOpen } = this.state;
    return { sidebarOpen, hasSecondary: !!secondaryThreadId, inspectorOpen };
  }

  private focusPatch(pane: PaneId, region = defaultRegion(pane, this.state.inspectorTab)) {
    return {
      activePane: pane,
      activeRegion: region,
      focusRequest: { pane, region, nonce: ++this.injectionNonce },
      edgeHint: null,
    };
  }

  focusDirection(direction: Direction): { moved: boolean; pane: PaneId; edgeHint: string | null } {
    const { activePane, activeRegion } = this.state;
    let edgeHint: string | null;
    if (direction === "left" || direction === "right") {
      const result = resolveHorizontalFocus(this.layout, activePane, direction);
      if (result.moved) {
        this.setState(this.focusPatch(result.nextPane));
        return { moved: true, pane: result.nextPane, edgeHint: null };
      }
      edgeHint = result.edgeHint;
    } else {
      const region = resolveVerticalFocus(activeRegion, direction);
      if (region !== activeRegion) {
        this.setState(this.focusPatch(activePane, region));
        return { moved: true, pane: activePane, edgeHint: null };
      }
      edgeHint = resolveVerticalEdgeHint(activeRegion, direction);
    }
    this.setState({ edgeHint: edgeHint ? { side: direction, text: edgeHint, nonce: ++this.injectionNonce } : null });
    return { moved: false, pane: activePane, edgeHint };
  }

  cyclePane(direction: 1 | -1): PaneId {
    const pane = resolveCycleFocus(this.layout, this.state.activePane, direction);
    if (pane !== this.state.activePane) this.setState(this.focusPatch(pane));
    return pane;
  }

  focusPane(pane: PaneId, region?: PaneRegion): boolean {
    if (pane === "secondary" && !this.state.secondaryThreadId) {
      this.pushToast("No split · Ctrl+w v");
      return false;
    }
    const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
    this.setState({
      ...this.focusPatch(pane, region),
      ...(pane === "sidebar" && { sidebarOpen: true, zenMode: false, ...(narrow && { inspectorOpen: false }) }),
      ...(pane === "inspector" && { inspectorOpen: true, zenMode: false, ...(narrow && { sidebarOpen: false }) }),
    });
    return true;
  }

  focusPreviousPane(): boolean {
    const { previousPane } = this.state;
    return previousPane !== null && this.focusPane(previousPane);
  }

  setActiveRegion(activeRegion: PaneRegion): void {
    if (activeRegion !== this.state.activeRegion) this.setState({ activeRegion, focusRequest: null });
  }

  requestFocus(pane: PaneId, region?: PaneRegion): void {
    this.focusPane(pane, region);
  }

  setSplitRatio(ratio: number): void {
    if (!Number.isNaN(ratio)) this.setState({ splitRatio: Math.min(0.75, Math.max(0.25, ratio)) });
  }

  equalizeSplits(): void {
    this.setSplitRatio(0.5);
  }

  private setThreadLayout(patch: Partial<WorkspaceState>): void {
    this.setState(patch);
    writeHashRoute(this.state.primaryThreadId, this.state.secondaryThreadId);
    this.syncThreadSubscriptions();
  }

  swapSplits(): void {
    const { primaryThreadId, secondaryThreadId, lastThreadPane, activePane, activeRegion } = this.state;
    if (!primaryThreadId || !secondaryThreadId) {
      this.pushToast("No split · Ctrl+w v");
      return;
    }
    const other = lastThreadPane === "primary" ? "secondary" : "primary";
    this.setThreadLayout({
      primaryThreadId: secondaryThreadId,
      secondaryThreadId: primaryThreadId,
      lastThreadPane: other,
      ...(activePane === lastThreadPane && this.focusPatch(other, activeRegion)),
    });
  }

  toggleMaximized(): void {
    if (this.preMaximized) {
      const restore = this.preMaximized;
      this.preMaximized = null;
      this.setThreadLayout({
        ...restore, maximized: false,
        ...this.focusPatch(restore.activePane, restore.activeRegion),
      });
      return;
    }
    const { sidebarOpen, inspectorOpen, secondaryThreadId, primaryThreadId, splitRatio,
      activePane, lastThreadPane, itemCursorByPane, activeRegion, inspectorTab } = this.state;
    this.preMaximized = { sidebarOpen, inspectorOpen, secondaryThreadId, primaryThreadId, splitRatio,
      activePane, lastThreadPane, itemCursorByPane, activeRegion, inspectorTab };
    this.setThreadLayout({
      maximized: true, sidebarOpen: false, inspectorOpen: false,
      primaryThreadId: this.getFocusedThreadId(), secondaryThreadId: null,
      ...this.focusPatch("primary", activePane === lastThreadPane ? activeRegion : "transcript"),
    });
  }

  openThread(threadId: string, options?: { split?: boolean; focus?: boolean }): void {
    const { primaryThreadId, secondaryThreadId, lastThreadPane } = this.state;
    const existing = threadId === primaryThreadId ? "primary" : threadId === secondaryThreadId ? "secondary" : null;
    const opposite = lastThreadPane === "primary" ? "secondary" : "primary";
    const pane = existing ?? (options?.split && primaryThreadId ? opposite : lastThreadPane);
    this.setThreadLayout({
      ...(pane === "primary" ? { primaryThreadId: threadId } : { secondaryThreadId: threadId }),
      ...(options?.focus !== false && this.focusPatch(pane)),
    });
    void this.loadThreadFamily(threadId);
    void this.backend?.updateThread(threadId, { type: "visit" }).catch(() => {});
  }

  splitVertical(): void {
    const { threads, primaryThreadId, secondaryThreadId } = this.state;
    if (secondaryThreadId) {
      this.focusPane("secondary");
      return;
    }
    const candidate = threads.find((t) => t.id !== primaryThreadId);
    if (!candidate || !primaryThreadId) {
      this.pushToast("No second thread available to split", "warning");
      return;
    }
    const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
    this.setThreadLayout({
      secondaryThreadId: candidate.id,
      ...(narrow && { sidebarOpen: false }),
      ...this.focusPatch("secondary"),
    });
  }

  closeSplit(): void {
    this.closePane(this.state.activePane);
  }

  closePane(pane: PaneId): void {
    const { secondaryThreadId, lastThreadPane } = this.state;
    if (pane === "sidebar" || pane === "inspector") {
      this.setState({
        ...(pane === "sidebar" ? { sidebarOpen: false } : { inspectorOpen: false }),
        ...this.focusPatch(lastThreadPane),
      });
      return;
    }
    if (!secondaryThreadId) {
      if (pane === "primary") this.pushToast("Only one thread pane");
      return;
    }
    this.setThreadLayout({
      ...(pane === "primary" && { primaryThreadId: secondaryThreadId }),
      secondaryThreadId: null,
      ...this.focusPatch("primary"),
    });
  }

  toggleZenMode(): void {
    this.setState((prev) => {
      if (!prev.zenMode) {
        this.preZenState = {
          sidebarOpen: prev.sidebarOpen,
          inspectorOpen: prev.inspectorOpen,
          activePane: prev.activePane,
        };
        return {
          ...prev,
          zenMode: true,
          sidebarOpen: false,
          inspectorOpen: false,
          activePane: prev.lastThreadPane,
        };
      }
      const restore = this.preZenState;
      this.preZenState = null;
      return {
        ...prev,
        zenMode: false,
        sidebarOpen: restore?.sidebarOpen ?? true,
        inspectorOpen: restore?.inspectorOpen ?? prev.inspectorOpen,
        activePane: restore?.activePane ?? prev.lastThreadPane,
      };
    });
  }

  toggleSidebar(): void {
    this.setState((prev) => {
      const nextOpen = !prev.sidebarOpen;
      const narrow = typeof window !== "undefined" && window.innerWidth < 960;
      return {
        ...prev,
        sidebarOpen: nextOpen,
        inspectorOpen: nextOpen && narrow ? false : prev.inspectorOpen,
        zenMode: false,
        activePane: !nextOpen && prev.activePane === "sidebar" ? prev.lastThreadPane : prev.activePane,
      };
    });
  }

  async refreshSettings() {
    const backend = this.backend;
    if (!backend) return;
    const serverConfig = await backend.getServerConfig(true);
    if (this.backend === backend) {
      this.serverConfigRev += 1;
      this.setState({ serverConfig });
    }
  }

  ensureProviderWorkspaceSnapshot(
    instanceId: string,
    cwd: string,
    options?: { readonly force?: boolean },
  ): void {
    const backend = this.backend;
    if (!backend?.refreshProviderWorkspace || !instanceId || !cwd) return;
    const normalizedCwd = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    const key = `${instanceId}\0${normalizedCwd}`;
    if (this.workspaceSnapshotInFlight.has(key)) return;

    const now = Date.now();
    const force = options?.force === true;
    const provider = this.state.serverConfig?.providers.find((p) => p.instanceId === instanceId);
    const existing = provider?.workspaceSnapshots?.find((snap) => {
      const sc = snap.cwd.replace(/\\/g, "/").replace(/\/+$/, "");
      return sc === normalizedCwd;
    });
    const TTL_MS = 5 * 60_000;
    const checkedMs = existing?.checkedAt ? Date.parse(existing.checkedAt) : Number.NaN;
    const isComplete = Boolean(existing && !existing.slashCommandsPending);
    const isCurrent = isComplete && Number.isFinite(checkedMs) && now - checkedMs < TTL_MS;
    if (!force && isCurrent) return;

    const meta = this.workspaceSnapshotMeta.get(key) ?? {
      lastRequestedAt: 0,
      failedAttempts: 0,
      retryNotBefore: 0,
    };
    if (!force) {
      if (meta.failedAttempts >= 3 && now - meta.lastRequestedAt < TTL_MS) return;
      if (now < meta.retryNotBefore) return;
    }

    const pendingTimer = this.workspaceSnapshotTimers.get(key);
    if (pendingTimer !== undefined) {
      clearTimeout(pendingTimer);
      this.workspaceSnapshotTimers.delete(key);
    }

    const gen = this.connectionGen;
    this.workspaceSnapshotInFlight.add(key);
    this.workspaceSnapshotMeta.set(key, {
      ...meta,
      lastRequestedAt: now,
      ...(force ? { failedAttempts: 0, retryNotBefore: 0 } : {}),
    });

    void backend
      .refreshProviderWorkspace(instanceId, cwd, { fresh: force })
      .then((providers) => {
        if (gen !== this.connectionGen || this.backend !== backend) return;
        if (!providers) {
          this.workspaceSnapshotMeta.set(key, {
            lastRequestedAt: now,
            failedAttempts: meta.failedAttempts + 1,
            retryNotBefore: Date.now() + 10_000,
          });
          return;
        }
        const currentConfig = this.state.serverConfig;
        if (currentConfig) {
          this.serverConfigRev += 1;
          this.setState({ serverConfig: { ...currentConfig, providers } });
        }
        const updatedProvider = providers.find((p) => p.instanceId === instanceId);
        const updatedSnap = updatedProvider?.workspaceSnapshots?.find((snap) => {
          const sc = snap.cwd.replace(/\\/g, "/").replace(/\/+$/, "");
          return sc === normalizedCwd;
        });
        if (updatedSnap?.slashCommandsPending) {
          const timer = setTimeout(() => {
            this.workspaceSnapshotTimers.delete(key);
            if (gen === this.connectionGen) {
              this.ensureProviderWorkspaceSnapshot(instanceId, cwd);
            }
          }, 1_500);
          this.workspaceSnapshotTimers.set(key, timer);
          this.workspaceSnapshotMeta.set(key, {
            lastRequestedAt: now,
            failedAttempts: 0,
            retryNotBefore: Date.now() + 1_000,
          });
        } else {
          this.workspaceSnapshotMeta.set(key, {
            lastRequestedAt: now,
            failedAttempts: 0,
            retryNotBefore: 0,
          });
        }
      })
      .catch(() => {
        if (gen !== this.connectionGen) return;
        this.workspaceSnapshotMeta.set(key, {
          lastRequestedAt: now,
          failedAttempts: meta.failedAttempts + 1,
          retryNotBefore: Date.now() + 10_000,
        });
      })
      .finally(() => {
        this.workspaceSnapshotInFlight.delete(key);
      });
  }

  async setThreadGroupsEnabled(enabled: boolean): Promise<void> {
    const backend = this.backend;
    if (!backend?.updateServerSettings) {
      this.pushToast("Server settings cannot be updated on this connection", "warning");
      return;
    }
    try {
      await backend.updateServerSettings({ threadGroupsEnabled: enabled });
      if (this.backend !== backend) return;
      const serverConfig = await backend.getServerConfig(true);
      if (this.backend === backend) {
        this.serverConfigRev += 1;
        this.setState({ serverConfig });
      }
      this.pushToast(enabled ? "Thread groups enabled" : "Thread groups disabled", "success");
    } catch (err) {
      if (this.backend !== backend) return;
      this.pushToast(
        `Could not update Thread groups: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  setSidebarGrouping(enabled: boolean): void {
    const sidebarViewMode = enabled ? "tree" : "activity";
    if (this.state.sidebarViewMode !== sidebarViewMode) this.setState({sidebarViewMode, sidebarCursor:0});
  }

  toggleSidebarViewMode(): void {
    const enabled = this.state.sidebarViewMode !== "tree";
    this.setSidebarGrouping(enabled);
    void updatePreferences({boringSidebarEnabled:enabled}).catch(()=>
      this.pushToast("Could not save sidebar grouping","warning"));
  }

  setSidebarFilter(sidebarFilter: SidebarFilter): void {
    this.setState({ sidebarFilter, sidebarCursor: 0 });
  }

  cycleSidebarFilter(direction: 1 | -1 = 1): void {
    const order = SIDEBAR_FILTERS;
    const next = order[(((order.indexOf(this.state.sidebarFilter) + direction) % order.length) + order.length) % order.length]!;
    this.setState({ sidebarFilter: next, sidebarCursor: 0 });
  }

  setSidebarSearch(sidebarSearch: string): void {
    this.setState({ sidebarSearch, sidebarCursor: 0 });
  }

  setSidebarCursor(cursor: number): void {
    this.setState({ sidebarCursor: Math.max(0, cursor) });
  }

  setSidebarExpanded(expand: boolean): void {
    const { sidebarViewMode, projects, threads } = this.state;
    if (sidebarViewMode === "tree") {
      this.setState({ collapsedProjects: expand ? {} : Object.fromEntries(projects.map(p => [p.id, true])) });
    } else {
      const collapsedGroups: Record<string, boolean> = {};
      if (!expand) {
        for (const t of threads) {
          if (!t.group) continue;
          for (const section of ["pinned", "active", "working", "snoozed", "settled"]) {
            collapsedGroups[section + ":" + t.group.id] = true;
          }
        }
      }
      this.setState({ collapsedGroups, workingShelfOpen: expand, settledShelfOpen: expand });
    }
  }

  toggleProjectCollapsed(projectId: string, force?: boolean): void {
    this.setState((prev) => ({
      ...prev,
      collapsedProjects: {
        ...prev.collapsedProjects,
        [projectId]: force !== undefined ? force : !prev.collapsedProjects[projectId],
      },
    }));
  }

  toggleGroupCollapsed(groupKey: string, force?: boolean): void {
    this.setState((prev) => ({
      ...prev,
      collapsedGroups: {
        ...prev.collapsedGroups,
        [groupKey]: force !== undefined ? force : !prev.collapsedGroups[groupKey],
      },
    }));
  }

  toggleSidebarShelf(shelf: "working" | "settled", force?: boolean): void {
    this.setState((prev) =>
      shelf === "working"
        ? { ...prev, workingShelfOpen: force !== undefined ? force : !prev.workingShelfOpen }
        : { ...prev, settledShelfOpen: force !== undefined ? force : !prev.settledShelfOpen },
    );
  }

  setItemCursor(pane: "primary" | "secondary", index: number): void {
    this.setState((prev) => ({
      ...prev,
      itemCursorByPane: { ...prev.itemCursorByPane, [pane]: Math.max(0, index) },
    }));
  }

  toggleItemExpanded(itemId: string, force?: boolean): void {
    this.setState((prev) => ({
      ...prev,
      expandedItems: {
        ...prev.expandedItems,
        [itemId]: force !== undefined ? force : !prev.expandedItems[itemId],
      },
    }));
  }

  setAllItemsExpanded(threadId: string, expanded: boolean): void {
    const items = this.state.projections[threadId]?.items ?? [];
    const ids = collectFoldableIds(items);
    this.setState((prev) => {
      const next = { ...prev.expandedItems };
      for (const id of ids) next[id] = expanded;
      return { ...prev, expandedItems: next };
    });
  }

  toggleInspector(tab?: InspectorTab): void {
    this.setState((prev) => {
      const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
      if (tab) {
        const closing = prev.inspectorOpen && prev.inspectorTab === tab;
        return {
          ...prev,
          inspectorOpen: !closing,
          inspectorTab: tab,
          sidebarOpen: !closing && narrow ? false : prev.sidebarOpen,
          zenMode: false,
          activePane: !closing ? "inspector" : prev.activePane === "inspector" ? prev.lastThreadPane : prev.activePane,
          focusTerminalNonce: !closing && tab === "terminal" ? prev.focusTerminalNonce + 1 : prev.focusTerminalNonce,
        };
      }
      const nextOpen = !prev.inspectorOpen;
      return {
        ...prev,
        inspectorOpen: nextOpen,
        sidebarOpen: nextOpen && narrow ? false : prev.sidebarOpen,
        activePane: nextOpen ? "inspector" : prev.activePane === "inspector" ? prev.lastThreadPane : prev.activePane,
      };
    });
  }

  setInspectorTab(inspectorTab: InspectorTab): void {
    const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
    this.setState((prev) => ({
      ...prev,
      inspectorTab,
      inspectorOpen: true,
      zenMode: false,
      inspectorCursor: 0,
      sidebarOpen: narrow ? false : prev.sidebarOpen,
      focusTerminalNonce: inspectorTab === "terminal" ? prev.focusTerminalNonce + 1 : prev.focusTerminalNonce,
    }));
  }

  requestFocusTerminal(): void {
    const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
    this.setState((prev) => ({
      ...prev,
      inspectorOpen: true,
      inspectorTab: "terminal",
      activePane: "inspector",
      sidebarOpen: narrow ? false : prev.sidebarOpen,
      focusTerminalNonce: prev.focusTerminalNonce + 1,
    }));
  }

  nextInspectorTab(direction: 1 | -1 = 1): void {
    const tabs: InspectorTab[] = ["diff", "files", "browser", "terminal"];
    const next = tabs[(((tabs.indexOf(this.state.inspectorTab) + direction) % tabs.length) + tabs.length) % tabs.length]!;
    this.setState({ inspectorTab: next, inspectorCursor: 0 });
  }

  setInspectorCursor(inspectorCursor: number): void {
    this.setState({ inspectorCursor: Math.max(0, inspectorCursor) });
  }

  openFileInInspector(relativePath: string): void {
    const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
    this.setState((prev) => ({
      ...prev,
      inspectorOpen: true,
      inspectorTab: "files",
      inspectorFilesMode: "tree",
      inspectorFileToOpen: relativePath,
      fileToOpenNonce: prev.fileToOpenNonce + 1,
      sidebarOpen: narrow ? false : prev.sidebarOpen,
      activePane: "inspector",
    }));
  }

  openGrepInInspector(query?: string): void {
    const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
    this.setState((prev) => ({
      ...prev,
      inspectorOpen: true,
      inspectorTab: "files",
      inspectorFilesMode: "grep",
      ...(query !== undefined ? { inspectorGrepQuery: query } : {}),
      sidebarOpen: narrow ? false : prev.sidebarOpen,
      activePane: "inspector",
    }));
  }

  setInspectorFilesMode(mode: "tree" | "grep"): void {
    this.setState({ inspectorFilesMode: mode });
  }

  setInspectorGrepQuery(query: string): void {
    this.setState({ inspectorGrepQuery: query });
  }

  openBrowserUrl(url?: string): void {
    const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
    this.setState((prev) => ({
      ...prev,
      inspectorOpen: true,
      inspectorTab: "browser",
      ...(url ? { browserPendingUrl: url } : {}),
      sidebarOpen: narrow ? false : prev.sidebarOpen,
      activePane: "inspector",
    }));
  }

  consumeBrowserPendingUrl(): void {
    this.setState({ browserPendingUrl: null });
  }

  setLiveUsage(liveUsage: ServerConfigSnapshot["usageProviders"]) {
    this.setState({ liveUsage });
  }

  setActiveModal(activeModal: ActiveModal, targetThreadId?: string | null): void {
    this.setState((prev) => ({
      ...prev,
      activeModal,
      modalTargetThreadId: activeModal === null ? null : (targetThreadId !== undefined ? targetThreadId : prev.modalTargetThreadId),
      ...(activeModal !== "thread-group" ? { groupModalRequest: null } : {}),
      ...(activeModal !== "new-thread" && activeModal !== "new-worktree" ? { newThreadGroup: null } : {}),
    }));
  }

  openThreadGroupModal(request: ThreadGroupModalRequest): void {
    this.setState({ activeModal: "thread-group", groupModalRequest: request });
  }

  openNewThreadInGroup(group: ThreadGroup): void {
    this.setState({ activeModal: "new-thread", newThreadGroup: group });
  }

  setTheme(theme: ThemeId): void {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {}
    this.setState({ theme });
    this.pushToast(`Theme: ${theme}`, "info");
  }

  // ---- Active thread helpers & backend mutations ----

  getFocusedThreadId(): string | null {
    if (this.state.lastThreadPane === "secondary" && this.state.secondaryThreadId) {
      return this.state.secondaryThreadId;
    }
    return this.state.primaryThreadId;
  }

  toggleContextRail(force?: boolean): void {
    this.setState((prev) => ({
      ...prev,
      contextRailOpen: force !== undefined ? force : !prev.contextRailOpen,
    }));
  }

  loadThreadFamily(threadId: string | null): Promise<void> {
    const backend = this.backend;
    if (!backend?.getThreadFamily || !threadId) return Promise.resolve();
    const existing = this.inFlightFamilies.get(threadId);
    if (existing) return existing;
    const task = backend
      .getThreadFamily(threadId)
      .then((family) => {
        if (this.backend !== backend) return;
        this.setState((prev) => ({
          ...prev,
          threadFamilies: { ...prev.threadFamilies, [threadId]: family },
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (this.inFlightFamilies.get(threadId) === task) {
          this.inFlightFamilies.delete(threadId);
        }
      });
    this.inFlightFamilies.set(threadId, task);
    return task;
  }

  getThreadById(threadId: string | null): ThreadShell | null {
    if (!threadId) return null;
    const direct =
      this.state.threads.find((t) => t.id === threadId) ??
      this.state.archivedThreads.find((t) => t.id === threadId);
    if (direct) return direct;
    for (const family of Object.values(this.state.threadFamilies)) {
      const found = family.find((t) => t.id === threadId);
      if (found) return found;
    }
    return this.state.projections[threadId]?.thread ?? null;
  }

  getThreadCwd(threadId: string | null): string {
    const thread = this.getThreadById(threadId);
    if (!thread) return this.state.projects[0]?.workspaceRoot ?? ".";
    if (thread.worktreePath) return thread.worktreePath;
    const project = this.state.projects.find((p) => p.id === thread.projectId);
    return project?.workspaceRoot ?? ".";
  }

  async hydrateTurnItem(threadId: string, itemId: string): Promise<TurnItem | null> {
    const backend = this.backend;
    if (!backend) return null;
    const full = await backend.getTurnItem(threadId, itemId).catch(() => null);
    if (this.backend !== backend) return null;
    if (full) {
      this.handleThreadEvent(threadId, { kind: "item.upserted", item: full });
    }
    return full;
  }

  getJumpList(): JumpListState {
    return this.jumpList;
  }

  recordJump(entry: JumpEntry): void {
    this.jumpList = pushJump(this.jumpList, entry);
  }

  jumpBack(): JumpEntry | null {
    return this.stepJumpList(-1);
  }

  jumpForward(): JumpEntry | null {
    return this.stepJumpList(1);
  }

  private stepJumpList(direction: -1 | 1): JumpEntry | null {
    const validIds = new Set<string>();
    for (const thread of this.state.threads) validIds.add(thread.id);
    for (const thread of this.state.archivedThreads) validIds.add(thread.id);
    this.jumpList = pruneMissingThreads(this.jumpList, validIds);
    const { state: nextList, entry } = stepJump(this.jumpList, direction);
    this.jumpList = nextList;
    return entry;
  }

  async sendMessage(
    threadId: string,
    text: string,
    options?: {
      readonly steer?: boolean;
      readonly attachments?: ReadonlyArray<ChatAttachmentInput>;
      readonly sourcePlanRef?: { readonly threadId: string; readonly planId: string };
      readonly context?: ReviewCommentContextPayload;
      readonly freshContext?: boolean;
    },
  ): Promise<boolean> {
    const backend = this.backend;
    if (!backend || (!text.trim() && !(options?.attachments?.length) && !(options?.context?.records?.length))) return false;
    const thread = this.getThreadById(threadId);
    const projection = this.state.projections[threadId] ?? null;
    const execution = deriveThreadExecution(thread, projection);
    try {
      const sendOptions = {
        modelSelection: (projection?.thread ?? thread)?.modelSelection,
        activeRunId: execution.activeRun?.id ?? null,
        steer: options?.freshContext ? false : options?.steer,
        attachments: options?.attachments,
        sourcePlanRef: options?.sourcePlanRef,
        ...(options?.context !== undefined ? { context: options.context } : {}),
        ...(options?.freshContext ? { freshContext: true } : {}),
      };
      await backend.sendMessage(threadId, text.trim(), sendOptions);
      if (this.backend !== backend) return false;
      return true;
    } catch (err) {
      if (this.backend !== backend) return false;
      this.pushToast(`Failed to send: ${err instanceof Error ? err.message : String(err)}`, "error");
      return false;
    }
  }

  async stopThread(threadId: string): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    const thread = this.getThreadById(threadId);
    const projection = this.state.projections[threadId] ?? null;
    const execution = deriveThreadExecution(thread, projection);
    try {
      await backend.stopThread(threadId, execution.interruptibleRun?.id ?? null);
      if (this.backend !== backend) return;
      this.pushToast("Stop requested", "info");
    } catch (err) {
      if (this.backend !== backend) return;
      this.pushToast(`Stop failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  private patchThreadLocal(threadId: string, patch: Partial<ThreadShell>): void {
    this.setState((prev) => {
      const activeRes = patchThreadInList(prev.threads, threadId, patch);
      const threads = activeRes.list;
      const archivedThreads = activeRes.found
        ? prev.archivedThreads
        : patchThreadInList(prev.archivedThreads, threadId, patch).list;
      const existingProj = prev.projections[threadId];
      const projections = existingProj
        ? {
            ...prev.projections,
            [threadId]: { ...existingProj, thread: { ...existingProj.thread, ...patch } },
          }
        : prev.projections;
      if (threads === prev.threads && archivedThreads === prev.archivedThreads && projections === prev.projections) {
        return prev;
      }
      return {
        ...prev,
        threads,
        archivedThreads,
        projections,
      };
    });
  }

  async snoozeThread(threadId: string, snoozedUntil: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.snoozeThread) return;
    const prev = this.getThreadById(threadId);
    const prevPatch = prev ? { snoozedUntil: prev.snoozedUntil ?? null, snoozedAt: prev.snoozedAt ?? null } : null;
    this.patchThreadLocal(threadId, { snoozedUntil, snoozedAt: new Date().toISOString() });
    try {
      await backend.snoozeThread(threadId, snoozedUntil);
      if (this.backend !== backend) return;
      this.pushToast("Thread snoozed", "success");
    } catch (err) {
      if (this.backend !== backend) return;
      if (prevPatch) this.patchThreadLocal(threadId, prevPatch);
      this.pushToast(`Snooze failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async unsnoozeThread(threadId: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.unsnoozeThread) return;
    const prev = this.getThreadById(threadId);
    const prevPatch = prev ? { snoozedUntil: prev.snoozedUntil ?? null, snoozedAt: prev.snoozedAt ?? null } : null;
    this.patchThreadLocal(threadId, { snoozedUntil: null, snoozedAt: null });
    try {
      await backend.unsnoozeThread(threadId);
      if (this.backend !== backend) return;
      this.pushToast("Thread woken up", "success");
    } catch (err) {
      if (this.backend !== backend) return;
      if (prevPatch) this.patchThreadLocal(threadId, prevPatch);
      this.pushToast(`Unsnooze failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async setAutoSettle(threadId: string, enabled: boolean): Promise<void> {
    const backend = this.backend;
    if (!backend?.setAutoSettle) return;
    const prev = this.getThreadById(threadId);
    const prevVal = prev?.autoSettleDisabledAt ?? null;
    this.patchThreadLocal(threadId, { autoSettleDisabledAt: enabled ? null : new Date().toISOString() });
    try {
      await backend.setAutoSettle(threadId, enabled);
      if (this.backend !== backend) return;
      this.pushToast(enabled ? "Auto-settle enabled" : "Auto-settle paused", "success");
    } catch (err) {
      if (this.backend !== backend) return;
      this.patchThreadLocal(threadId, { autoSettleDisabledAt: prevVal });
      this.pushToast(`Auto-settle update failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async setThreadTag(threadId: string, tag: string, tagged: boolean): Promise<void> {
    const backend = this.backend;
    const clean = tag.trim();
    if (!backend?.setThreadTag || !clean) return;
    const prev = this.getThreadById(threadId);
    const prevTags = prev?.tags ?? [];
    const nextSet = new Set(prevTags);
    if (tagged) nextSet.add(clean);
    else nextSet.delete(clean);
    this.patchThreadLocal(threadId, { tags: [...nextSet] });
    try {
      await backend.setThreadTag(threadId, clean, tagged);
    } catch (err) {
      if (this.backend !== backend) return;
      this.patchThreadLocal(threadId, { tags: prevTags });
      this.pushToast(`Tag update failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async reorderQueuedRun(threadId: string, runId: string, beforeRunId: string | null): Promise<void> {
    const backend = this.backend;
    if (!backend?.reorderQueuedRun) return;
    try {
      await backend.reorderQueuedRun(threadId, runId, beforeRunId);
    } catch (err) {
      this.pushToast(`Reorder queue failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async stopSubagent(threadId: string, runId: string, subagentId: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.stopSubagent) return;
    try {
      await backend.stopSubagent(threadId, runId, subagentId);
      this.pushToast("Subagent stop requested", "info");
    } catch (err) {
      this.pushToast(`Stop subagent failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async forceStopThread(threadId: string, runId?: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.forceStopThread) return;
    try {
      const result = await backend.forceStopThread(threadId, runId);
      if (result.outcome === "killed") {
        this.pushToast("Force stopped thread process", "success");
      } else if (result.outcome === "shared") {
        const count = result.sharedWithThreadIds.length;
        this.pushToast(`Session shared with ${count} other thread${count === 1 ? "" : "s"}`, "warning");
      } else if (result.outcome === "releasing") {
        this.pushToast("Releasing unresponsive thread session…", "info");
      } else {
        this.pushToast("Released thread session", "success");
      }
    } catch (err) {
      this.pushToast(`Force stop failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async loadOlderSettledThreads(projectId?: string): Promise<void> {
    const backend = this.backend;
    const info = this.state.olderSettled;
    if (!backend?.getOlderSettledThreads || !info || this.state.loadingOlderSettled) return;
    const loadedSettled = this.state.threads
      .filter((t) => Boolean(t.settledAt) && (!projectId || t.projectId === projectId))
      .sort((a, b) => (a.settledAt ?? "").localeCompare(b.settledAt ?? "") || a.id.localeCompare(b.id));
    const oldest = loadedSettled[0];
    const before =
      oldest?.settledAt && oldest.settledAt <= info.before
        ? { settledAt: oldest.settledAt, threadId: oldest.id }
        : { settledAt: info.before };
    this.setState({ loadingOlderSettled: true });
    try {
      const result = await backend.getOlderSettledThreads({
        before,
        ...(projectId ? { projectIds: [projectId] } : {}),
        limit: 25,
      });
      if (this.backend !== backend) return;
      this.setState((prev) => {
        const seen = new Set([...prev.threads.map((t) => t.id), ...prev.archivedThreads.map((t) => t.id)]);
        const added = result.threads.filter((t) => !seen.has(t.id));
        const threads = added.length > 0 ? [...prev.threads, ...added] : prev.threads;
        const currentInfo = prev.olderSettled;
        let nextOlderSettled: OlderSettledThreadsInfo | null = null;
        if (currentInfo) {
          const nextCounts = projectId
            ? currentInfo.counts
                .map((c) => {
                  if (c.projectId !== projectId) return c;
                  const updated = result.counts.find((r) => r.projectId === projectId);
                  return updated ?? { projectId, count: 0 };
                })
                .filter((c) => c.count > 0)
            : result.counts.filter((c) => c.count > 0);
          if (nextCounts.length > 0) {
            const oldestAdded = !projectId
              ? added
                  .map((t) => t.settledAt)
                  .filter((v): v is string => typeof v === "string")
                  .sort()[0]
              : undefined;
            nextOlderSettled = {
              ...currentInfo,
              before: oldestAdded && oldestAdded < currentInfo.before ? oldestAdded : currentInfo.before,
              counts: nextCounts,
            };
          }
        }
        return {
          ...prev,
          threads,
          olderSettled: nextOlderSettled,
          loadingOlderSettled: false,
        };
      });
    } catch (err) {
      if (this.backend !== backend) return;
      this.setState({ loadingOlderSettled: false });
      this.pushToast(`Could not load older settled threads: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async browseFilesystem(partialPath: string, cwd?: string) {
    return this.backend?.browseFilesystem?.(partialPath, cwd);
  }

  async moveThreadWorkspace(threadId: string, target: ThreadWorkspaceDestination): Promise<MutationResult> {
    const backend = this.backend;
    if (!backend?.moveThreadWorkspace) return { ok: false, error: "Moving threads is unavailable" };
    try {
      const moved = await backend.moveThreadWorkspace(threadId, target);
      if (this.backend !== backend) return { ok: false, error: "Connection changed" };
      if (moved.projectId || moved.cwd) {
        this.patchThreadLocal(threadId, {
          ...(moved.projectId && { projectId: moved.projectId }),
          worktreePath: moved.cwd || null,
        });
      }
      this.pushToast("Moved thread workspace", "success");
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.pushToast(`Move workspace failed: ${error}`, "error");
      return { ok: false, error };
    }
  }

  async createProjectFromThread(threadId: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.createProjectFromThread) return;
    try {
      const created = await backend.createProjectFromThread(threadId);
      if (this.backend !== backend) return;
      if (created.projectId) {
        this.patchThreadLocal(threadId, { projectId: created.projectId });
      }
      this.pushToast("Created project from thread", "success");
    } catch (err) {
      this.pushToast(`Create project failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async sendQueuedNow(threadId: string, queuedRunId: string): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    const thread = this.getThreadById(threadId);
    const projection = this.state.projections[threadId] ?? null;
    const execution = deriveThreadExecution(thread, projection);
    try {
      if (execution.activeRun && backend.promoteQueuedMessage) {
        await backend.promoteQueuedMessage(threadId, queuedRunId, execution.activeRun.id);
        this.pushToast("Steering active turn with queued message", "info");
      } else if (backend.startQueuedRun) {
        await backend.startQueuedRun(threadId, queuedRunId);
        this.pushToast("Started queued message", "info");
      }
    } catch (err) {
      this.pushToast(`Send now failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  requestEditQueuedRun(threadId: string, runId: string, paneId?: PaneId): void {
    this.setState({
      editQueuedRequest: {
        threadId,
        runId,
        nonce: ++this.injectionNonce,
        ...(paneId ? { paneId } : {}),
      },
    });
  }

  clearEditQueuedRequest(nonce: number): void {
    if (this.state.editQueuedRequest?.nonce === nonce) {
      this.setState({ editQueuedRequest: null });
    }
  }

  async editQueuedRun(
    threadId: string,
    runId: string,
    text: string,
    options?: {
      readonly messageId?: string | null;
      readonly attachments?: ReadonlyArray<TurnItemAttachment | ChatAttachmentInput>;
    },
  ): Promise<boolean> {
    const backend = this.backend;
    const trimmed = text.trim();
    const hasAttachments = (options?.attachments?.length ?? 0) > 0;
    if (!backend?.editQueuedRun || (!trimmed && !hasAttachments)) return false;
    try {
      await backend.editQueuedRun(threadId, runId, trimmed, options);
      this.pushToast("Updated queued message", "success");
      return true;
    } catch (err) {
      this.pushToast(`Edit failed: ${err instanceof Error ? err.message : String(err)}`, "error");
      return false;
    }
  }

  async cancelQueuedRun(threadId: string, runId: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.cancelQueuedRun) return;
    try {
      await backend.cancelQueuedRun(threadId, runId);
      this.pushToast("Removed queued message", "info");
    } catch (err) {
      this.pushToast(`Cancel failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async resumeQueue(threadId: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.resumeQueue) return;
    try {
      await backend.resumeQueue(threadId);
      this.pushToast("Resumed queue", "info");
    } catch (err) {
      this.pushToast(`Resume failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async dismissUserInput(threadId: string, requestId: string): Promise<void> {
    const backend = this.backend;
    if (!backend?.dismissUserInput) return;
    try {
      await backend.dismissUserInput(threadId, requestId);
      this.pushToast("Dismissed prompt", "info");
    } catch (err) {
      this.pushToast(`Dismiss failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async respondToRequest(
    threadId: string,
    requestId: string,
    decision: ApprovalDecision,
    feedback?: string,
    answers?: Record<string, string | ReadonlyArray<string>>,
    filesByQuestion?: Record<string, readonly ChatAttachmentInput[]>,
  ): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      await backend.respondToRequest(threadId, requestId, decision, feedback, answers, filesByQuestion);
      if (this.backend !== backend) return;
      const outcome = decision === "decline" ? "Declined" : decision === "cancel" ? "Cancelled" : "Approved";
      this.pushToast(answers ? "Submitted answer" : outcome, "success");
    } catch (err) {
      if (this.backend !== backend) return;
      this.pushToast(`Response failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async launchThread(options: {
    projectId: string;
    title: string;
    initialPrompt?: string;
    worktree?: boolean;
    baseRef?: string;
    modelSelection?: ModelSelection;
    runtimeMode?: RuntimeMode;
    interactionMode?: "default" | "plan";
    group?: ThreadGroup;
  }): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      const id = await backend.launchThread(options);
      if (this.backend !== backend) return;
      this.openThread(id, { focus: true });
      if (!options.initialPrompt?.trim()) {
        this.setState({ focusComposerRequest: { threadId: id, nonce: ++this.injectionNonce } });
      }
      this.pushToast(options.worktree ? "Launched worktree thread" : "Created thread", "success");
    } catch (err) {
      if (this.backend !== backend) return;
      this.pushToast(`Launch failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async launchScratchThread(options?: { readonly worktree?: boolean; readonly group?: ThreadGroup }): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      let projectId: string | undefined;
      if (backend.ensureScratchProject) {
        projectId = await backend.ensureScratchProject();
        if (this.backend !== backend) return;
      } else {
        const scratch = this.state.projects.find(
          (p) => p.title.toLowerCase() === "scratch" || p.workspaceRoot.includes("/.t3/scratch"),
        );
        projectId = scratch?.id ?? this.state.projects[0]?.id;
      }
      if (!projectId) {
        this.pushToast("No project available to launch a thread", "warning");
        return;
      }
      await this.launchThread({
        projectId,
        title: "",
        worktree: Boolean(options?.worktree),
        ...(options?.group ? { group: options.group } : {}),
      });
    } catch (err) {
      if (this.backend !== backend) return;
      this.pushToast(`Launch failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  clearFocusComposerRequest(nonce: number): void {
    if (this.state.focusComposerRequest?.nonce !== nonce) return;
    this.setState({ focusComposerRequest: null });
  }

  toggleVoice(threadId?: string, paneId?: PaneId): void {
    const targetId = threadId ?? this.getFocusedThreadId();
    if (!targetId) {
      this.pushToast("Open a thread to use voice dictation", "warning");
      return;
    }
    this.setState({
      voiceToggleRequest: {
        threadId: targetId,
        nonce: ++this.injectionNonce,
        ...(paneId ? { paneId } : {}),
      },
    });
  }

  clearVoiceToggleRequest(nonce: number): void {
    if (this.state.voiceToggleRequest?.nonce !== nonce) return;
    this.setState({ voiceToggleRequest: null });
  }

  async forkThread(
    threadId: string,
    options?: { readonly sideChat?: boolean; readonly openInSplit?: boolean },
  ): Promise<string | null> {
    const backend = this.backend;
    if (!backend) return null;
    try {
      const forkedId = await backend.forkThread(
        threadId,
        options?.sideChat ? "Side chat" : undefined,
        { sideChat: options?.sideChat },
      );
      if (this.backend !== backend) return null;
      if (forkedId) {
        this.openThread(forkedId, { split: options?.openInSplit ?? Boolean(options?.sideChat), focus: true });
        void this.loadThreadFamily(threadId);
        this.pushToast(options?.sideChat ? "Started side chat" : "Forked thread", "success");
        return forkedId;
      }
      return null;
    } catch (err) {
      if (this.backend !== backend) return null;
      this.pushToast(`Fork failed: ${err instanceof Error ? err.message : String(err)}`, "error");
      return null;
    }
  }

  async startSideChat(
    sourceThreadId: string,
    message?: {
      readonly text: string;
      readonly attachments?: ReadonlyArray<ChatAttachmentInput>;
      readonly context?: ReviewCommentContextPayload;
    },
  ): Promise<string | null> {
    const backend = this.backend;
    if (!backend) return null;
    const sourceThread = this.getThreadById(sourceThreadId);
    const sourceProjection = this.state.projections[sourceThreadId] ?? null;
    const modelSelection = (sourceProjection?.thread ?? sourceThread)?.modelSelection;
    try {
      const forkedId = await backend.forkThread(sourceThreadId, "Side chat", { sideChat: true });
      if (this.backend !== backend || !forkedId) return null;
      this.openThread(forkedId, { split: true, focus: true });
      void this.loadThreadFamily(sourceThreadId);
      const hasMessage = Boolean(
        message &&
          (message.text.trim() ||
            (message.attachments?.length ?? 0) > 0 ||
            (message.context?.records?.length ?? 0) > 0),
      );
      if (hasMessage && message) {
        await backend.sendMessage(forkedId, message.text.trim(), {
          ...(modelSelection ? { modelSelection } : {}),
          ...(message.attachments?.length ? { attachments: message.attachments } : {}),
          ...(message.context?.records?.length ? { context: message.context } : {}),
        });
        if (this.backend !== backend) return null;
        this.pushToast("Sent to side chat", "success");
      } else {
        this.setState({ focusComposerRequest: { threadId: forkedId, nonce: ++this.injectionNonce } });
        this.pushToast("Started side chat", "success");
      }
      return forkedId;
    } catch (err) {
      if (this.backend !== backend) return null;
      this.pushToast(`Side chat failed: ${err instanceof Error ? err.message : String(err)}`, "error");
      return null;
    }
  }

  async updateProjectScripts(projectId: string, scripts: ReadonlyArray<ProjectScript>): Promise<boolean> {
    const backend = this.backend;
    if (!backend?.updateProjectScripts) return false;
    try {
      await backend.updateProjectScripts(projectId, scripts);
      this.pushToast("Saved project scripts", "success");
      return true;
    } catch (err) {
      this.pushToast(`Could not save scripts: ${err instanceof Error ? err.message : String(err)}`, "error");
      return false;
    }
  }

  runProjectScript(threadId: string, script: ProjectScript): void {
    this.setInspectorTab("terminal");
    this.setActivePane("inspector");
    const backend = this.backend;
    if (!backend) return;
    // Wait briefly for PTY attachment on freshly opened terminal drawer
    const timer = setTimeout(() => {
      this.scriptTimers.delete(timer);
      if (this.backend !== backend) return;
      void backend.writeTerminal(threadId, `${script.command}\r`).catch((err) => {
        if (this.backend !== backend) return;
        this.pushToast(`Script error: ${err instanceof Error ? err.message : String(err)}`, "error");
      });
    }, 350);
    this.scriptTimers.add(timer);
    this.pushToast(`Running "${script.name}"`, "info");
  }

  requestDeleteThread(threadId: string): void {
    this.setState({ activeModal: "delete-thread", deleteTargetThreadId: threadId, modalTargetThreadId: threadId });
  }

  async deleteThread(threadId: string): Promise<MutationResult> {
    const backend = this.backend;
    if (!backend) return { ok: false, error: "Not connected" };
    try {
      await backend.deleteThread(threadId);
      if (this.backend !== backend) return { ok: false, error: "Connection changed" };
      this.removeThread(threadId);
      this.pushToast("Deleted thread", "info");
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.pushToast(`Delete failed: ${error}`, "error");
      return { ok: false, error };
    }
  }

  injectComposerDraft(threadId: string, text: string, attachments?: ReadonlyArray<ChatAttachmentInput>): void {
    const injection = { text, attachments, nonce: ++this.injectionNonce };
    this.setState({ composerInjections: { ...this.state.composerInjections, [threadId]: injection } });
  }

  clearComposerInjection(threadId: string, nonce: number): void {
    if (this.state.composerInjections[threadId]?.nonce !== nonce) return;
    const composerInjections = { ...this.state.composerInjections };
    delete composerInjections[threadId];
    this.setState({ composerInjections });
  }

  async answerSecretRequest(threadId: string, turnItemId: string, answer: Parameters<BackendAdapter["answerSecretRequest"]>[2]): Promise<boolean> {
    const backend = this.backend;
    if (!backend) return false;
    try {
      await backend.answerSecretRequest(threadId, turnItemId, answer);
      return true;
    } catch {
      this.pushToast("Could not submit the secret request", "error");
      return false;
    }
  }

  async rollbackCheckpoint(
    threadId: string,
    scopeId: string,
    checkpointId: string,
    restoreFiles = true,
  ): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      const commandId = await backend.rollbackCheckpoint(threadId, scopeId, checkpointId, restoreFiles);
      if (this.backend !== backend) return;
      if (typeof commandId === "string" && commandId) {
        this.pendingRollbacks.set(commandId, { threadId, checkpointId });
        this.pushToast("Checkpoint rollback requested…", "info");
      } else {
        this.pushToast("Checkpoint rollback requested…", "info");
      }
      clearTimeout(this.pendingResync.get(threadId));
      this.pendingResync.delete(threadId);
      this.resyncThread(threadId);
    } catch (err) {
      this.pushToast(`Rollback failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async addProject(
    workspaceRoot: string,
    title?: string,
  ): Promise<{ readonly ok: boolean; readonly projectId?: string; readonly error?: string }> {
    const backend = this.backend;
    if (!backend) return { ok: false, error: "Not connected" };
    try {
      const projectId = await backend.addProject(workspaceRoot, title);
      this.pushToast(`Added project ${title || workspaceRoot}`, "success");
      return { ok: true, ...(typeof projectId === "string" ? { projectId } : {}) };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.pushToast(`Add project failed: ${error}`, "error");
      return { ok: false, error };
    }
  }

  async createNewProject(
    name: string,
  ): Promise<{ readonly ok: boolean; readonly projectId?: string; readonly error?: string }> {
    const backend = this.backend;
    if (!backend) return { ok: false, error: "Not connected" };
    try {
      const projectId = await backend.createNewProject(name);
      this.pushToast(`Created project ${name}`, "success");
      return { ok: true, ...(typeof projectId === "string" ? { projectId } : {}) };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.pushToast(`Create project failed: ${error}`, "error");
      return { ok: false, error };
    }
  }

  async updateThread(
    threadId: string,
    action: Parameters<BackendAdapter["updateThread"]>[1],
  ): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      await backend.updateThread(threadId, action);
    } catch (err) {
      this.pushToast(`Update failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async setThreadGroup(threadId: string, group: ThreadGroup | null): Promise<boolean> {
    return this.setThreadsGroup([threadId], group);
  }

  async setThreadsGroup(threadIds: ReadonlyArray<string>, group: ThreadGroup | null): Promise<boolean> {
    const backend = this.backend;
    const uniqueIds = [...new Set(threadIds)];
    if (!backend || uniqueIds.length === 0) return false;
    let failed = 0;
    let lastError = "";
    await Promise.all(
      uniqueIds.map((id) => {
        const thread = this.getThreadById(id);
        return backend
          .updateThread(id, {
            type: "group",
            group,
            expectedGroup: thread?.group ?? null,
          })
          .catch((err) => {
            failed += 1;
            lastError = err instanceof Error ? err.message : String(err);
          });
      }),
    );
    if (this.backend !== backend) return false;
    if (failed > 0) {
      this.pushToast(
        uniqueIds.length === 1
          ? `Group update failed: ${lastError}`
          : `Could not update ${failed} of ${uniqueIds.length} threads`,
        "error",
      );
      return false;
    }
    if (group) {
      this.pushToast(
        uniqueIds.length === 1
          ? `Moved to group "${group.name}"`
          : `Added ${uniqueIds.length} threads to "${group.name}"`,
        "success",
      );
    } else {
      this.pushToast(
        uniqueIds.length === 1 ? "Removed from group" : `Removed ${uniqueIds.length} threads from group`,
        "info",
      );
    }
    return true;
  }

  async moveThreads(options: {
    readonly threadIds: ReadonlyArray<string>;
    readonly targetSection: "pinned" | "active" | "settled";
    readonly beforeOrderKey: string | null;
    readonly afterOrderKey: string | null;
    readonly targetGroup?: ThreadGroup | null;
    readonly backfillKeys?: ReadonlyArray<{ readonly threadId: string; readonly orderKey: string }>;
  }): Promise<void> {
    const backend = this.backend;
    const uniqueIds = [...new Set(options.threadIds)];
    if (!backend || uniqueIds.length === 0) return;

    const groupsEnabled = this.state.serverConfig?.threadGroupsEnabled === true;
    const succeeded: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    try {
      if (options.backfillKeys?.length) {
        const type = options.targetSection === "pinned" ? "reorderPin" : "reorderActive";
        await Promise.all(
          options.backfillKeys.map(({ threadId, orderKey }) =>
            backend.updateThread(threadId, { type, orderKey }),
          ),
        );
        if (this.backend !== backend) return;
      }
    } catch (err) {
      if (this.backend !== backend) return;
      this.pushToast(
        `Reorder failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
      return;
    }

    const keys =
      options.targetSection === "settled"
        ? []
        : orderKeysBetween(options.beforeOrderKey, options.afterOrderKey, uniqueIds.length);

    for (let i = 0; i < uniqueIds.length; i++) {
      if (this.backend !== backend) return;
      const id = uniqueIds[i]!;
      const thread = this.getThreadById(id);
      if (!thread) continue;

      try {
        if (options.targetSection === "settled") {
          if (!thread.settledAt) {
            await backend.updateThread(id, { type: "settle", settled: true });
            if (this.backend !== backend) return;
          }
        } else if (options.targetSection === "pinned") {
          const orderKey = keys[i]!;
          if (thread.settledAt) {
            await backend.updateThread(id, { type: "settle", settled: false });
            if (this.backend !== backend) return;
          }
          if (!thread.pinnedAt) {
            await backend.updateThread(id, { type: "pin", pinned: true, orderKey });
            if (this.backend !== backend) return;
          } else {
            await backend.updateThread(id, { type: "reorderPin", orderKey });
            if (this.backend !== backend) return;
          }
        } else {
          const orderKey = keys[i]!;
          if (thread.settledAt) {
            await backend.updateThread(id, { type: "settle", settled: false });
            if (this.backend !== backend) return;
          }
          if (thread.pinnedAt) {
            await backend.updateThread(id, { type: "pin", pinned: false });
            if (this.backend !== backend) return;
          }
          await backend.updateThread(id, { type: "reorderActive", orderKey });
          if (this.backend !== backend) return;
        }

        if (groupsEnabled && options.targetGroup !== undefined) {
          const curId = thread.group?.id ?? null;
          const nextId = options.targetGroup?.id ?? null;
          if (curId !== nextId) {
            await backend.updateThread(id, {
              type: "group",
              group: options.targetGroup,
              expectedGroup: thread.group ?? null,
            });
            if (this.backend !== backend) return;
          }
        }
        succeeded.push(id);
      } catch (err) {
        if (this.backend !== backend) return;
        failed.push({ id, error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (failed.length > 0) {
      const total = succeeded.length + failed.length;
      this.pushToast(
        succeeded.length > 0
          ? `Moved ${succeeded.length} of ${total} threads; ${failed.length} failed: ${failed[0]!.error}`
          : `Reorder failed: ${failed[0]!.error}`,
        "error",
      );
    }
  }

  async updateGroupForAllMembers(groupId: string, nextGroup: ThreadGroup | null): Promise<boolean> {
    const backend = this.backend;
    if (!backend) return false;
    const members = this.state.threads.filter((t) => !t.deletedAt && !t.archivedAt && t.group?.id === groupId);
    if (members.length === 0) return true;
    let failed = 0;
    await Promise.all(
      members.map((t) =>
        backend
          .updateThread(t.id, {
            type: "group",
            group: nextGroup,
            expectedGroup: t.group ?? null,
          })
          .catch(() => {
            failed += 1;
          }),
      ),
    );
    if (this.backend !== backend) return false;
    if (failed > 0) {
      this.pushToast(`Could not update ${failed} thread(s) in group`, "error");
      return false;
    }
    this.pushToast(nextGroup ? `Updated group "${nextGroup.name}"` : "Dissolved thread group", "success");
    return true;
  }
}

export const workspaceStore = new WorkspaceStore();

export function useWorkspaceState(): WorkspaceState {
  return useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getState);
}

export function useWorkspaceSelector<T>(selector: (state: WorkspaceState) => T): T {
  return useSyncExternalStore(
    workspaceStore.subscribe,
    () => selector(workspaceStore.getState()),
    () => selector(workspaceStore.getState()),
  );
}
