export const ORCHESTRATION_PROTOCOL_VERSION = 2;

export interface DesktopEnvironmentBootstrap {
  readonly id: string;
  readonly label?: string;
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly bootstrapToken?: string;
  readonly environmentId?: string;
}

export interface DesktopBridge {
  readonly isCustomFrontend?: () => boolean;
  readonly restoreBundledFrontend?: () => Promise<void>;
  readonly chooseCustomFrontend?: () => Promise<void>;
  readonly getClientPlatform?: () => string;
  readonly getLocalEnvironmentBootstraps?: () => ReadonlyArray<DesktopEnvironmentBootstrap>;
  readonly getLocalEnvironmentBearerToken?: () => Promise<string | null | undefined>;
  readonly revealWindow?: () => Promise<void>;
  readonly openExternal?: (url: string) => Promise<void>;
}

declare global {
  interface Window {
    desktopBridge?: DesktopBridge;
  }
}

export type ConnectionState =
  | { status: "disconnected"; reason?: string }
  | { status: "connecting"; label: string }
  | { status: "connected"; mode: "desktop" | "remote" | "demo"; label: string; httpBaseUrl?: string }
  | { status: "error"; message: string; label?: string };

export interface ModelSelection {
  readonly instanceId?: string;
  readonly provider?: string;
  readonly model: string;
  readonly options?: Record<string, unknown>;
}

export interface ProviderModelInfo {
  readonly id: string;
  readonly label?: string;
  readonly favorite?: boolean;
}

export interface ServerProviderInfo {
  readonly instanceId: string;
  readonly driverKind?: string;
  readonly displayName?: string;
  readonly enabled?: boolean;
  readonly status?: string;
  readonly models: ReadonlyArray<ProviderModelInfo>;
}

export interface ServerConfigSnapshot {
  readonly environmentId?: string;
  readonly label?: string;
  readonly cwd?: string;
  readonly hostname?: string;
  readonly providers: ReadonlyArray<ServerProviderInfo>;
}

export interface ProjectShell {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly defaultThreadEnvMode?: "local" | "worktree";
  readonly pinnedAt?: string | null;
  readonly archivedAt?: string | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export type ThreadRunStatus =
  | "idle"
  | "queued"
  | "preparing"
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "interrupted"
  | "cancelled";

export interface PendingRuntimeRequestSummary {
  readonly id: string;
  readonly kind: string;
  readonly createdAt?: string;
  readonly blocking?: boolean;
  readonly userOnly?: boolean;
}

export interface LatestMessageSummary {
  readonly id: string;
  readonly role: "user" | "assistant" | "system" | string;
  readonly text: string;
  readonly updatedAt?: string;
}

export interface ThreadShell {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly providerInstanceId?: string;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: string;
  readonly interactionMode?: "default" | "plan" | string;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly status: ThreadRunStatus;
  readonly activeRunId?: string | null;
  readonly latestRunId?: string | null;
  readonly latestRunCompletedAt?: string | null;
  readonly lastError?: string | null;
  readonly pendingRuntimeRequest?: PendingRuntimeRequestSummary | null;
  readonly latestVisibleMessage?: LatestMessageSummary | null;
  readonly itemCount?: number;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly archivedAt?: string | null;
  readonly settledAt?: string | null;
  readonly pinnedAt?: string | null;
  readonly lastVisitedAt?: string | null;
  readonly deletedAt?: string | null;
  readonly tags?: ReadonlyArray<string>;
}

export type TurnItemStatus =
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | string;

export interface TurnItemBase {
  readonly id: string;
  readonly threadId?: string;
  readonly runId?: string | null;
  readonly ordinal: number;
  readonly status: TurnItemStatus;
  readonly title?: string | null;
  readonly startedAt?: string | null;
  readonly completedAt?: string | null;
  readonly updatedAt?: string;
}

export interface UserMessageTurnItem extends TurnItemBase {
  readonly type: "user_message";
  readonly messageId?: string;
  readonly text: string;
  readonly inputIntent?: string;
}

export interface AssistantMessageTurnItem extends TurnItemBase {
  readonly type: "assistant_message";
  readonly messageId?: string;
  readonly phase?: "commentary" | "partial_answer" | "final_answer" | string;
  readonly text: string;
  readonly streaming?: boolean;
}

export interface ReasoningTurnItem extends TurnItemBase {
  readonly type: "reasoning";
  readonly text: string;
  readonly streaming?: boolean;
}

export interface CommandExecutionTurnItem extends TurnItemBase {
  readonly type: "command_execution";
  readonly input: string;
  readonly description?: string;
  readonly output?: string;
  readonly outputOmitted?: boolean;
  readonly outputIndicatesFailure?: boolean;
  readonly exitCode?: number;
}

export interface FileChangeTurnItem extends TurnItemBase {
  readonly type: "file_change";
  readonly fileName: string;
  readonly additions?: number;
  readonly deletions?: number;
  readonly diffStr?: string;
  readonly operation?: string;
  readonly changes?: ReadonlyArray<{
    readonly operation: string;
    readonly path: string;
    readonly oldPath?: string;
  }>;
}

export interface FileSearchTurnItem extends TurnItemBase {
  readonly type: "file_search";
  readonly pattern?: string;
  readonly results?: ReadonlyArray<{
    readonly fileName: string;
    readonly line?: number;
    readonly preview?: string;
  }>;
}

export interface WebSearchTurnItem extends TurnItemBase {
  readonly type: "web_search";
  readonly patterns?: ReadonlyArray<string>;
  readonly results?: ReadonlyArray<{
    readonly title?: string;
    readonly url?: string;
    readonly snippet?: string;
  }>;
}

export interface ApprovalRequestTurnItem extends TurnItemBase {
  readonly type: "approval_request";
  readonly requestId: string;
  readonly requestKind?: string;
  readonly prompt?: string;
  readonly reason?: string;
  readonly appName?: string;
  readonly options?: ReadonlyArray<{ readonly id?: string; readonly label?: string; readonly decision?: string }>;
}

export interface UserInputQuestion {
  readonly id: string;
  readonly header?: string;
  readonly question: string;
  readonly options?: ReadonlyArray<{ readonly label: string; readonly description?: string }>;
  readonly multiSelect?: boolean;
}

export interface UserInputRequestTurnItem extends TurnItemBase {
  readonly type: "user_input_request";
  readonly requestId: string;
  readonly questions: ReadonlyArray<UserInputQuestion>;
}

export interface ProposedPlanTurnItem extends TurnItemBase {
  readonly type: "proposed_plan";
  readonly planId?: string;
  readonly markdown: string;
  readonly streaming?: boolean;
}

export interface TodoListTurnItem extends TurnItemBase {
  readonly type: "todo_list";
  readonly steps: ReadonlyArray<{
    readonly id?: string;
    readonly title?: string;
    readonly text?: string;
    readonly status: string;
  }>;
  readonly explanation?: string;
}

export interface SubagentTurnItem extends TurnItemBase {
  readonly type: "subagent";
  readonly subagentId: string;
  readonly driver?: string;
  readonly childThreadId?: string | null;
  readonly prompt?: string;
  readonly progress?: string;
  readonly result?: string | null;
}

export interface DynamicToolTurnItem extends TurnItemBase {
  readonly type: "dynamic_tool";
  readonly toolName?: string | null;
  readonly input?: unknown;
  readonly output?: unknown;
}

export interface ErrorTurnItem extends TurnItemBase {
  readonly type: "error";
  readonly failure: {
    readonly class?: string;
    readonly message: string;
    readonly code?: string | null;
  };
}

export interface SystemNoticeTurnItem extends TurnItemBase {
  readonly type: "system_notice";
  readonly message: string;
  readonly level?: "info" | "warning" | "error";
}

export interface UnknownTurnItem extends TurnItemBase {
  readonly type: "unknown";
  readonly rawType?: string;
  readonly [key: string]: unknown;
}

export type TurnItem =
  | UserMessageTurnItem
  | AssistantMessageTurnItem
  | ReasoningTurnItem
  | CommandExecutionTurnItem
  | FileChangeTurnItem
  | FileSearchTurnItem
  | WebSearchTurnItem
  | ApprovalRequestTurnItem
  | UserInputRequestTurnItem
  | ProposedPlanTurnItem
  | TodoListTurnItem
  | SubagentTurnItem
  | DynamicToolTurnItem
  | ErrorTurnItem
  | SystemNoticeTurnItem
  | UnknownTurnItem;

export interface ThreadProjection {
  readonly thread: ThreadShell;
  readonly items: ReadonlyArray<TurnItem>;
  readonly updatedAt?: string;
}

export interface ShellSnapshot {
  readonly sequence: number;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly archivedThreads: ReadonlyArray<ThreadShell>;
}

export type ShellEvent =
  | { readonly kind: "snapshot"; readonly snapshot: ShellSnapshot }
  | { readonly kind: "archive.snapshot"; readonly threads: ReadonlyArray<ThreadShell> }
  | { readonly kind: "project.updated"; readonly project: ProjectShell }
  | { readonly kind: "project.removed"; readonly projectId: string }
  | {
      readonly kind: "thread.updated";
      readonly location: "active" | "archive";
      readonly thread: ThreadShell;
    }
  | {
      readonly kind: "thread.patched";
      readonly location: "active" | "archive";
      readonly threadId: string;
      readonly patch: Partial<ThreadShell>;
    }
  | {
      readonly kind: "thread.removed";
      readonly location: "active" | "archive";
      readonly threadId: string;
    };

export type ThreadStreamEvent =
  | { readonly kind: "snapshot"; readonly projection: ThreadProjection }
  | { readonly kind: "item.upserted"; readonly item: TurnItem }
  | {
      readonly kind: "text-delta";
      readonly target: "message" | "turn-item" | "plan";
      readonly id: string;
      readonly chunk: string;
      readonly offset?: number;
      readonly done?: boolean;
    }
  | { readonly kind: "thread.updated"; readonly patch: Partial<ThreadShell> };

export interface DiffFileStat {
  readonly path: string;
  readonly previousPath?: string | null;
  readonly changeType?: "change" | "new" | "deleted" | "rename-pure" | "rename-changed";
  readonly additions: number;
  readonly deletions: number;
}

export interface DiffPreviewData {
  readonly title: string;
  readonly baseRef?: string | null;
  readonly headRef?: string | null;
  readonly diff: string;
  readonly files: ReadonlyArray<DiffFileStat>;
  readonly truncated?: boolean;
}

export interface ProjectFileEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: "file" | "directory";
  readonly size?: number;
}

export interface TerminalEvent {
  readonly type: "snapshot" | "output" | "exited" | "closed" | "error" | "cleared";
  readonly data?: string;
  readonly exitCode?: number;
  readonly message?: string;
}

export interface LaunchThreadOptions {
  readonly projectId: string;
  readonly title: string;
  readonly initialPrompt?: string;
  readonly worktree?: boolean;
  readonly baseRef?: string;
  readonly modelSelection?: ModelSelection;
  readonly interactionMode?: "default" | "plan";
}

export interface BackendAdapter {
  readonly mode: "desktop" | "remote" | "demo";
  readonly label: string;
  readonly httpBaseUrl?: string;
  connect(): Promise<void>;
  disconnect(): void;
  getServerConfig(): Promise<ServerConfigSnapshot>;
  subscribeShell(onEvent: (event: ShellEvent) => void): () => void;
  subscribeThread(threadId: string, onEvent: (event: ThreadStreamEvent) => void): () => void;
  sendMessage(
    threadId: string,
    text: string,
    options?: {
      readonly modelSelection?: ModelSelection;
      readonly activeRunId?: string | null;
      readonly steer?: boolean;
    },
  ): Promise<void>;
  stopThread(threadId: string, activeRunId?: string | null): Promise<void>;
  respondToRequest(
    threadId: string,
    requestId: string,
    decision: "accept" | "acceptForSession" | "decline" | "cancel",
    feedback?: string,
    answers?: Record<string, string | ReadonlyArray<string>>,
  ): Promise<void>;
  launchThread(options: LaunchThreadOptions): Promise<string>;
  updateThread(
    threadId: string,
    action:
      | { readonly type: "pin"; readonly pinned: boolean }
      | { readonly type: "settle"; readonly settled: boolean }
      | { readonly type: "archive"; readonly archived: boolean }
      | { readonly type: "rename"; readonly title: string }
      | { readonly type: "model"; readonly modelSelection: ModelSelection }
      | { readonly type: "interactionMode"; readonly mode: "default" | "plan" }
      | { readonly type: "visit" },
  ): Promise<void>;
  getDiffPreview(cwd: string, threadId?: string): Promise<DiffPreviewData>;
  listFiles(cwd: string, query?: string): Promise<ReadonlyArray<ProjectFileEntry>>;
  readFile(cwd: string, relativePath: string): Promise<string>;
  attachTerminal(
    threadId: string,
    cwd: string,
    cols: number,
    rows: number,
    onEvent: (event: TerminalEvent) => void,
  ): () => void;
  writeTerminal(threadId: string, data: string): Promise<void>;
  resizeTerminal(threadId: string, cols: number, rows: number): Promise<void>;
}
