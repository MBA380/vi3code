import type { ProviderContext, DetailsBackend } from "./threadDetails";
import type { UsageProvider, UsageSummary } from "./usage";

export const ORCHESTRATION_PROTOCOL_VERSION = 2;

export interface DesktopEnvironmentBootstrap {
  readonly id: string;
  readonly label?: string;
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly bootstrapToken?: string;
  readonly environmentId?: string;
}

export type DesktopPreviewNavStatus =
  | { readonly kind: "Idle" }
  | { readonly kind: "Loading"; readonly url: string; readonly title: string }
  | { readonly kind: "Success"; readonly url: string; readonly title: string }
  | {
      readonly kind: "LoadFailed";
      readonly url: string;
      readonly title: string;
      readonly code: number;
      readonly description: string;
    };

export interface DesktopPreviewWebviewConfig {
  readonly partition: string;
  readonly webPreferences?: string;
  readonly preloadUrl?: string | null;
  readonly preloadPath?: string;
  readonly preload?: string;
}

export interface DesktopPreviewTabState {
  readonly tabId?: string;
  readonly navStatus?: DesktopPreviewNavStatus;
  readonly url?: string;
  readonly title?: string;
  readonly isLoading?: boolean;
  readonly canGoBack?: boolean;
  readonly canGoForward?: boolean;
  readonly zoomFactor?: number;
  readonly webContentsId?: number | null;
  readonly controller?: "human" | "agent" | "none";
}

export interface DesktopPreviewOpenLinkEvent {
  readonly tabId: string;
  readonly url: string;
  readonly background?: boolean;
}

export interface DesktopPreviewScreenshotArtifact {
  readonly id: string;
  readonly tabId: string;
  readonly path: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
}

export interface PreviewAnnotationElementSummary {
  readonly id: string;
  readonly element?: {
    readonly tagName?: string;
    readonly selector?: string | null;
    readonly componentName?: string | null;
    readonly htmlPreview?: string;
    readonly source?: {
      readonly fileName?: string | null;
      readonly lineNumber?: number | null;
    } | null;
  };
}

export interface PreviewAnnotationSubmissionResult {
  readonly annotation: {
    readonly id: string;
    readonly pageUrl: string;
    readonly pageTitle: string | null;
    readonly comment: string;
    readonly elements?: ReadonlyArray<PreviewAnnotationElementSummary>;
    readonly screenshot?: { readonly dataUrl: string; readonly width: number; readonly height: number } | null;
  };
  readonly submission: "attach" | "send";
  readonly screenshotFailed?: boolean;
}

export interface DesktopPreviewForwardedShortcut {
  readonly command: string;
  readonly shortcut: {
    readonly key: string;
    readonly metaKey: boolean;
    readonly ctrlKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
    readonly modKey: boolean;
  };
}

export interface DesktopPreviewBridge {
  readonly setForwardedShortcuts?: (shortcuts: ReadonlyArray<DesktopPreviewForwardedShortcut>) => Promise<void>;
  readonly createTab: (
    tabId: string,
    defaults?: {
      zoomFactor?: number;
      serverTab?: { readonly threadId: string; readonly tabId: string };
      colorScheme?: "dark" | "light" | "system";
    },
  ) => Promise<void>;
  readonly closeTab: (tabId: string) => Promise<void>;
  readonly registerWebview: (tabId: string, webContentsId: number) => Promise<void>;
  readonly navigate: (tabId: string, url: string) => Promise<void>;
  readonly goBack: (tabId: string) => Promise<void>;
  readonly goForward: (tabId: string) => Promise<void>;
  readonly refresh: (tabId: string) => Promise<void>;
  readonly stopLoading: (tabId: string) => Promise<void>;
  readonly hardReload?: (tabId: string) => Promise<void>;
  readonly zoomIn?: (tabId: string) => Promise<void>;
  readonly zoomOut?: (tabId: string) => Promise<void>;
  readonly resetZoom?: (tabId: string) => Promise<void>;
  readonly setZoomFactor?: (tabId: string, factor: number) => Promise<void>;
  readonly setColorScheme?: (tabId: string, scheme: "dark" | "light" | "system") => Promise<void>;
  readonly setShown?: (tabId: string, shown: boolean) => Promise<void>;
  readonly openDevTools?: (tabId: string) => Promise<void>;
  readonly pickElement?: (tabId: string, voice?: boolean) => Promise<PreviewAnnotationSubmissionResult | null>;
  readonly cancelPickElement?: (tabId: string) => Promise<void>;
  readonly captureScreenshot?: (
    tabId: string,
  ) => Promise<DesktopPreviewScreenshotArtifact | { readonly error?: string; readonly message?: string; readonly reason?: string } | null>;
  readonly copyArtifactToClipboard?: (path: string) => Promise<void>;
  readonly revealArtifact?: (path: string) => Promise<void>;
  readonly getPreviewConfig?: (
    environmentId: string,
    profileId?: string,
    tunnelLoopback?: boolean,
  ) => Promise<DesktopPreviewWebviewConfig>;
  readonly onStateChange?: (listener: (tabId: string, state: DesktopPreviewTabState) => void) => () => void;
  readonly onOpenLink?: (listener: (event: DesktopPreviewOpenLinkEvent) => void) => () => void;
}

export interface DesktopBridge {
  readonly getClientSettings?: () => Promise<import("../state/preferences").DevicePreferences | null>;
  readonly setClientSettings?: (prefs: import("../state/preferences").DevicePreferences) => Promise<void>;
  readonly isCustomFrontend?: () => boolean;
  readonly restoreBundledFrontend?: () => Promise<void>;
  readonly chooseCustomFrontend?: () => Promise<void>;
  readonly getClientPlatform?: () => string;
  readonly getLocalEnvironmentBootstraps?: () => ReadonlyArray<DesktopEnvironmentBootstrap>;
  readonly getLocalEnvironmentBearerToken?: () => Promise<string | null | undefined>;
  readonly getHostEnvironmentId?: () => Promise<string | null>;
  readonly pickFolder?: (options?: { initialPath?: string; title?: string }) => Promise<string | null>;
  readonly revealWindow?: () => Promise<void>;
  readonly openExternal?: (url: string) => Promise<void>;
  readonly onMenuAction?: (listener: (action: string) => void) => () => void;
  readonly preview?: DesktopPreviewBridge;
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

export type RuntimeMode = "full-access" | "auto" | "auto-accept-edits" | "approval-required";

export type ApprovalDecision =
  | "accept"
  | "acceptForSession"
  | "acceptAlways"
  | "decline"
  | "cancel";

export interface ModelSelection {
  readonly instanceId?: string;
  readonly provider?: string;
  readonly model: string;
  readonly options?: Record<string, unknown>;
}

export interface ProviderModelOptionChoice {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly isDefault?: boolean;
}

export interface ProviderModelOption {
  readonly id: string;
  readonly label?: string;
  readonly type?: "select" | "boolean";
  readonly role?: string;
  readonly values: ReadonlyArray<string | boolean>;
  readonly options?: ReadonlyArray<ProviderModelOptionChoice>;
  readonly currentValue?: string | boolean;
  readonly default?: string | boolean;
}

export interface ProviderModelInfo {
  readonly supportsAudioInput?: boolean;
  readonly id: string;
  readonly label?: string;
  readonly favorite?: boolean;
  readonly options?: ReadonlyArray<ProviderModelOption>;
}

export interface ServerProviderSkill {
  readonly name: string;
  readonly description?: string;
  readonly path?: string;
  readonly scope?: string;
  readonly enabled?: boolean;
  readonly displayName?: string;
  readonly shortDescription?: string;
  readonly userInvocationOnly?: boolean;
  readonly userInvocable?: boolean;
}

export interface ServerProviderSlashCommand {
  readonly name: string;
  readonly description?: string;
  readonly input?: { readonly hint: string };
}

export interface ServerProviderWorkspaceSnapshot {
  readonly cwd: string;
  readonly fallbackCwd?: string;
  readonly checkedAt?: string;
  readonly slashCommands?: ReadonlyArray<ServerProviderSlashCommand>;
  readonly slashCommandsPending?: boolean;
  readonly skills?: ReadonlyArray<ServerProviderSkill>;
}

export interface ServerInstallationInfo {
  readonly kind: string;
  readonly command?: string;
}

export interface ServerProviderInfo {
  readonly instanceId: string;
  readonly driverKind?: string;
  readonly displayName?: string;
  readonly enabled?: boolean;
  readonly status?: string;
  readonly supportedRuntimeModes?: ReadonlyArray<RuntimeMode>;
  readonly models: ReadonlyArray<ProviderModelInfo>;
  readonly skills?: ReadonlyArray<ServerProviderSkill>;
  readonly slashCommands?: ReadonlyArray<ServerProviderSlashCommand>;
  readonly workspaceSnapshots?: ReadonlyArray<ServerProviderWorkspaceSnapshot>;
  readonly workspaceRescannedAt?: string;
}

export interface FavoriteModelRef {
  readonly provider: string;
  readonly model: string;
}

export interface ThreadDefaults {
  defaultRuntimeMode?: RuntimeMode;
  defaultModelSelection?: ModelSelection | null;
  defaultThreadEnvMode?: "local" | "worktree" | null;
}
export interface ServerConfigSnapshot {
  readonly promptSuggestionsEnabled?: boolean;
  readonly defaults?: ThreadDefaults;
  readonly projectDefaults?: Record<string,ThreadDefaults>;
  readonly environmentId?: string;
  readonly label?: string;
  readonly cwd?: string;
  readonly hostname?: string;
  readonly serverVersion?: string;
  readonly orchestrationProtocolVersion?: number;
  readonly serverInstallation?: ServerInstallationInfo;
  readonly serverSelfUpdate?: boolean;
  readonly availableEditors?: ReadonlyArray<string>;
  readonly usageProviders?: readonly UsageProvider[];
  readonly favoriteModels?: ReadonlyArray<FavoriteModelRef>;
  readonly threadGroupsEnabled?: boolean;
  readonly threadGroupsSupported?: boolean;
  readonly freshContextSupported?: boolean;
  readonly pastedSecretFiles?: boolean;
  readonly providers: ReadonlyArray<ServerProviderInfo>;
}

export type ProjectScriptIcon = "play" | "test" | "lint" | "configure" | "build" | "debug";

export interface ProjectScript {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly icon: ProjectScriptIcon;
  readonly runOnWorktreeCreate: boolean;
  readonly runOnSettle?: boolean;
  readonly stopOnSettle?: boolean;
  readonly async?: boolean;
  readonly previewUrl?: string;
  readonly autoOpenPreview?: boolean;
}

export interface ProjectShell {
  readonly repositoryIdentity?: {canonicalKey:string; rootPath?: string; displayName?:string; origin?:{canonicalKey:string;displayName?:string}} | null;
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly defaultThreadEnvMode?: "local" | "worktree";
  readonly scripts?: ReadonlyArray<ProjectScript>;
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

export interface ThreadLinkedPullRequest {
  readonly number?: number;
  readonly title?: string;
  readonly url?: string;
  readonly state?: string;
}

export interface ThreadIssueLink {
  readonly displayKey?: string;
  readonly title?: string;
  readonly url?: string;
}

export interface ThreadLineage {
  readonly rootThreadId?: string;
  readonly parentThreadId?: string | null;
  readonly relationshipToParent?: string | null;
  readonly sideChat?: boolean;
  readonly sideChatContextThreadId?: string | null;
  readonly workflowStep?: boolean;
}

export type ThreadGroupColor =
  | "gray"
  | "red"
  | "orange"
  | "amber"
  | "yellow"
  | "lime"
  | "green"
  | "emerald"
  | "teal"
  | "cyan"
  | "sky"
  | "blue"
  | "indigo"
  | "violet"
  | "purple"
  | "fuchsia"
  | "pink"
  | "rose";

export type ThreadGroupIcon =
  | { readonly kind: "lucide"; readonly name: string; readonly color: ThreadGroupColor }
  | { readonly kind: "emoji"; readonly emoji: string }
  | { readonly kind: "monogram"; readonly text: string; readonly color: ThreadGroupColor };

export interface ThreadGroup {
  readonly id: string;
  readonly name: string;
  readonly icon?: ThreadGroupIcon;
}

export interface PendingBackgroundTask {
  readonly id?: string;
  readonly kind: string;
  readonly label?: string;
  readonly title?: string;
  readonly startedAt?: string;
  readonly childThreadId?: string;
}

export interface ThreadShell {
  readonly activeProviderThreadId?: string | null;
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly providerInstanceId?: string;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode | string;
  readonly interactionMode?: "default" | "plan" | string;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly linkedPullRequest?: ThreadLinkedPullRequest | null;
  readonly branchPullRequest?: ThreadLinkedPullRequest | null;
  readonly issues?: ReadonlyArray<ThreadIssueLink>;
  readonly lineage?: ThreadLineage;
  readonly group?: ThreadGroup | null;
  readonly status: ThreadRunStatus;
  readonly activeRunId?: string | null;
  readonly latestRunId?: string | null;
  readonly latestRunRequestedAt?: string | null;
  readonly latestRunStartedAt?: string | null;
  readonly latestRunCompletedAt?: string | null;
  readonly latestRunBackgroundWake?: boolean;
  readonly activityRunStartedAt?: string | null;
  readonly latestUserMessageAt?: string | null;
  readonly latestUserAuthoredMessageAt?: string | null;
  readonly lastError?: string | null;
  readonly pendingRuntimeRequest?: PendingRuntimeRequestSummary | null;
  readonly pendingBackgroundTasks?: ReadonlyArray<PendingBackgroundTask>;
  readonly runningSubagentCount?: number;
  readonly latestVisibleMessage?: LatestMessageSummary | null;
  readonly itemCount?: number;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly archivedAt?: string | null;
  readonly settledAt?: string | null;
  readonly unsettledAt?: string | null;
  readonly pinnedAt?: string | null;
  readonly pinOrderKey?: string | null;
  readonly activeOrderKey?: string | null;
  readonly activeOrderAt?: string | null;
  readonly lastVisitedAt?: string | null;
  readonly deletedAt?: string | null;
  readonly snoozedUntil?: string | null;
  readonly snoozedAt?: string | null;
  readonly autoSettleDisabledAt?: string | null;
  readonly tags?: readonly string[];
}

export interface OlderSettledCount {
  readonly projectId: string;
  readonly count: number;
}

export interface OlderSettledThreadsInfo {
  readonly before: string;
  readonly asOfSequence: number;
  readonly counts: readonly OlderSettledCount[];
}

export interface PromptSuggestion {
  readonly runId: string;
  readonly text: string;
}

export type ThreadWorkspaceDestination =
  | { readonly type: "project"; readonly projectId: string }
  | { readonly type: "scratch" }
  | { readonly type: "directory"; readonly path: string }
  | { readonly type: "project-directory"; readonly path: string };

export interface ForceStopThreadResult {
  readonly outcome: "killed" | "released" | "releasing" | "shared";
  readonly sharedWithThreadIds: readonly string[];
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
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface ChatAttachmentInput {
  readonly id?: string;
  readonly name: string;
  readonly mimeType: string;
  readonly dataUrl?: string;
  readonly file?: Blob;
  readonly previewUrl?: string;
  readonly sizeBytes?: number;
}

export interface TurnItemAttachment {
  readonly id?: string;
  readonly type?: string;
  readonly name?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly path?: string;
  readonly url?: string;
  readonly dataUrl?: string;
  readonly source?: unknown;
}

export interface UserMessageTurnItem extends TurnItemBase {
  readonly type: "user_message";
  readonly messageId?: string;
  readonly text: string;
  readonly inputIntent?: string;
  readonly attachments?: ReadonlyArray<TurnItemAttachment>;
}

export interface AssistantMessageTurnItem extends TurnItemBase {
  readonly type: "assistant_message";
  readonly messageId?: string;
  readonly phase?: "commentary" | "partial_answer" | "final_answer" | string;
  readonly text: string;
  readonly streaming?: boolean;
  readonly attachments?: ReadonlyArray<TurnItemAttachment>;
}

export interface ReasoningTurnItem extends TurnItemBase {
  readonly type: "reasoning";
  readonly text: string;
  readonly textOmitted?: boolean;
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
  readonly options?: ReadonlyArray<{
    readonly label: string;
    readonly description?: string;
    readonly value?: string;
    readonly preview?: string;
  }>;
  readonly multiSelect?: boolean;
  readonly isMultiSelect?: boolean;
  readonly minSelections?: number;
  readonly allowCustomAnswer?: boolean;
  readonly initialAnswer?: string;
  readonly required?: boolean;
}

export interface UserInputRequestTurnItem extends TurnItemBase {
  readonly type: "user_input_request";
  readonly requestId: string;
  readonly questions: ReadonlyArray<UserInputQuestion>;
  readonly questionAnswer?: {
    readonly answers: Record<string, string | readonly string[]>;
    readonly attachmentsByQuestionId?: Record<string, readonly TurnItemAttachment[]>;
  };
  readonly responseMode?: "live" | "message" | string;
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

export interface CheckpointTurnItem extends TurnItemBase {
  readonly type: "checkpoint";
  readonly checkpointId: string;
  readonly scopeId: string;
  readonly files?: ReadonlyArray<{
    readonly path: string;
    readonly additions?: number;
    readonly deletions?: number;
  }>;
  readonly filesTotal?: {
    readonly count?: number;
    readonly additions?: number;
    readonly deletions?: number;
  };
}

export interface SubagentTurnItem extends TurnItemBase {
  readonly type: "subagent";
  readonly subagentId: string;
  readonly driver?: string;
  readonly providerInstanceId?: string;
  readonly childThreadId?: string | null;
  readonly prompt?: string;
  readonly progress?: string;
  readonly result?: string | null;
  readonly promptOmitted?: boolean;
  readonly resultOmitted?: boolean;
}

export interface HtmlRenderReference {
  readonly attachmentId: string;
  readonly title: string;
  readonly height: number;
  readonly heights?: ReadonlyArray<readonly [number, number]>;
  /** Optional inline HTML used by Demo Sandbox when no asset server is backing it. */
  readonly inlineHtml?: string;
}

export interface DynamicToolTurnItem extends TurnItemBase {
  readonly type: "dynamic_tool";
  readonly toolName?: string | null;
  readonly viewedImagePath?: string;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly outputOmitted?: boolean;
}

export interface CompactionTurnItem extends TurnItemBase {
  readonly type: "compaction";
  readonly summary?: string;
  readonly beforeTokenCount?: number;
  readonly afterTokenCount?: number;
}

export interface McpAppReference {
  readonly attachmentId: string;
  readonly server: string;
  readonly tool: string;
  readonly resourceUri: string;
  readonly prefersBorder?: boolean;
}

export interface SecretRequestField {
  readonly name: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly placeholder?: string;
}

export interface SecretRequestTurnItem extends TurnItemBase {
  readonly type: "secret_request";
  readonly label: string;
  readonly reason: string;
  readonly secretStatus: string;
  readonly pageUrl?: string;
  readonly fields?: ReadonlyArray<SecretRequestField>;
}

export interface LinkRequestTurnItem extends TurnItemBase {
  readonly type: "link_request";
  readonly requestId?: string;
  readonly reason: string;
  readonly url?: string;
  readonly linkStatus: string;
  readonly failure?: string | null;
}

export interface HandoffRequestTurnItem extends TurnItemBase {
  readonly type: "handoff_request";
  readonly requestId?: string;
  readonly label?: string;
  readonly targetEnvironmentId?: string;
  readonly handoffStatus: string;
  readonly failure?: string | null;
}

export interface FeedbackRequestTurnItem extends TurnItemBase {
  readonly type: "feedback_request";
  readonly requestId?: string;
  readonly summary?: string;
  readonly reason?: string;
  readonly feedbackStatus?: string;
}

export interface RunInterruptRequestTurnItem extends TurnItemBase {
  readonly type: "run_interrupt_request";
  readonly reason?: string | null;
}

export interface RunInterruptResultTurnItem extends TurnItemBase {
  readonly type: "run_interrupt_result";
  readonly outcome?: string | null;
  readonly message?: string | null;
}

export interface NotificationTurnItem extends TurnItemBase {
  readonly type: "notification";
  readonly message?: string;
  readonly summary?: string;
  readonly level?: "info" | "warning" | "error";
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
  | CheckpointTurnItem
  | SubagentTurnItem
  | DynamicToolTurnItem
  | CompactionTurnItem
  | SecretRequestTurnItem
  | LinkRequestTurnItem
  | HandoffRequestTurnItem
  | FeedbackRequestTurnItem
  | RunInterruptRequestTurnItem
  | RunInterruptResultTurnItem
  | NotificationTurnItem
  | ErrorTurnItem
  | SystemNoticeTurnItem
  | UnknownTurnItem;

export interface ThreadMessageRecord {
  readonly id: string;
  readonly role: string;
  readonly text: string;
  readonly streaming?: boolean;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly attachments?: ReadonlyArray<TurnItemAttachment>;
  readonly delegatedCompletion?: unknown;
  readonly notification?: unknown;
  readonly context?: {
    readonly guest?: { readonly text?: string };
  };
}

export interface ThreadPlanRecord {
  readonly steps?: TodoListTurnItem["steps"];
  readonly id: string;
  readonly kind?: string;
  readonly status?: string;
  readonly runId?: string | null;
  readonly reportedByRunId?: string | null;
  readonly markdown?: string;
  readonly updatedAt?: string;
}

export interface ThreadRunRecord {
  readonly id: string;
  readonly threadId?: string;
  readonly ordinal: number;
  readonly status: ThreadRunStatus | "rolled_back";
  readonly userMessageId?: string | null;
  readonly activeAttemptId?: string | null;
  readonly queuePosition?: number | null;
  readonly queueHeld?: boolean;
  readonly explicitQueue?: boolean;
  readonly freshContext?: boolean;
  readonly outputSchema?: unknown;
  readonly requestedAt?: string | null;
  readonly startedAt?: string | null;
  readonly completedAt?: string | null;
  readonly workStartedAt?: string | null;
  readonly failure?: { readonly message?: string; readonly class?: string } | null;
  readonly error?: string | null;
}

export interface RuntimeRequestRecord {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly runId?: string | null;
  readonly createdAt?: string;
  readonly responseCapability?: {
    readonly type?: "live" | "message" | "not_resumable" | string;
    readonly supportsFeedback?: boolean;
  };
  readonly prompt?: string;
  readonly detail?: string;
  readonly reason?: string;
  readonly appName?: string;
  readonly options?: ReadonlyArray<{ readonly id?: string; readonly label?: string; readonly decision?: string }>;
}

export interface CheckpointRecord {
  readonly id: string;
  readonly scopeId?: string;
  readonly status?: string;
  readonly rollbackRequestId?: string | null;
  readonly rollbackFailure?: string | { readonly message?: string } | null;
  readonly rollbackUnrestored?: ReadonlyArray<unknown> | null;
}

export interface QueuedMessageView {
  readonly runId: string;
  readonly messageId: string | null;
  readonly text: string;
  readonly attachments: ReadonlyArray<TurnItemAttachment>;
  readonly queuePosition: number;
  readonly queueHeld: boolean;
  readonly startsOwnTurn: boolean;
}

export interface ThreadProjection {
  readonly providerContexts?: readonly ProviderContext[];
  readonly thread: ThreadShell;
  readonly items: ReadonlyArray<TurnItem>;
  readonly rawTurnItems?: ReadonlyArray<TurnItem>;
  readonly runs?: ReadonlyArray<ThreadRunRecord>;
  readonly runtimeRequests?: ReadonlyArray<RuntimeRequestRecord>;
  readonly checkpoints?: ReadonlyArray<CheckpointRecord>;
  readonly messages?: ReadonlyArray<ThreadMessageRecord>;
  readonly plans?: ReadonlyArray<ThreadPlanRecord>;
  readonly updatedAt?: string;
}

export interface ShellSnapshot {
  readonly sequence: number;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly archivedThreads: ReadonlyArray<ThreadShell>;
  readonly olderSettled?: OlderSettledThreadsInfo | null;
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
  | { readonly kind: "provider-context"; readonly context: ProviderContext }
  | { readonly kind: "snapshot"; readonly projection: ThreadProjection }
  | { readonly kind: "item.upserted"; readonly item: TurnItem }
  | { readonly kind: "message.updated"; readonly message: ThreadMessageRecord }
  | { readonly kind: "plan.updated"; readonly plan: ThreadPlanRecord }
  | { readonly kind: "run.upserted"; readonly run: ThreadRunRecord }
  | { readonly kind: "runtime-request.upserted"; readonly request: RuntimeRequestRecord }
  | { readonly kind: "checkpoint.upserted"; readonly checkpoint: CheckpointRecord }
  | {
      readonly kind: "text-delta";
      readonly target: "message" | "turn-item" | "plan";
      readonly id: string;
      readonly mirrorItemId?: string;
      readonly chunk: string;
      readonly offset?: number;
      readonly done?: boolean;
      readonly updatedAt?: string;
      readonly mirrorUpdatedAt?: string;
    }
  | { readonly kind: "thread.updated"; readonly patch: Partial<ThreadShell> }
  | { readonly kind: "resync" };

export interface CommandOutputFrame {
  readonly kind: "replace" | "append";
  readonly text: string;
  readonly truncated: boolean;
  readonly running: boolean;
}

export interface ReviewCommentContextRecord {
  readonly version: 1;
  readonly contextId: string;
  readonly kind: "review-comment";
  readonly label: string;
  readonly sectionId: string;
  readonly sectionTitle: string;
  readonly filePath: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly rangeLabel: string;
  readonly text: string;
  readonly diff: string;
  readonly fenceLanguage?: string;
}

export interface ImageContextRecord {
  readonly version: 1;
  readonly contextId: string;
  readonly kind: "image";
  readonly label: string;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export type ComposerContextRecord = ReviewCommentContextRecord | ImageContextRecord;

export interface ComposerContextPayload {
  readonly version: 1;
  readonly records: ReadonlyArray<ComposerContextRecord>;
}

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

export interface ThreadTurnDiffRepository {
  readonly name: string;
  readonly repositoryPath: string;
  readonly relativePath: string;
  readonly diff: string;
}

export interface ThreadTurnDiff {
  readonly threadId: string;
  readonly fromTurnCount: number;
  readonly toTurnCount: number;
  readonly diff: string;
  readonly truncated?: boolean;
  readonly repositories?: ReadonlyArray<ThreadTurnDiffRepository>;
}

export interface DiffFileContentsInput {
  readonly cwd: string;
  readonly sourceKind: "working-tree" | "branch-range" | "commit";
  readonly changeType: "change" | "rename-pure" | "rename-changed" | "new" | "deleted";
  readonly baseRef?: string | null;
  readonly headRef?: string | null;
  readonly oldPath?: string | null;
  readonly newPath?: string | null;
}

export interface DiffFileContentsResult {
  readonly oldContents: string | null;
  readonly newContents: string | null;
}

export type GitStackedAction =
  | "commit"
  | "push"
  | "create_pr"
  | "commit_push"
  | "commit_push_pr";

export interface GitStackedActionOptions {
  readonly expectedBranch?: string;
  readonly featureBranch?: boolean;
  readonly filePaths?: ReadonlyArray<string>;
}

export interface GitStackedActionResult {
  readonly summary: string;
  readonly prUrl?: string;
  readonly commitSha?: string;
}

export interface OpenInEditorOptions {
  readonly reveal?: boolean;
  readonly line?: number;
  readonly column?: number;
}

export interface AttachTerminalOptions {
  readonly afterSequence?: number;
  readonly sessionGeneration?: number;
  readonly maxHistoryBytes?: number;
  readonly resume?: boolean;
}

export interface BranchCommitInfo {
  readonly sha: string;
  readonly subject: string;
  readonly committedAt: string;
}

export interface VcsStatusInfo {
  readonly rootPath?: string;
  readonly insertions?: number;
  readonly deletions?: number;
  readonly pr?: ThreadLinkedPullRequest | null;
  readonly isRepo: boolean;
  readonly branch: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly hasWorkingTreeChanges: boolean;
  readonly changedFilesCount: number;
}

export interface BranchRefInfo {
  readonly name: string;
  readonly current: boolean;
  readonly isRemote: boolean;
}

export interface ProjectFileEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: "file" | "directory";
  readonly size?: number;
}

export interface FilesystemBrowseEntry {
  readonly name: string;
  readonly fullPath: string;
}

export interface FilesystemBrowseResult {
  readonly parentPath: string;
  readonly entries: ReadonlyArray<FilesystemBrowseEntry>;
}

export interface ContentSearchMatch {
  readonly path: string;
  readonly line: number;
  readonly column?: number;
  readonly text: string;
}

export interface ThreadSearchHit {
  readonly threadId: string;
  readonly projectId?: string;
  readonly title: string;
  readonly snippet?: string;
  readonly branch?: string | null;
}

export interface PreviewSessionInfo {
  readonly threadId: string;
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly runtime?: "desktop" | "server";
  readonly headless?: boolean;
  readonly profileId?: string;
  readonly reveal?: boolean;
  readonly navStatusKind?: "Idle" | "Loading" | "Success" | "LoadFailed";
  readonly errorDescription?: string;
}

export type PreviewStreamEvent =
  | { readonly type: "opened" | "navigated" | "resized"; readonly snapshot: PreviewSessionInfo }
  | {
      readonly type: "failed";
      readonly threadId: string;
      readonly tabId: string;
      readonly url: string;
      readonly title: string;
      readonly code: number;
      readonly description: string;
      readonly canGoBack?: boolean;
      readonly canGoForward?: boolean;
    }
  | { readonly type: "closed"; readonly threadId: string; readonly tabId: string };

export interface TerminalSummaryInfo {
  readonly threadId: string;
  readonly terminalId: string;
  readonly label?: string;
  readonly status?: string;
  readonly hasRunningSubprocess?: boolean;
  readonly updatedAt?: string;
}

export type TerminalMetadataEvent =
  | { readonly type: "snapshot"; readonly terminals: ReadonlyArray<TerminalSummaryInfo> }
  | { readonly type: "upsert"; readonly terminal: TerminalSummaryInfo }
  | { readonly type: "remove"; readonly threadId: string; readonly terminalId: string };

export interface TerminalEvent {
  readonly type: "snapshot" | "restarted" | "output" | "exited" | "closed" | "error" | "cleared";
  readonly data?: string;
  readonly exitCode?: number;
  readonly message?: string;
  readonly sequence?: number;
  readonly sessionGeneration?: number;
}

export interface LaunchThreadOptions {
  readonly projectId: string;
  readonly title: string;
  readonly initialPrompt?: string;
  readonly worktree?: boolean;
  readonly baseRef?: string;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
  readonly interactionMode?: "default" | "plan";
  readonly group?: ThreadGroup;
}

export type AssetResourceRequest =
  | {
      readonly _tag: "attachment";
      readonly attachmentId: string;
      readonly fileName?: string;
      readonly mimeType?: string;
      readonly disposition?: "inline" | "attachment";
      readonly renderIntent?: "mcp-app";
      readonly mcpAppDocumentId?: string;
    }
  | {
      readonly _tag: "media-file";
      readonly threadId: string;
      readonly path: string;
    }
  | {
      readonly _tag: "workspace-file";
      readonly threadId: string;
      readonly path: string;
    }
  | {
      readonly _tag: "tool-output-image";
      readonly threadId: string;
      readonly itemId: string;
      readonly index: number;
    };

export interface BackendAdapter extends DetailsBackend {
  readonly mode: "desktop" | "remote" | "demo";
  readonly label: string;
  readonly httpBaseUrl?: string;
  connect(): Promise<void>;
  disconnect(): void;
  subscribeUsage?(onUpdate: (providers: readonly UsageProvider[]) => void): () => void;
  subscribeServerConfig?(onUpdate: (config: ServerConfigSnapshot) => void): () => void;
  getUsageSummary?(days: number): Promise<UsageSummary>;
  refreshUsage?(fresh: boolean): Promise<void>;
  getServerConfig(refresh?: boolean): Promise<ServerConfigSnapshot>;
  refreshProviderWorkspace?(
    instanceId: string,
    cwd: string,
    options?: { readonly fresh?: boolean },
  ): Promise<ReadonlyArray<ServerProviderInfo> | null>;
  updateServerSettings?(patch: Record<string, unknown>): Promise<void>;
  subscribeShell(onEvent: (event: ShellEvent) => void): () => void;
  subscribeThread(threadId: string, onEvent: (event: ThreadStreamEvent) => void): () => void;
  getTurnItem(threadId: string, itemId: string): Promise<TurnItem | null>;
  subscribeCommandOutput(
    threadId: string,
    itemId: string,
    onFrame: (frame: CommandOutputFrame) => void,
  ): () => void;
  createAssetUrl(resource: AssetResourceRequest): Promise<string | null>;
  sendMessage(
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
  ): Promise<void>;
  stopThread(threadId: string, activeRunId?: string | null): Promise<void>;
  snoozeThread?(threadId: string, snoozedUntil: string): Promise<void>;
  unsnoozeThread?(threadId: string): Promise<void>;
  setAutoSettle?(threadId: string, enabled: boolean): Promise<void>;
  setThreadTag?(threadId: string, tag: string, tagged: boolean): Promise<void>;
  reorderQueuedRun?(threadId: string, runId: string, beforeRunId: string | null): Promise<void>;
  stopSubagent?(threadId: string, runId: string, subagentId: string): Promise<void>;
  forceStopThread?(threadId: string, runId?: string): Promise<ForceStopThreadResult>;
  getOlderSettledThreads?(input: {
    readonly before: { readonly settledAt: string; readonly threadId?: string };
    readonly projectIds?: readonly string[];
    readonly limit: number;
  }): Promise<{
    readonly threads: readonly ThreadShell[];
    readonly counts: readonly OlderSettledCount[];
  }>;
  subscribePromptSuggestion?(
    threadId: string,
    onSuggestion: (suggestion: PromptSuggestion | null) => void,
  ): () => void;
  moveThreadWorkspace?(
    threadId: string,
    target: ThreadWorkspaceDestination,
  ): Promise<{ readonly projectId: string; readonly cwd: string }>;
  createProjectFromThread?(threadId: string): Promise<{ readonly projectId: string }>;
  promoteQueuedMessage?(threadId: string, queuedRunId: string, targetRunId: string): Promise<void>;
  startQueuedRun?(threadId: string, runId: string): Promise<void>;
  editQueuedRun?(
    threadId: string,
    runId: string,
    text: string,
    options?: {
      readonly messageId?: string | null;
      readonly attachments?: ReadonlyArray<TurnItemAttachment | ChatAttachmentInput>;
    },
  ): Promise<void>;
  cancelQueuedRun?(threadId: string, runId: string): Promise<void>;
  resumeQueue?(threadId: string): Promise<void>;
  dismissUserInput?(threadId: string, requestId: string): Promise<void>;
  respondToRequest(
    threadId: string,
    requestId: string,
    decision: ApprovalDecision,
    feedback?: string,
    answers?: Record<string, string | ReadonlyArray<string>>,
    filesByQuestion?: Record<string, readonly ChatAttachmentInput[]>,
  ): Promise<void>;
  answerSecretRequest(
    threadId: string,
    turnItemId: string,
    answer:
      | { readonly type: "save"; readonly secret: string }
      | { readonly type: "save"; readonly values: Record<string, string> }
      | { readonly type: "decline" },
  ): Promise<void>;
  storePastedSecret?(threadId: string, value: string): Promise<{ readonly file: string }>;
  uploadFeedback?(threadId: string, reason?: string): Promise<{ readonly feedbackId: string }>;
  launchThread(options: LaunchThreadOptions): Promise<string>;
  forkThread(
    threadId: string,
    title?: string,
    options?: { readonly sideChat?: boolean },
  ): Promise<string | null>;
  getThreadFamily?(threadId: string): Promise<ReadonlyArray<ThreadShell>>;
  deleteThread(threadId: string): Promise<void>;
  rollbackCheckpoint(
    threadId: string,
    scopeId: string,
    checkpointId: string,
    restoreFiles?: boolean,
  ): Promise<string | void>;
  searchThreads(query: string): Promise<ReadonlyArray<ThreadSearchHit>>;
  addProject(workspaceRoot: string, title?: string): Promise<string | void>;
  createNewProject(name: string): Promise<string | void>;
  ensureScratchProject?(): Promise<string>;
  updateProjectScripts?(projectId: string, scripts: ReadonlyArray<ProjectScript>): Promise<void>;
  transcribeVoice?(pcm16k: Float32Array): Promise<string>;
  updateThread(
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
  ): Promise<void>;
  getDiffPreview(
    cwd: string,
    options?: { readonly sourceKind?: "working-tree" | "branch-range"; readonly commitSha?: string; readonly threadId?: string },
  ): Promise<DiffPreviewData>;
  getTurnDiff?(
    threadId: string,
    fromTurnCount: number,
    toTurnCount: number,
    ignoreWhitespace?: boolean,
  ): Promise<ThreadTurnDiff>;
  getFullThreadDiff?(
    threadId: string,
    toTurnCount: number,
    ignoreWhitespace?: boolean,
  ): Promise<ThreadTurnDiff>;
  getDiffFileContents?(input: DiffFileContentsInput): Promise<DiffFileContentsResult>;
  getBranchCommits(cwd: string): Promise<ReadonlyArray<BranchCommitInfo>>;
  getVcsStatus(cwd: string): Promise<VcsStatusInfo>;
  listBranches(cwd: string, query?: string): Promise<ReadonlyArray<BranchRefInfo>>;
  switchBranch(cwd: string, refName: string): Promise<void>;
  createBranch(cwd: string, refName: string): Promise<void>;
  gitPull(cwd: string): Promise<void>;
  gitRunAction(
    cwd: string,
    action: GitStackedAction,
    commitMessage?: string,
    threadId?: string,
    options?: GitStackedActionOptions,
  ): Promise<string | void>;
  gitRunStackedAction?(
    cwd: string,
    action: GitStackedAction,
    commitMessage?: string,
    threadId?: string,
    options?: GitStackedActionOptions,
  ): Promise<GitStackedActionResult | void>;
  listFiles(cwd: string, query?: string): Promise<ReadonlyArray<ProjectFileEntry>>;
  browseFilesystem?(partialPath: string, cwd?: string): Promise<FilesystemBrowseResult>;
  searchContents(cwd: string, query: string): Promise<ReadonlyArray<ContentSearchMatch>>;
  readFile(cwd: string, relativePath: string): Promise<string>;
  openInEditor(targetPath: string, editor?: string, options?: OpenInEditorOptions): Promise<void>;
  listPreviewSessions(threadId: string): Promise<ReadonlyArray<PreviewSessionInfo>>;
  openPreviewSession(threadId: string, url?: string): Promise<PreviewSessionInfo | null>;
  closePreviewSession(threadId: string, tabId: string): Promise<void>;
  reportPreviewStatus?(
    threadId: string,
    tabId: string,
    navStatus: DesktopPreviewNavStatus,
    canGoBack: boolean,
    canGoForward: boolean,
  ): Promise<void>;
  subscribePreviewEvents?(onEvent: (event: PreviewStreamEvent) => void): () => void;
  subscribeTerminalMetadata?(onEvent: (event: TerminalMetadataEvent) => void): () => void;
  attachTerminal(
    threadId: string,
    cwd: string,
    cols: number,
    rows: number,
    onEvent: (event: TerminalEvent) => void,
    terminalId?: string,
    options?: AttachTerminalOptions,
  ): () => void;
  writeTerminal(threadId: string, data: string, terminalId?: string): Promise<void>;
  resizeTerminal(threadId: string, cols: number, rows: number, terminalId?: string): Promise<void>;
  clearTerminal(threadId: string, terminalId?: string): Promise<void>;
  closeTerminal(threadId: string, terminalId?: string): Promise<void>;
}
