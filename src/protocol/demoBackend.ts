import { deriveTitleSeed } from "./t3Connection";
import { periodKeys, usageRange, type UsageSummary } from "./usage";
import {
  ORCHESTRATION_PROTOCOL_VERSION,
  type AssetResourceRequest,
  type ApprovalDecision,
  type AttachTerminalOptions,
  type BackendAdapter,
  type BranchCommitInfo,
  type BranchRefInfo,
  type ChatAttachmentInput,
  type CommandOutputFrame,
  type ComposerContextPayload,
  type ContentSearchMatch,
  type DiffFileContentsInput,
  type DiffFileContentsResult,
  type DiffPreviewData,
  type ForceStopThreadResult,
  type GitStackedAction,
  type GitStackedActionOptions,
  type GitStackedActionResult,
  type LaunchThreadOptions,
  type ModelSelection,
  type OlderSettledCount,
  type OpenInEditorOptions,
  type PreviewSessionInfo,
  type DesktopPreviewNavStatus,
  type FilesystemBrowseResult,
  type PreviewStreamEvent,
  type PromptSuggestion,
  type TerminalMetadataEvent,
  type TerminalSummaryInfo,
  type ProjectFileEntry,
  type ProjectScript,
  type ProjectShell,
  type RuntimeMode,
  type ServerConfigSnapshot,
  type ShellEvent,
  type TerminalEvent,
  type ThreadGroup,
  type ThreadMessageRecord,
  type ThreadRunRecord,
  type ThreadSearchHit,
  type ThreadShell,
  type ThreadStreamEvent,
  type ThreadTurnDiff,
  type ThreadWorkspaceDestination,
  type TurnItem,
  type VcsStatusInfo,
} from "./types";

const NOW = Date.now();
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

const DEMO_PROJECTS: ProjectShell[] = [
  {
    id: "proj-vi3code",
    title: "vi3code",
    workspaceRoot: "/home/dev/projects/vi3code",
    defaultThreadEnvMode: "worktree",
    scripts: [
      { id: "scr-dev", name: "Dev server", command: "pnpm dev", icon: "play", runOnWorktreeCreate: false },
      { id: "scr-test", name: "Run tests", command: "pnpm test", icon: "test", runOnWorktreeCreate: false },
    ],
    createdAt: minsAgo(600),
    updatedAt: minsAgo(1),
  },
  {
    id: "proj-gateway",
    title: "edge-gateway",
    workspaceRoot: "/home/dev/projects/edge-gateway",
    defaultThreadEnvMode: "worktree",
    createdAt: minsAgo(1440),
    updatedAt: minsAgo(4),
  },
  {
    id: "proj-billing",
    title: "billing-core",
    workspaceRoot: "/home/dev/projects/billing-core",
    defaultThreadEnvMode: "local",
    createdAt: minsAgo(2880),
    updatedAt: minsAgo(42),
  },
];

const DEMO_LATENCY_CHART_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 14px 16px; background: #131722; color: #d8dee9; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; }
  .title { font-size: 13px; font-weight: 700; color: #7aa2f7; }
  .sub { font-size: 11px; color: #9aa5ce; }
  svg { width: 100%; height: auto; display: block; }
  .legend { display: flex; gap: 16px; margin-top: 8px; font-size: 11px; color: #9aa5ce; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 99px; margin-right: 6px; }
</style>
</head>
<body>
  <div class="head">
    <div class="title">Redis Token-Bucket p99 Latency (ms) — Fixed Window vs Atomic Lua</div>
    <div class="sub">64 concurrent workers · 2x burst</div>
  </div>
  <svg viewBox="0 0 640 190">
    <line x1="48" y1="20" x2="48" y2="155" stroke="#252c3d" />
    <line x1="48" y1="155" x2="620" y2="155" stroke="#252c3d" />
    <line x1="48" y1="110" x2="620" y2="110" stroke="#252c3d" stroke-dasharray="3 3" />
    <line x1="48" y1="65" x2="620" y2="65" stroke="#252c3d" stroke-dasharray="3 3" />
    <text x="12" y="158" fill="#565f89" font-size="10">0ms</text>
    <text x="12" y="113" fill="#565f89" font-size="10">5ms</text>
    <text x="8" y="68" fill="#565f89" font-size="10">10ms</text>
    <text x="8" y="25" fill="#565f89" font-size="10">15ms</text>
    <polyline fill="none" stroke="#f7768e" stroke-width="2.5" points="60,132 160,118 260,82 360,34 460,46 560,29 610,38" />
    <polyline fill="none" stroke="#9ece6a" stroke-width="2.5" points="60,145 160,142 260,139 360,133 460,135 560,131 610,132" />
    <text x="54" y="174" fill="#565f89" font-size="10">10k rps</text>
    <text x="242" y="174" fill="#565f89" font-size="10">30k rps</text>
    <text x="442" y="174" fill="#565f89" font-size="10">50k rps</text>
    <text x="575" y="174" fill="#565f89" font-size="10">65k rps</text>
  </svg>
  <div class="legend">
    <span><i class="dot" style="background:#f7768e"></i>Fixed Window (p99: 13.8ms)</span>
    <span><i class="dot" style="background:#9ece6a"></i>Atomic Lua Token Bucket (p99: 2.4ms)</span>
  </div>
</body>
</html>`;

const INITIAL_THREADS: ThreadShell[] = [
  {
    id: "thr-vim-engine",
    projectId: "proj-vi3code",
    title: "Modal Vim keybinding engine & Which-Key overlay",
    providerInstanceId: "antigravity",
    modelSelection: {
      instanceId: "antigravity",
      model: "gemini-4-neon",
      options: { thought_level: "high" },
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feat/vim-key-engine",
    worktreePath: "/home/dev/.t3/worktrees/vi3code-vim-engine",
    linkedPullRequest: { number: 42, title: "feat: modal vim key engine", state: "open", url: "https://github.com/MBA380/vi3code/pull/42" },
    issues: [{ displayKey: "VI-18", title: "Modal Vim keybinding engine" }],
    status: "running",
    activeRunId: "run-vim-2",
    latestRunId: "run-vim-2",
    runningSubagentCount: 1,
    pendingBackgroundTasks: [
      {
        id: "bg-vitest-1",
        kind: "subagent",
        label: "Test runner",
        title: "Running keyEngine Vitest suite",
        startedAt: minsAgo(2),
        childThreadId: "thr-sub-tests",
      },
    ],
    pinnedAt: minsAgo(120),
    createdAt: minsAgo(35),
    updatedAt: minsAgo(1),
    latestVisibleMessage: {
      id: "m-vim-3",
      role: "assistant",
      text: "Implemented counted motions (5j/10k), Ctrl+w split navigation, and Space Which-Key popup. Running vitest suite now...",
      updatedAt: minsAgo(1),
    },
    tags: ["vim", "ux"],
  },
  {
    id: "thr-rate-limit",
    projectId: "proj-gateway",
    title: "Token-bucket Redis limiter with sliding bursts",
    providerInstanceId: "codex",
    modelSelection: {
      instanceId: "codex",
      model: "gpt-6.3-astra",
      options: { reasoningEffort: "medium" },
    },
    runtimeMode: "auto-accept-edits",
    interactionMode: "default",
    branch: "fix/redis-rate-limiter",
    worktreePath: "/home/dev/.t3/worktrees/edge-gateway-limiter",
    status: "waiting",
    activeRunId: "run-rl-1",
    latestRunId: "run-rl-1",
    pendingRuntimeRequest: {
      id: "req-approve-bench",
      kind: "approval",
      blocking: true,
      createdAt: minsAgo(2),
    },
    pinnedAt: minsAgo(90),
    createdAt: minsAgo(52),
    updatedAt: minsAgo(2),
    latestVisibleMessage: {
      id: "m-rl-2",
      role: "assistant",
      text: "Ready to run load-test benchmark against local Redis container (port 6380). Awaiting command approval.",
      updatedAt: minsAgo(2),
    },
    tags: ["perf"],
  },
  {
    id: "thr-ws-protocol",
    projectId: "proj-vi3code",
    title: "Orchestration Protocol v2 native WebSocket RPC",
    providerInstanceId: "antigravity",
    modelSelection: { instanceId: "antigravity", model: "gemini-helium" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feat/rpc-v2-client",
    worktreePath: "/home/dev/.t3/worktrees/vi3code-rpc-v2",
    group: {
      id: "grp_protocol_v2",
      name: "Protocol v2 & Tracing",
      icon: { kind: "lucide", name: "layers", color: "violet" },
    },
    status: "idle",
    latestRunId: "run-rpc-1",
    latestRunCompletedAt: minsAgo(6),
    createdAt: minsAgo(95),
    updatedAt: minsAgo(6),
    latestVisibleMessage: {
      id: "m-rpc-2",
      role: "assistant",
      text: "Zero-dependency Effect RPC JSON client wired up with Ack windowing, Ping heartbeats, and desktopBridge auto-bootstrap.",
      updatedAt: minsAgo(6),
    },
  },
  {
    id: "thr-otel-spans",
    projectId: "proj-gateway",
    title: "Propagate W3C traceparent across gRPC proxies",
    providerInstanceId: "claudeAgent",
    modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
    runtimeMode: "full-access",
    interactionMode: "plan",
    branch: "feat/otel-traceparent",
    worktreePath: "/home/dev/.t3/worktrees/edge-gateway-otel",
    group: {
      id: "grp_protocol_v2",
      name: "Protocol v2 & Tracing",
      icon: { kind: "lucide", name: "layers", color: "violet" },
    },
    status: "waiting",
    pendingRuntimeRequest: {
      id: "req-otel-q",
      kind: "user_input",
      blocking: true,
      createdAt: minsAgo(5),
    },
    latestRunId: "run-otel-1",
    latestRunCompletedAt: minsAgo(18),
    createdAt: minsAgo(180),
    updatedAt: minsAgo(5),
    latestVisibleMessage: {
      id: "m-otel-2",
      role: "assistant",
      text: "Drafted 4-step rollout plan and asked which sampling strategy to configure in production.",
      updatedAt: minsAgo(5),
    },
  },
  {
    id: "thr-stripe-idemp",
    projectId: "proj-billing",
    title: "Idempotency keys for invoice finalization retries",
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-6.3-astra" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "fix/invoice-idempotency",
    worktreePath: null,
    status: "idle",
    settledAt: minsAgo(40),
    lastVisitedAt: minsAgo(40),
    createdAt: minsAgo(310),
    updatedAt: minsAgo(40),
    latestVisibleMessage: {
      id: "m-bill-2",
      role: "assistant",
      text: "Added deterministic SHA-256 idempotency key per billing period and verified duplicate webhook replay tests pass.",
      updatedAt: minsAgo(40),
    },
  },
  {
    id: "thr-sub-audit",
    projectId: "proj-vi3code",
    title: "Bug audit of vi3code protocol & Vim focus",
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-6.3-astra" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feat/vim-key-engine",
    worktreePath: "/home/dev/.t3/worktrees/vi3code-vim-engine",
    lineage: {
      rootThreadId: "thr-vim-engine",
      parentThreadId: "thr-vim-engine",
      relationshipToParent: "subagent",
    },
    status: "running",
    latestRunCompletedAt: minsAgo(5),
    createdAt: minsAgo(12),
    updatedAt: minsAgo(5),
    latestVisibleMessage: {
      id: "m-sub-audit-1",
      role: "assistant",
      text: "Verified 39/39 upstream RPC contracts and confirmed zero streaming delta drift.",
      updatedAt: minsAgo(5),
    },
  },
  {
    id: "thr-sub-tests",
    projectId: "proj-vi3code",
    title: "Implement Vim keybinding unit tests",
    providerInstanceId: "antigravity",
    modelSelection: { instanceId: "antigravity", model: "gemini-helium" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feat/vim-key-engine",
    worktreePath: "/home/dev/.t3/worktrees/vi3code-vim-engine",
    lineage: {
      rootThreadId: "thr-vim-engine",
      parentThreadId: "thr-vim-engine",
      relationshipToParent: "subagent",
    },
    status: "running",
    latestRunCompletedAt: minsAgo(9),
    createdAt: minsAgo(15),
    updatedAt: minsAgo(9),
    latestVisibleMessage: {
      id: "m-sub-tests-1",
      role: "assistant",
      text: "Added 193 unit tests covering counted motions, leader hints, and Ex commands.",
      updatedAt: minsAgo(9),
    },
  },
  {
    id: "thr-side-vim-notes",
    projectId: "proj-vi3code",
    title: "Keybinding design & niri ergonomics",
    providerInstanceId: "antigravity",
    modelSelection: { instanceId: "antigravity", model: "gemini-4-neon" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feat/vim-key-engine",
    worktreePath: "/home/dev/.t3/worktrees/vi3code-vim-engine",
    lineage: {
      rootThreadId: "thr-vim-engine",
      parentThreadId: "thr-vim-engine",
      relationshipToParent: "fork",
      sideChat: true,
    },
    status: "completed",
    latestRunCompletedAt: minsAgo(7),
    createdAt: minsAgo(11),
    updatedAt: minsAgo(7),
    latestVisibleMessage: {
      id: "m-side-1",
      role: "assistant",
      text: "Confirmed narrow overlay drawers at < 960px and centered 760px transcript reading column.",
      updatedAt: minsAgo(7),
    },
  },
];

const INITIAL_ITEMS: Record<string, TurnItem[]> = {
  "thr-sub-audit": [
    {
      id: "item-sa-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Audit the protocol v2 client and Vim focus handling against upstream contracts.",
      updatedAt: minsAgo(12),
    },
    {
      id: "item-sa-2",
      type: "assistant_message",
      ordinal: 2,
      status: "completed",
      text: "All **39 upstream RPC methods** match `pingdotgg/t3code` `main`. Verified streaming Git actions, persisted image attachments, and nested fold handling.",
      updatedAt: minsAgo(5),
    },
  ],
  "thr-sub-tests": [
    {
      id: "item-st-1",
      type: "assistant_message",
      ordinal: 1,
      status: "completed",
      text: "Implemented 193 passing Vitest specs for `keyEngine.ts` and `commands.ts`.",
      updatedAt: minsAgo(9),
    },
  ],
  "thr-side-vim-notes": [
    {
      id: "item-sc-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "How should narrow tiling WM layouts behave when sidebars open?",
      updatedAt: minsAgo(11),
    },
    {
      id: "item-sc-2",
      type: "assistant_message",
      ordinal: 2,
      status: "completed",
      text: "Below 960px, Sidebar and Inspector become mutually exclusive overlay drawers so the conversation pane always keeps 100% width; above 1120px, the transcript centers at `760px` alongside the Thread Context Rail.",
      updatedAt: minsAgo(7),
    },
  ],
  "thr-vim-engine": [
    {
      id: "item-v-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Build a rock-solid Vim keybinding engine with counted motions (`5j`, `10k`), `Ctrl+w` split navigation, `Space` Which-Key leader menu, embedded browser (`gb`), and inline diagram/chart rendering.",
      updatedAt: minsAgo(14),
    },
    {
      id: "item-v-2",
      type: "reasoning",
      ordinal: 2,
      status: "completed",
      title: "Designing conflict-free modal state machine",
      text: "1. Separate NORMAL / INSERT / COMMAND / SEARCH modes explicitly.\n2. Support numeric count accumulation (1-9, then 0-9) before vertical motions.\n3. Wire html_render frames + Mermaid SVG diagrams directly inside chat view.\n4. Use desktopBridge.preview <webview> inside T3 Code Desktop with browser iframe fallback.",
      streaming: false,
      updatedAt: minsAgo(13),
    },
    {
      id: "item-v-3",
      type: "file_change",
      ordinal: 3,
      status: "completed",
      fileName: "src/vim/keyEngine.ts",
      operation: "create",
      additions: 248,
      deletions: 0,
      diffStr: `@@ -0,0 +1,16 @@
+export function processNormalKey(
+  state: KeyEngineState,
+  event: KeyEventLike,
+  activePane: PaneId,
+): { state: KeyEngineState; action: VimAction | null; consumed: boolean } {
+  if (event.key === "Escape" || (event.ctrlKey && event.key === "[")) {
+    return { state: INITIAL_KEY_ENGINE_STATE, action: { type: "mode.normal" }, consumed: true };
+  }
+  if (event.ctrlKey && ["h", "j", "k", "l"].includes(event.key)) {
+    return focus(event.key);
+  }`,
      updatedAt: minsAgo(8),
    },
    {
      id: "item-v-4",
      type: "command_execution",
      ordinal: 4,
      status: "completed",
      description: "Run Vim keybinding state-machine unit tests",
      input: "pnpm test src/vim/keyEngine.test.ts",
      exitCode: 0,
      output: ` ✓ src/vim/keyEngine.test.ts (153 tests) 28ms
 ✓ src/protocol/rpcClient.test.ts (2 tests) 7ms
 ✓ src/protocol/t3Connection.test.ts (1 test) 12ms

 Test Files  3 passed (3)
      Tests  156 passed (156)`,
      updatedAt: minsAgo(4),
    },
    {
      id: "item-v-4b",
      type: "checkpoint",
      ordinal: 5,
      status: "completed",
      checkpointId: "chk-vim-1",
      scopeId: "scope-main",
      files: [
        { path: "src/vim/keyEngine.ts", additions: 248, deletions: 0 },
        { path: "src/vim/commands.ts", additions: 132, deletions: 0 },
      ],
      filesTotal: { count: 2, additions: 380, deletions: 0 },
      updatedAt: minsAgo(3),
    },
    {
      id: "item-v-5",
      type: "assistant_message",
      ordinal: 6,
      status: "completed",
      text: `The modal Vim engine and full T3 Code protocol layer are live with **156 passing unit tests**.

\`\`\`mermaid
flowchart LR
  Desktop["T3 Code Desktop / Server"] <-->|"Effect-RPC /ws v2"| Client["vi3code Protocol Layer"]
  Client --> Sidebar["Orca Worktree Sidebar"]
  Client --> Panes["Split Thread Panes (P1 / P2)"]
  Client --> Inspector["Diff · Files · Browser · Terminal"]
\`\`\`

### Try It Now
- Press **\`Ctrl+w v\`** or **\`Space v\`** for side-by-side split worktrees.
- Press **\`gb\`** (or **\`Space b\`**) to open the embedded Browser, **\`gd\`** for Git/Diff, **\`gf\`** for Files & Ripgrep, or **\`gt\`** for multi-tab PTY Terminal.`,
      streaming: false,
      updatedAt: minsAgo(1),
    },
  ],
  "thr-rate-limit": [
    {
      id: "item-r-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Replace the fixed-window Redis counter with an atomic Lua token-bucket script and plot p99 latency.",
      updatedAt: minsAgo(25),
    },
    {
      id: "item-r-2",
      type: "file_change",
      ordinal: 2,
      status: "completed",
      fileName: "internal/ratelimit/bucket.lua",
      operation: "edit",
      additions: 34,
      deletions: 19,
      diffStr: `@@ -1,6 +1,14 @@
-local current = redis.call("INCR", KEYS[1])
-return current <= tonumber(ARGV[2])
+-- Atomic Token Bucket with burst allowance
+local state = redis.call("HMGET", KEYS[1], "tokens", "ts")
+local tokens = math.min(burst, (tonumber(state[1]) or burst) + elapsed * rate)
+if tokens < 1 then return {0, 0} end
+redis.call("HSET", KEYS[1], "tokens", tokens - 1, "ts", now_ms)
+return {1, math.floor(tokens - 1)}`,
      updatedAt: minsAgo(10),
    },
    {
      id: "item-r-chart",
      type: "dynamic_tool",
      ordinal: 3,
      status: "completed",
      toolName: "html_render",
      title: "Redis Token-Bucket p99 Latency Chart",
      output: {
        attachmentId: "demo-chart-latency",
        title: "Redis Token-Bucket p99 Latency (ms)",
        height: 270,
        inlineHtml: DEMO_LATENCY_CHART_HTML,
      },
      updatedAt: minsAgo(4),
    },
    {
      id: "item-r-3",
      type: "approval_request",
      ordinal: 4,
      status: "waiting",
      requestId: "req-approve-bench",
      requestKind: "command",
      title: "Run Redis burst benchmark",
      prompt: "docker compose -f bench/redis.yml up -d && go test -bench=BenchmarkTokenBucket -benchmem ./internal/ratelimit/...",
      reason: "Verifies zero burst overshoots under 64 concurrent goroutines against Redis 7.4.",
      updatedAt: minsAgo(2),
    },
  ],
  "thr-ws-protocol": [
    {
      id: "item-w-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Wire up T3 Code's Orchestration Protocol v2 over `/ws` without maintaining a fork.",
      updatedAt: minsAgo(40),
    },
    {
      id: "item-w-sub",
      type: "subagent",
      ordinal: 2,
      status: "completed",
      subagentId: "sub-vim-1",
      driver: "codex",
      providerInstanceId: "codex",
      childThreadId: "thr-vim-engine",
      prompt: "Implement Vim modal key engine and 153 unit tests",
      result: "Implemented src/vim/types.ts, keyEngine.ts, commands.ts, and 153 passing tests.",
      updatedAt: minsAgo(12),
    },
    {
      id: "item-w-2",
      type: "assistant_message",
      ordinal: 3,
      status: "completed",
      text: `Connected cleanly to T3 Code's **Orchestration Protocol v2** using a zero-dependency Effect-RPC v4 WebSocket client.`,
      streaming: false,
      updatedAt: minsAgo(6),
    },
  ],
  "thr-otel-spans": [
    {
      id: "item-o-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Plan how to propagate W3C `traceparent` headers from our Envoy edge proxy into all downstream Go gRPC services.",
      updatedAt: minsAgo(30),
    },
    {
      id: "item-o-2",
      type: "proposed_plan",
      ordinal: 2,
      status: "completed",
      planId: "plan-otel-1",
      markdown: `## Rollout Plan: W3C \`traceparent\` Propagation
1. **Envoy Ingress**: Enable \`opentelemetry\` HTTP tracer with \`W3CTraceContext\` propagator.
2. **Go gRPC Interceptor**: Register \`otelgrpc.NewServerHandler()\` & \`otelgrpc.NewClientHandler()\` in \`pkg/rpc/middleware.go\`.
3. **Structured Logs**: Attach \`trace_id\` and \`span_id\` fields via \`slog\` context handler.
4. **Canary Verification**: Assert 99.9% parent-child span linkage in Jaeger over 15m staging replay.`,
      streaming: false,
      updatedAt: minsAgo(18),
    },
    {
      id: "item-o-3",
      type: "user_input_request",
      ordinal: 3,
      status: "waiting",
      requestId: "req-otel-q",
      questions: [
        {
          id: "sampling",
          header: "Sampling",
          question: "Which production trace sampling rate should Envoy use?",
          options: [
            { label: "10% head + 100% errors (Recommended)", description: "Low overhead while keeping every failure trace." },
            { label: "100% tail-sampled", description: "Higher collector RAM, full visibility." },
            { label: "1% head-sampled", description: "Minimal ingestion cost." },
          ],
        },
      ],
      updatedAt: minsAgo(5),
    },
  ],
  "thr-stripe-idemp": [
    {
      id: "item-b-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Ensure invoice finalization retries never double-charge on Stripe webhook timeouts.",
      updatedAt: minsAgo(60),
    },
    {
      id: "item-b-2",
      type: "assistant_message",
      ordinal: 2,
      status: "completed",
      text: "Added deterministic `SHA-256(org_id:invoice_id:attempt_window)` idempotency headers to `StripeClient.finalizeInvoice` and verified duplicate webhook replay tests pass.",
      streaming: false,
      updatedAt: minsAgo(40),
    },
  ],
};

const DEMO_DIFFS: Record<string, DiffPreviewData> = {
  "/home/dev/.t3/worktrees/vi3code-vim-engine": {
    title: "feat/vim-key-engine vs main",
    baseRef: "main",
    headRef: "feat/vim-key-engine",
    files: [
      { path: "src/vim/keyEngine.ts", changeType: "new", additions: 248, deletions: 0 },
      { path: "src/vim/commands.ts", changeType: "new", additions: 132, deletions: 0 },
      { path: "src/components/BrowserPane.tsx", changeType: "new", additions: 210, deletions: 0 },
      { path: "src/components/StatusLine.tsx", changeType: "change", additions: 51, deletions: 8 },
    ],
    diff: `diff --git a/src/vim/keyEngine.ts b/src/vim/keyEngine.ts
new file mode 100644
--- /dev/null
+++ b/src/vim/keyEngine.ts
@@ -0,0 +1,18 @@
+import type { KeyEngineState, KeyEventLike, PaneId, VimAction } from "./types";
+
+export function processNormalKey(
+  state: KeyEngineState,
+  event: KeyEventLike,
+  activePane: PaneId,
+) {
+  if (event.key === "Escape" || (event.ctrlKey && event.key === "[")) {
+    return { state: INITIAL_KEY_ENGINE_STATE, action: { type: "mode.normal" }, consumed: true };
+  }
+}
diff --git a/src/components/StatusLine.tsx b/src/components/StatusLine.tsx
--- a/src/components/StatusLine.tsx
+++ b/src/components/StatusLine.tsx
@@ -12,4 +12,8 @@
-  <div className="h-7 bg-zinc-900 px-3 flex items-center text-xs">
+  <footer className="h-7 bg-[var(--bg-status)] border-t border-[var(--border)] flex items-center text-xs font-mono">
+    <span className={modeBadgeClass(mode)}>{mode}</span>
+    {branch && <span className="px-2 text-[var(--accent)]">⎇ {branch}</span>}
+  </footer>`,
  },
  "/home/dev/.t3/worktrees/edge-gateway-limiter": {
    title: "fix/redis-rate-limiter vs main",
    baseRef: "main",
    headRef: "fix/redis-rate-limiter",
    files: [
      { path: "internal/ratelimit/bucket.lua", changeType: "change", additions: 34, deletions: 19 },
      { path: "internal/ratelimit/limiter.go", changeType: "change", additions: 42, deletions: 15 },
    ],
    diff: `diff --git a/internal/ratelimit/bucket.lua b/internal/ratelimit/bucket.lua
--- a/internal/ratelimit/bucket.lua
+++ b/internal/ratelimit/bucket.lua
@@ -1,5 +1,12 @@
-local current = redis.call("INCR", KEYS[1])
-return current <= tonumber(ARGV[2])
+local state = redis.call("HMGET", KEYS[1], "tokens", "ts")
+local tokens = math.min(burst, (tonumber(state[1]) or burst) + elapsed * rate)
+if tokens < 1 then return {0, 0} end
+redis.call("HSET", KEYS[1], "tokens", tokens - 1, "ts", now_ms)
+return {1, math.floor(tokens - 1)}`,
  },
};

const DEMO_FILES: Record<string, string> = {
  "src/vim/keyEngine.ts": `// Pure Vim modal keybinding state machine for vi3code
export const LEADER_HINTS = [
  { key: "Space", label: "Fuzzy Switcher" },
  { key: "v", label: "Split Vertical (Orca 2-pane)" },
  { key: "d", label: "Diff & Git Inspector" },
  { key: "b", label: "Embedded Browser" },
  { key: "t", label: "Multi-Tab Terminal" },
  { key: "g", label: "Project Ripgrep Search" },
  { key: "m", label: "Model & Effort Picker" },
];\n`,
  "src/protocol/rpcClient.ts": `// Zero-dependency Effect-RPC v4 WebSocket JSON client
// Connects directly to T3 Code /ws?orchestrationProtocol=2
export class EffectRpcSocket {
  // Request, Ack, Interrupt, Ping/Pong, Chunk, Exit
}\n`,
  "internal/ratelimit/bucket.lua": `-- Atomic Redis Token Bucket script
local key = KEYS[1]
local rate = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
-- Refills proportionally to elapsed milliseconds\n`,
  "README.md": `# vi3code\n\nKeyboard-first, Vim-native custom frontend for T3 Code.\n`,
};

const DEMO_DIRS = [
  "/home/demo",
  "/home/demo/Projects",
  "/home/demo/Projects/vi3code",
  "/home/demo/Projects/strata",
  "/home/demo/Projects/api-server",
  "/home/demo/Documents",
  "/home/demo/scratch",
  "/home/dev",
  "/home/dev/projects",
  "/home/dev/projects/vi3code",
  "/home/dev/projects/edge-gateway",
  "/home/dev/projects/billing-core",
];

function normalizeDemoPath(input: string): string {
  const parts: string[] = [];
  for (const seg of input.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return `/${parts.join("/")}`;
}

export class DemoBackend implements BackendAdapter {
  readonly mode = "demo" as const;
  readonly label = "Interactive Sandbox";
  private projects = [...DEMO_PROJECTS];
  private threads = INITIAL_THREADS.map((t) => ({ ...t }));
  private olderSettledThreads: ThreadShell[] = [
    {
      id: "thr-old-settled-1",
      projectId: "proj-vi3code",
      title: "Migrate theme tokens to CSS custom properties",
      providerInstanceId: "antigravity",
      modelSelection: { instanceId: "antigravity", model: "gemini-helium" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "chore/theme-tokens",
      worktreePath: null,
      status: "idle",
      settledAt: minsAgo(2400),
      lastVisitedAt: minsAgo(2400),
      createdAt: minsAgo(2600),
      updatedAt: minsAgo(2400),
      tags: ["theme"],
    },
    {
      id: "thr-old-settled-2",
      projectId: "proj-billing",
      title: "Backfill VAT rounding fixtures for EU invoices",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-6.3-astra" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "fix/vat-rounding",
      worktreePath: null,
      status: "idle",
      settledAt: minsAgo(4800),
      lastVisitedAt: minsAgo(4800),
      createdAt: minsAgo(5000),
      updatedAt: minsAgo(4800),
    },
  ];
  private promptSuggestionListeners = new Map<string, Set<(suggestion: PromptSuggestion | null) => void>>();
  private threadGroupsEnabled = true;
  private configListeners = new Set<(config: ServerConfigSnapshot) => void>();
  private archivedThreads: ThreadShell[] = [];
  private itemsByThread = new Map<string, TurnItem[]>(
    Object.entries(INITIAL_ITEMS).map(([k, v]) => [k, v.map((i) => ({ ...i }))]),
  );
  private runsByThread = new Map<string, ThreadRunRecord[]>([
    ["thr-ws-protocol", [{ id: "run-rpc-1", ordinal: 1, status: "completed", completedAt: minsAgo(6) }]],
    [
      "thr-vim-engine",
      [
        {
          id: "run-vim-2",
          threadId: "thr-vim-engine",
          ordinal: 1,
          status: "running",
          userMessageId: "msg-vim-1",
          requestedAt: minsAgo(14),
          startedAt: minsAgo(14),
          workStartedAt: minsAgo(10),
        },
      ],
    ],
  ]);
  private messagesByThread = new Map<string, ThreadMessageRecord[]>();
  private shellListeners = new Set<(ev: ShellEvent) => void>();
  private threadListeners = new Map<string, Set<(ev: ThreadStreamEvent) => void>>();
  private terminalListeners = new Map<string, Set<(ev: TerminalEvent) => void>>();
  private terminalLines = new Map<string, string>();
  private previewListeners = new Set<(event: PreviewStreamEvent) => void>();
  private metadataListeners = new Set<(event: TerminalMetadataEvent) => void>();
  private terminals = new Map<string, TerminalSummaryInfo>();
  private previewSessions = new Map<string, PreviewSessionInfo[]>();
  private currentBranchByCwd = new Map<string, string>();
  private activeTimers = new Set<ReturnType<typeof setTimeout>>();
  private idCounter = 0;

  private nextId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${++this.idCounter}`;
  }

  private schedule(fn: () => void, ms: number): void {
    const timer = setTimeout(() => {
      this.activeTimers.delete(timer);
      fn();
    }, ms);
    this.activeTimers.add(timer);
  }

  async connect(): Promise<void> {
    return Promise.resolve();
  }

  disconnect(): void {
    for (const timer of this.activeTimers) clearTimeout(timer);
    this.activeTimers.clear();
    this.shellListeners.clear();
    this.threadListeners.clear();
    this.terminalListeners.clear();
    this.previewListeners.clear();
    this.metadataListeners.clear();
    this.promptSuggestionListeners.clear();
  }

  async getUsageSummary(days: number): Promise<UsageSummary> {
    const range = usageRange(days);
    const keys = periodKeys(range);
    const buckets: UsageSummary["buckets"] = [];
    // Stable sample activity for the sandbox. Live connections always use server totals.
    const models = [
      ["antigravity", "gemini-4-neon", 1, 0.31],
      ["codex", "gpt-6.3-astra", 0.82, 0.64],
      ["antigravity", "claude-opus-5-5-high", 0.06, 1.25],
      ["codex", "gpt-6.2-sol", 0.037, 0.56],
      ["antigravity", "gemini-4-hydrogen", 0.012, 0],
    ] as const;
    keys.forEach((key, i) => {
      const age = keys.length - i - 1;
      models.forEach(([provider, model, weight, rate], j) => {
        const activity = Math.max(0, Math.sin(age * 1.32 + j * 2 + 1.3) + 0.58 * Math.cos(age * 0.52 + j) + 0.26);
        if (!activity) return;
        const load = weight * activity * (age < 9 ? 1 : 0.25) / (days === 1 ? 12 : 1);
        const input = Math.round(load * 278000);
        const costUsd = rate * load * 24;
        const fast = j === 1 ? costUsd * 0.04 : 0;
        buckets.push({
          provider, model, day: key.slice(0,10), hourStart: range.sinceTime ? key : undefined,
          totals: {uncachedInputTokens: input, cachedInputTokens: input * 21, cacheCreationTokens: 0,
            outputTokens: Math.round(input * 0.15), reasoningTokens: Math.round(input * 0.04)},
          costUsd, records: 1, unpricedRecords: rate ? 0 : 1,
          costSource: rate ? "modelPriced" : "unpriced",
          cacheSavingsUsd: costUsd * 7, pricedCachedInputTokens: rate ? input * 21 : 0,
          categoryCostUsd: {input: costUsd * 0.33, cacheRead: costUsd * 0.49, cacheWrite: 0, output: costUsd * 0.18},
          fastCostUsd: fast, speedPremiumUsd: fast / 2,
        });
      });
    });
    const sources = ["antigravity", "codex"].map((provider, i) => ({
      status: "ok", fingerprint: { provider }, distinctSessions: Math.ceil(days * (1.2 + i * 0.5)),
    }));
    return {buckets, sources, range};
  }

  async getServerConfig(): Promise<ServerConfigSnapshot> {
    const resetsIn = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    return {
      environmentId: "demo-sandbox",
      promptSuggestionsEnabled: true,
      usageProviders: [
        {
          instanceId: "antigravity", driver: "antigravity", label: "Antigravity",
          windows: [
            { id: "gemini-5h", kind: "session", label: "Session", usedPercent: 24, windowDurationMins: 300, resetsAt: resetsIn(228) },
            { id: "gemini-weekly", kind: "weekly", label: "Weekly", usedPercent: 32, windowDurationMins: 10080, resetsAt: resetsIn(142 * 60) },
            { id: "3p-5h", kind: "session", label: "Claude and GPT session", usedPercent: 0, windowDurationMins: 300 },
            { id: "3p-weekly", kind: "weekly", label: "Claude and GPT weekly", usedPercent: 0, windowDurationMins: 10080 },
          ],
        },
        {
          instanceId: "codex", driver: "codex", label: "Codex",
          windows: [
            { id: "primary", kind: "session", label: "Session", usedPercent: 51, windowDurationMins: 300, resetsAt: resetsIn(245) },
            { id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 19, windowDurationMins: 10080, resetsAt: resetsIn(147 * 60) },
          ],
        },
        {
          instanceId: "claudeAgent", driver: "claudeAgent", label: "Claude",
          windows: [
            { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 38, windowDurationMins: 10080, resetsAt: resetsIn(84 * 60) },
          ],
        },
      ],
      label: "Interactive Sandbox",
      cwd: "/home/dev/projects/vi3code",
      hostname: "vi3code-demo",
      serverVersion: "0.2.1-demo",
      orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
      serverSelfUpdate: false,
      availableEditors: ["zed", "vscode", "cursor"],
      favoriteModels: [
        { provider: "codex", model: "gpt-6.3-astra" },
        { provider: "antigravity", model: "gemini-4-neon" },
      ],
      threadGroupsEnabled: this.threadGroupsEnabled,
      threadGroupsSupported: true,
      freshContextSupported: true,
      pastedSecretFiles: true,
      providers: [
        {
          instanceId: "antigravity",
          driverKind: "antigravity",
          displayName: "Antigravity",
          enabled: true,
          supportedRuntimeModes: ["full-access", "auto", "auto-accept-edits", "approval-required"],
          skills: [
            {
              name: "review-diff",
              displayName: "Review Diff",
              shortDescription: "Audit uncommitted changes for bugs and regressions",
              path: ".agents/skills/review-diff/SKILL.md",
              scope: "project",
              enabled: true,
              userInvocable: true,
            },
            {
              name: "write-tests",
              displayName: "Write Tests",
              shortDescription: "Add focused Vitest specs for modified modules",
              path: ".agents/skills/write-tests/SKILL.md",
              scope: "project",
              enabled: true,
              userInvocable: true,
            },
          ],
          slashCommands: [
            { name: "review", description: "Review the active branch diff" },
            { name: "plan", description: "Switch to plan mode before editing", input: { hint: "goal" } },
          ],
          models: [
            {
              id: "gemini-4-neon",
              supportsAudioInput: true,
              label: "Gemini Neon",
              favorite: true,
              options: [
                { id: "thought_level", label: "Thought Level", values: ["low", "medium", "high", "xhigh"], default: "high" },
              ],
            },
            { id: "gemini-helium", label: "Gemini Helium" },
            { id: "gemini-4-carbon", label: "Gemini Carbon" },
          ],
        },
        {
          instanceId: "codex",
          driverKind: "codex",
          displayName: "Codex",
          enabled: true,
          supportedRuntimeModes: ["full-access", "auto", "auto-accept-edits", "approval-required"],
          models: [
            {
              id: "gpt-6.3-astra",
              label: "GPT-6.3 Astra",
              favorite: true,
              options: [
                { id: "reasoningEffort", label: "Reasoning Effort", values: ["low", "medium", "high", "xhigh"], default: "medium" },
              ],
            },
            { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
          ],
        },
        {
          instanceId: "claudeAgent",
          driverKind: "claudeAgent",
          displayName: "Claude",
          enabled: true,
          supportedRuntimeModes: ["full-access", "auto", "approval-required"],
          models: [
            {
              id: "claude-opus-5-5",
              label: "Claude Opus 5.5",
              favorite: true,
              options: [{ id: "effort", label: "Effort", values: ["low", "medium", "high", "max"], default: "medium" }],
            },
            { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
          ],
        },
      ],
    };
  }

  subscribeShell(onEvent: (event: ShellEvent) => void): () => void {
    this.shellListeners.add(onEvent);
    onEvent({
      kind: "snapshot",
      snapshot: {
        sequence: 1,
        projects: this.projects,
        threads: this.threads,
        archivedThreads: this.archivedThreads,
        olderSettled: this.buildOlderSettledInfo(),
      },
    });
    onEvent({ kind: "archive.snapshot", threads: this.archivedThreads });
    return () => {
      this.shellListeners.delete(onEvent);
    };
  }

  subscribeThread(threadId: string, onEvent: (event: ThreadStreamEvent) => void): () => void {
    let set = this.threadListeners.get(threadId);
    if (!set) {
      set = new Set();
      this.threadListeners.set(threadId, set);
    }
    set.add(onEvent);
    const thread = this.findThread(threadId);
    if (thread) {
      const items = this.itemsByThread.get(threadId)?.slice() ?? [];
      onEvent({
        kind: "snapshot",
        projection: {
          thread,
          items,
          providerContexts:[{id:"demo-context",providerInstanceId:thread.providerInstanceId??"demo",lastRunOrdinal:1,
            contextUsage:{usedTokens:41800,maxTokens:128000,autoCompactThreshold:110000}}],
          rawTurnItems: items,
          runs: this.runsByThread.get(threadId)?.slice() ?? [],
          messages: this.messagesByThread.get(threadId)?.slice() ?? [],
          runtimeRequests: thread.pendingRuntimeRequest?.kind === "user_input"
            ? [{ ...thread.pendingRuntimeRequest, status: "pending", responseCapability: { type: "live" } }]
            : [],
          checkpoints: [],
          updatedAt: thread.updatedAt,
        },
      });
    }
    return () => {
      set?.delete(onEvent);
    };
  }

  async getTurnItem(threadId: string, itemId: string): Promise<TurnItem | null> {
    return this.itemsByThread.get(threadId)?.find((i) => i.id === itemId) ?? null;
  }

  subscribeCommandOutput(
    _threadId: string,
    _itemId: string,
    _onFrame: (frame: CommandOutputFrame) => void,
  ): () => void {
    return () => {};
  }

  async createAssetUrl(resource: AssetResourceRequest): Promise<string | null> {
    if (resource._tag === "attachment" && resource.attachmentId === "demo-chart-latency") {
      return `data:text/html;charset=utf-8,${encodeURIComponent(DEMO_LATENCY_CHART_HTML)}`;
    }
    return null;
  }

  async sendMessage(
    threadId: string,
    text: string,
    options?: {
      readonly activeRunId?: string | null;
      readonly steer?: boolean;
      readonly attachments?: ReadonlyArray<ChatAttachmentInput>;
      readonly context?: ComposerContextPayload;
      readonly freshContext?: boolean;
    },
  ): Promise<void> {
    const thread = this.findThread(threadId);
    if (!thread) return;
    const contextCount = options?.context?.records?.length ?? 0;
    const effectiveText =
      contextCount > 0 && !text.trim()
        ? `(${contextCount} review comment${contextCount === 1 ? "" : "s"} attached)`
        : text;
    if (options?.activeRunId && !options.steer) {
      const runs = this.runsByThread.get(threadId) ?? [];
      const msgs = this.messagesByThread.get(threadId) ?? [];
      const messageId = this.nextId("demo-qmsg");
      const runId = this.nextId("demo-qrun");
      const message: ThreadMessageRecord = {
        id: messageId,
        role: "user",
        text,
        attachments: (options.attachments ?? []).map((a) => {
          const url = a.previewUrl || a.dataUrl;
          const mimeType = a.mimeType || a.file?.type || "application/octet-stream";
          return {
            id: a.id,
            type: mimeType.startsWith("image/") ? "image" : "file",
            name: a.name,
            mimeType,
            sizeBytes: a.sizeBytes ?? a.file?.size,
            path: url,
            ...(url ? { url } : {}),
            dataUrl: a.dataUrl,
          };
        }),
        updatedAt: new Date().toISOString(),
      };
      const run: ThreadRunRecord = {
        id: runId,
        threadId,
        ordinal: (runs[runs.length - 1]?.ordinal ?? 0) + 1,
        status: "queued",
        userMessageId: messageId,
        queuePosition: runs.filter((r) => r.status === "queued").length + 1,
        requestedAt: new Date().toISOString(),
      };
      this.messagesByThread.set(threadId, [...msgs, message]);
      this.runsByThread.set(threadId, [...runs, run]);
      this.emitThread(threadId, { kind: "message.updated", message });
      this.emitThread(threadId, { kind: "run.upserted", run });
      return;
    }

    const list = this.itemsByThread.get(threadId) ?? [];
    const isFirstMessage = list.length === 0;
    const nextOrd = (list[list.length - 1]?.ordinal ?? 0) + 1;
    const userItem: TurnItem = {
      id: this.nextId("demo-user"),
      type: "user_message",
      ordinal: nextOrd,
      status: "completed",
      attachments: options?.attachments?.map((a) => {
        const url = a.previewUrl || a.dataUrl;
        const mimeType = a.mimeType || a.file?.type || "application/octet-stream";
        return {
          id: a.id,
          type: mimeType.startsWith("image/") ? "image" : "file",
          name: a.name,
          mimeType,
          sizeBytes: a.sizeBytes ?? a.file?.size,
          path: url,
          ...(url ? { url } : {}),
          dataUrl: a.dataUrl,
        };
      }),
      text,
      updatedAt: new Date().toISOString(),
    };
    list.push(userItem);
    this.itemsByThread.set(threadId, list);
    this.emitThread(threadId, { kind: "item.upserted", item: userItem });

    const runId = this.nextId("demo-run");
    const activeRun: ThreadRunRecord = {
      id: runId,
      threadId,
      ordinal: ((this.runsByThread.get(threadId) ?? []).slice(-1)[0]?.ordinal ?? 0) + 1,
      status: "running",
      requestedAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      workStartedAt: new Date().toISOString(),
    };
    this.runsByThread.set(threadId, [...(this.runsByThread.get(threadId) ?? []), activeRun]);
    this.emitThread(threadId, { kind: "run.upserted", run: activeRun });
    const autoTitle =
      isFirstMessage && (!thread.title.trim() || thread.title.trim() === "New thread")
        ? deriveTitleSeed(text, options?.attachments)
        : undefined;
    this.patchThread(threadId, {
      ...(autoTitle ? { title: autoTitle } : {}),
      status: "running",
      activeRunId: runId,
      latestRunId: runId,
      updatedAt: new Date().toISOString(),
    });

    const assistantId = this.nextId("demo-asst");
    const assistantItem: TurnItem = {
      id: assistantId,
      type: "assistant_message",
      ordinal: nextOrd + 1,
      status: "running",
      text: "",
      streaming: true,
      updatedAt: new Date().toISOString(),
    };
    list.push(assistantItem);
    this.emitThread(threadId, { kind: "item.upserted", item: assistantItem });

    const reply = `Got it — processing **"${effectiveText.slice(0, 72)}"**${contextCount > 0 ? ` (with ${contextCount} inline review comment${contextCount === 1 ? "" : "s"})` : ""} inside \`${thread.branch ?? "main"}\`.\n\n- Connect your running T3 Code Desktop or local server via **\`:connect\`** (or \`Space c\`) to execute real agent turns, worktrees, charts, embedded browser tabs, and PTY terminals.`;
    const words = reply.split(" ");
    let idx = 0;

    const tick = () => {
      if (this.findThread(threadId)?.activeRunId !== runId) return;
      if (idx < words.length) {
        const chunk = (idx === 0 ? "" : " ") + words[idx]!;
        idx += 1;
        const curr = list.find((i) => i.id === assistantId);
        if (curr && curr.type === "assistant_message") {
          list[list.indexOf(curr)] = { ...curr, text: curr.text + chunk };
        }
        this.emitThread(threadId, {
          kind: "text-delta",
          target: "turn-item",
          id: assistantId,
          chunk,
        });
        this.schedule(tick, 24);
      } else {
        const curr = list.find((i) => i.id === assistantId);
        if (curr && curr.type === "assistant_message") {
          const completed: TurnItem = {
            ...curr,
            status: "completed",
            streaming: false,
            updatedAt: new Date().toISOString(),
          };
          const pos = list.findIndex((i) => i.id === assistantId);
          if (pos >= 0) list[pos] = completed;
          this.emitThread(threadId, { kind: "item.upserted", item: completed });
        }
        this.finishRun(threadId, runId, "completed");
      }
    };

    this.schedule(tick, 150);
  }

  private finishRun(threadId: string, runId: string, status: "completed" | "interrupted") {
    const runs = this.runsByThread.get(threadId) ?? [];
    const run = runs.find((r) => r.id === runId);
    const completedAt = new Date().toISOString();
    if (run) {
      const finished = { ...run, status, completedAt };
      this.runsByThread.set(threadId, runs.map((r) => r.id === runId ? finished : r));
      this.emitThread(threadId, { kind: "run.upserted", run: finished });
    }
    this.patchThread(threadId, { status: "idle", activeRunId: null, latestRunCompletedAt: completedAt });
  }

  async stopThread(threadId: string): Promise<void> {
    const activeRunId = this.findThread(threadId)?.activeRunId;
    if (!activeRunId) return;
    this.finishRun(threadId, activeRunId, "interrupted");
  }

  async snoozeThread(threadId: string, snoozedUntil: string): Promise<void> {
    this.patchThread(threadId, { snoozedUntil, snoozedAt: new Date().toISOString() });
  }

  async unsnoozeThread(threadId: string): Promise<void> {
    this.patchThread(threadId, { snoozedUntil: null, snoozedAt: null });
  }

  async setAutoSettle(threadId: string, enabled: boolean): Promise<void> {
    this.patchThread(threadId, { autoSettleDisabledAt: enabled ? null : new Date().toISOString() });
  }

  async setThreadTag(threadId: string, tag: string, tagged: boolean): Promise<void> {
    const clean = tag.trim();
    if (!clean) return;
    const thread = this.findThread(threadId);
    if (!thread) return;
    const current = new Set(thread.tags ?? []);
    if (tagged) current.add(clean);
    else current.delete(clean);
    this.patchThread(threadId, { tags: [...current] });
  }

  async reorderQueuedRun(threadId: string, runId: string, beforeRunId: string | null): Promise<void> {
    const runs = this.runsByThread.get(threadId) ?? [];
    const queued = runs
      .filter((r) => r.status === "queued")
      .sort((a, b) => (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal));
    const moving = queued.find((r) => r.id === runId);
    if (!moving) return;
    const without = queued.filter((r) => r.id !== runId);
    const targetIdx = beforeRunId ? without.findIndex((r) => r.id === beforeRunId) : -1;
    const reordered =
      targetIdx >= 0
        ? [...without.slice(0, targetIdx), moving, ...without.slice(targetIdx)]
        : [...without, moving];
    const posMap = new Map(reordered.map((r, i) => [r.id, i + 1]));
    const updatedRuns = runs.map((r) => {
      const nextPos = posMap.get(r.id);
      if (nextPos === undefined) return r;
      const updated = { ...r, queuePosition: nextPos };
      this.emitThread(threadId, { kind: "run.upserted", run: updated });
      return updated;
    });
    this.runsByThread.set(threadId, updatedRuns);
  }

  async stopSubagent(threadId: string, _runId: string, subagentId: string): Promise<void> {
    const list = this.itemsByThread.get(threadId) ?? [];
    const idx = list.findIndex((item) => item.type === "subagent" && item.subagentId === subagentId);
    if (idx < 0) return;
    const existing = list[idx]!;
    const stopped: TurnItem = { ...existing, status: "cancelled", updatedAt: new Date().toISOString() };
    list[idx] = stopped;
    this.emitThread(threadId, { kind: "item.upserted", item: stopped });
  }

  async forceStopThread(threadId: string): Promise<ForceStopThreadResult> {
    this.patchThread(threadId, { status: "interrupted", activeRunId: null });
    return { outcome: "released", sharedWithThreadIds: [] };
  }

  async getOlderSettledThreads(input: {
    readonly before: { readonly settledAt: string; readonly threadId?: string };
    readonly projectIds?: readonly string[];
    readonly limit: number;
  }): Promise<{
    readonly threads: readonly ThreadShell[];
    readonly counts: readonly OlderSettledCount[];
  }> {
    const projectFilter = input.projectIds?.length ? new Set(input.projectIds) : null;
    const eligible = this.olderSettledThreads
      .filter((t) => {
        if (!t.settledAt) return false;
        if (projectFilter && !projectFilter.has(t.projectId)) return false;
        if (t.settledAt < input.before.settledAt) return true;
        if (t.settledAt === input.before.settledAt && input.before.threadId) {
          return t.id < input.before.threadId;
        }
        return false;
      })
      .sort((a, b) => (b.settledAt ?? "").localeCompare(a.settledAt ?? ""));
    const page = eligible.slice(0, Math.max(1, input.limit));
    const pageIds = new Set(page.map((t) => t.id));
    this.olderSettledThreads = this.olderSettledThreads.filter((t) => !pageIds.has(t.id));
    this.threads = [...this.threads, ...page];
    const countsMap = new Map<string, number>();
    for (const t of this.olderSettledThreads) {
      if (t.settledAt) countsMap.set(t.projectId, (countsMap.get(t.projectId) ?? 0) + 1);
    }
    return {
      threads: page,
      counts: [...countsMap.entries()].map(([projectId, count]) => ({ projectId, count })),
    };
  }

  subscribePromptSuggestion(
    threadId: string,
    onSuggestion: (suggestion: PromptSuggestion | null) => void,
  ): () => void {
    let set = this.promptSuggestionListeners.get(threadId);
    if (!set) {
      set = new Set();
      this.promptSuggestionListeners.set(threadId, set);
    }
    set.add(onSuggestion);
    onSuggestion(this.computeDemoSuggestion(threadId));
    return () => {
      set?.delete(onSuggestion);
    };
  }

  async moveThreadWorkspace(
    threadId: string,
    target: ThreadWorkspaceDestination,
  ): Promise<{ readonly projectId: string; readonly cwd: string }> {
    let projectId = this.findThread(threadId)?.projectId ?? this.projects[0]?.id ?? "proj-vi3code";
    let cwd = "/home/dev/projects/vi3code";
    if (target.type === "project") {
      projectId = target.projectId;
      cwd = this.projects.find((p) => p.id === target.projectId)?.workspaceRoot ?? cwd;
    } else if (target.type === "scratch") {
      projectId = await this.ensureScratchProject();
      cwd = "/home/dev/.t3/scratch";
    } else if (target.type === "directory" || target.type === "project-directory") {
      cwd = target.path;
      const existing = this.projects.find((p) => p.workspaceRoot === target.path);
      if (existing) {
        projectId = existing.id;
      } else if (target.type === "project-directory") {
        await this.addProject(target.path);
        projectId = this.projects[this.projects.length - 1]?.id ?? projectId;
      }
    }
    this.patchThread(threadId, { projectId, worktreePath: null });
    return { projectId, cwd };
  }

  async createProjectFromThread(threadId: string): Promise<{ readonly projectId: string }> {
    const thread = this.findThread(threadId);
    const title = thread?.title.split(/\s+/).slice(0, 3).join("-") || "thread-project";
    const id = this.nextId("proj");
    const workspaceRoot = thread?.worktreePath || `/home/dev/projects/${title.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`;
    const proj: ProjectShell = {
      id,
      title,
      workspaceRoot,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.projects = [...this.projects, proj];
    this.emitShell({ kind: "project.updated", project: proj });
    if (thread) this.patchThread(threadId, { projectId: id });
    return { projectId: id };
  }

  async storePastedSecret(_threadId: string, _value: string): Promise<{ readonly file: string }> {
    const hex = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(32, "0").slice(0, 32);
    return { file: `/tmp/vi3code-demo/secrets/files/${hex}` };
  }

  async uploadFeedback(_threadId: string, _reason?: string): Promise<{ readonly feedbackId: string }> {
    return { feedbackId: this.nextId("fb") };
  }

  async answerSecretRequest(threadId: string, turnItemId: string, answer: Parameters<BackendAdapter["answerSecretRequest"]>[2]) {
    const items = this.itemsByThread.get(threadId) ?? [];
    const index = items.findIndex((item) => item.id === turnItemId);
    const original = items[index];
    if (original?.type !== "secret_request") throw new Error("Secret request not found");
    const item = { ...original, secretStatus: answer.type === "save" ? "saved" : "declined",
      status: answer.type === "save" ? "completed" : "cancelled" };
    items[index] = item;
    this.emitThread(threadId, { kind: "item.upserted", item });
  }

  async respondToRequest(
    threadId: string,
    requestId: string,
    decision: ApprovalDecision,
    _feedback?: string,
    answers?: Record<string, string | ReadonlyArray<string>>,
  ): Promise<void> {
    const list = this.itemsByThread.get(threadId) ?? [];
    const reqIndex = list.findIndex(
      (i) => (i.type === "approval_request" || i.type === "user_input_request") && i.requestId === requestId,
    );
    if (reqIndex >= 0) {
      const existing = list[reqIndex]!;
      if (existing.type === "user_input_request") {
        this.emitThread(threadId, {
          kind: "runtime-request.upserted",
          request: {
            id: requestId,
            kind: "user_input",
            status: answers ? "resolved" : "cancelled",
          },
        });
      }
      const updated: TurnItem = {
        ...existing,
        ...(answers ? { questionAnswer: { answers } } : {}),
        status: decision === "decline" || decision === "cancel" ? "cancelled" : "completed",
      };
      list[reqIndex] = updated;
      this.emitThread(threadId, { kind: "item.upserted", item: updated });
    }
    const nextOrd = (list[list.length - 1]?.ordinal ?? 0) + 1;
    const outcome: TurnItem = answers
      ? {
          id: this.nextId("demo-ans"),
          type: "assistant_message",
          ordinal: nextOrd,
          status: "completed",
          text: `Recorded your selection: ${Object.entries(answers)
            .map(([k, v]) => `**${k}** = \`${Array.isArray(v) ? v.join(", ") : v}\``)
            .join(" · ")}. Proceeding with implementation.`,
        }
      : decision === "decline" || decision === "cancel"
        ? {
            id: this.nextId("demo-dec"),
            type: "system_notice",
            ordinal: nextOrd,
            status: "completed",
            level: "warning",
            message: list[reqIndex]?.type === "user_input_request" ? "Question dismissed." : "Approval declined by user.",
          }
        : {
            id: this.nextId("demo-cmd"),
            type: "command_execution",
            ordinal: nextOrd,
            status: "completed",
            description: "Redis token-bucket benchmark",
            input: "go test -bench=BenchmarkTokenBucket -benchmem ./internal/ratelimit/...",
            exitCode: 0,
            output: `BenchmarkTokenBucket-16    184210    6142 ns/op    112 B/op    3 allocs/op\nPASS`,
          };
    list.push(outcome);
    this.emitThread(threadId, { kind: "item.upserted", item: outcome });
    this.patchThread(threadId, {
      status: "idle",
      activeRunId: null,
      pendingRuntimeRequest: null,
      latestRunCompletedAt: new Date().toISOString(),
    });
  }

  async updateServerSettings(patch: Record<string, unknown>): Promise<void> {
    if (typeof patch.threadGroupsEnabled === "boolean") {
      this.threadGroupsEnabled = patch.threadGroupsEnabled;
    }
    const cfg = await this.getServerConfig();
    for (const fn of this.configListeners) fn(cfg);
  }

  subscribeServerConfig(onUpdate: (config: ServerConfigSnapshot) => void): () => void {
    this.configListeners.add(onUpdate);
    return () => {
      this.configListeners.delete(onUpdate);
    };
  }

  async launchThread(options: LaunchThreadOptions): Promise<string> {
    const id = this.nextId("thr-demo");
    const slug = (options.title || "new-task")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 28);
    const thread: ThreadShell = {
      id,
      projectId: options.projectId,
      title: options.title.trim() || "Untitled worktree thread",
      providerInstanceId: options.modelSelection?.instanceId ?? "antigravity",
      modelSelection: options.modelSelection ?? { instanceId: "antigravity", model: "gemini-4-neon" },
      runtimeMode: options.runtimeMode ?? "full-access",
      interactionMode: options.interactionMode ?? "default",
      branch: options.worktree ? `feat/${slug || "worktree"}` : "main",
      worktreePath: options.worktree ? `/home/dev/.t3/worktrees/${slug || id}` : null,
      ...(options.group ? { group: options.group } : {}),
      status: "idle",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.threads = [thread, ...this.threads];
    this.itemsByThread.set(id, []);
    this.emitShell({ kind: "thread.updated", location: "active", thread });
    if (options.initialPrompt?.trim()) {
      void this.sendMessage(id, options.initialPrompt.trim());
    }
    return id;
  }

  async forkThread(
    threadId: string,
    title?: string,
    options?: { readonly sideChat?: boolean },
  ): Promise<string | null> {
    const src = this.findThread(threadId);
    if (!src) return null;
    const id = options?.sideChat ? this.nextId("thr-side") : this.nextId("thr-fork");
    const forked: ThreadShell = {
      ...src,
      id,
      title: title || (options?.sideChat ? `${src.title} (side chat)` : `${src.title} (fork)`),
      lineage: {
        parentThreadId: src.id,
        rootThreadId: src.lineage?.rootThreadId ?? src.id,
        relationshipToParent: "fork",
        ...(options?.sideChat ? { sideChat: true } : {}),
      },
      status: "idle",
      activeRunId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.threads = [forked, ...this.threads];
    this.itemsByThread.set(id, (this.itemsByThread.get(threadId) ?? []).map((i) => ({ ...i })));
    this.emitShell({ kind: "thread.updated", location: "active", thread: forked });
    return id;
  }

  async getThreadFamily(threadId: string): Promise<ReadonlyArray<ThreadShell>> {
    const target = this.findThread(threadId);
    const rootId = target?.lineage?.rootThreadId ?? threadId;
    return this.threads.filter(
      (t) =>
        t.id === rootId ||
        t.lineage?.rootThreadId === rootId ||
        t.lineage?.parentThreadId === threadId ||
        t.lineage?.parentThreadId === rootId,
    );
  }

  async updateProjectScripts(projectId: string, scripts: ReadonlyArray<ProjectScript>): Promise<void> {
    this.projects = this.projects.map((p) => (p.id === projectId ? { ...p, scripts: [...scripts] } : p));
    const updated = this.projects.find((p) => p.id === projectId);
    if (updated) this.emitShell({ kind: "project.updated", project: updated });
  }

  async deleteThread(threadId: string): Promise<void> {
    this.threads = this.threads.filter((t) => t.id !== threadId);
    this.archivedThreads = this.archivedThreads.filter((t) => t.id !== threadId);
    this.itemsByThread.delete(threadId);
    this.runsByThread.delete(threadId);
    this.messagesByThread.delete(threadId);
    this.threadListeners.delete(threadId);
    this.promptSuggestionListeners.delete(threadId);
    this.previewSessions.delete(threadId);
    this.emitShell({ kind: "thread.removed", location: "active", threadId });
    this.emitShell({ kind: "thread.removed", location: "archive", threadId });
  }

  async promoteQueuedMessage(threadId: string, queuedRunId: string): Promise<void> {
    const runs = this.runsByThread.get(threadId) ?? [];
    const queued = runs.find((r) => r.id === queuedRunId && r.status === "queued");
    if (!queued) return;
    const msg = (this.messagesByThread.get(threadId) ?? []).find((m) => m.id === queued.userMessageId);
    const cancelled: ThreadRunRecord = { ...queued, status: "cancelled", completedAt: new Date().toISOString() };
    this.runsByThread.set(threadId, runs.map((r) => (r.id === queuedRunId ? cancelled : r)));
    this.emitThread(threadId, { kind: "run.upserted", run: cancelled });
    if (msg) {
      await this.sendMessage(threadId, msg.text, {
        steer: true,
        attachments: msg.attachments?.map((a) => ({
          id: a.id,
          name: a.name || "Attachment",
          mimeType: a.mimeType || "application/octet-stream",
          sizeBytes: a.sizeBytes,
          dataUrl: a.dataUrl ?? (a.path?.startsWith("data:") ? a.path : undefined),
          previewUrl: a.url ?? a.path,
        })),
      });
    }
  }

  async startQueuedRun(threadId: string, runId: string): Promise<void> {
    await this.promoteQueuedMessage(threadId, runId);
  }

  async editQueuedRun(
    threadId: string,
    runId: string,
    text: string,
    options?: {
      readonly messageId?: string | null;
      readonly attachments?: ReadonlyArray<import("./types").TurnItemAttachment | ChatAttachmentInput>;
    },
  ): Promise<void> {
    const runs = this.runsByThread.get(threadId) ?? [];
    const queued = runs.find((r) => r.id === runId && r.status === "queued");
    if (!queued?.userMessageId) return;
    const msgs = this.messagesByThread.get(threadId) ?? [];
    const nextAttachments = options?.attachments?.map((a) => {
      const fileBlob = "file" in a && a.file instanceof Blob ? a.file : undefined;
      const mimeType = a.mimeType || fileBlob?.type || "application/octet-stream";
      const previewUrl = "previewUrl" in a ? a.previewUrl : undefined;
      const existingUrl = "url" in a ? a.url : undefined;
      const existingPath = "path" in a ? a.path : undefined;
      const url = previewUrl || existingUrl || a.dataUrl || existingPath;
      return {
        id: a.id ?? this.nextId("demo-att"),
        type: ("type" in a && a.type) || (mimeType.startsWith("image/") ? "image" : "file"),
        name: a.name || "Attachment",
        mimeType,
        sizeBytes: a.sizeBytes ?? fileBlob?.size,
        path: url,
        ...(url ? { url } : {}),
        dataUrl: a.dataUrl ?? (url?.startsWith("data:") ? url : undefined),
      };
    });
    const updatedMsgs = msgs.map((m) =>
      m.id === queued.userMessageId
        ? { ...m, text, ...(nextAttachments !== undefined ? { attachments: nextAttachments } : {}) }
        : m,
    );
    this.messagesByThread.set(threadId, updatedMsgs);
    const updated = updatedMsgs.find((m) => m.id === queued.userMessageId);
    if (updated) this.emitThread(threadId, { kind: "message.updated", message: updated });
  }

  async cancelQueuedRun(threadId: string, runId: string): Promise<void> {
    const runs = this.runsByThread.get(threadId) ?? [];
    const queued = runs.find((r) => r.id === runId && r.status === "queued");
    if (!queued) return;
    const cancelled: ThreadRunRecord = { ...queued, status: "cancelled", completedAt: new Date().toISOString() };
    this.runsByThread.set(threadId, runs.map((r) => (r.id === runId ? cancelled : r)));
    this.emitThread(threadId, { kind: "run.upserted", run: cancelled });
  }

  async resumeQueue(threadId: string): Promise<void> {
    const runs = this.runsByThread.get(threadId) ?? [];
    const first = runs.find((r) => r.status === "queued");
    if (first) await this.startQueuedRun(threadId, first.id);
  }

  async dismissUserInput(threadId: string, requestId: string): Promise<void> {
    await this.respondToRequest(threadId, requestId, "cancel");
  }

  async rollbackCheckpoint(threadId: string, _scopeId: string, checkpointId: string): Promise<string> {
    const commandId = this.nextId("demo-rb");
    const list = this.itemsByThread.get(threadId) ?? [];
    const nextOrd = (list[list.length - 1]?.ordinal ?? 0) + 1;
    const notice: TurnItem = {
      id: commandId,
      type: "system_notice",
      ordinal: nextOrd,
      status: "completed",
      level: "info",
      message: `Rolled back workspace to checkpoint ${checkpointId}.`,
    };
    list.push(notice);
    this.emitThread(threadId, { kind: "item.upserted", item: notice });
    return commandId;
  }

  async searchThreads(query: string): Promise<ReadonlyArray<ThreadSearchHit>> {
    const q = query.trim().toLowerCase();
    return [...this.threads, ...this.archivedThreads]
      .filter((t) => {
        if (!q) return true;
        const body = (this.itemsByThread.get(t.id) ?? [])
          .map((i) => ("text" in i && typeof i.text === "string" ? i.text : ""))
          .join(" ")
          .toLowerCase();
        return `${t.title} ${t.branch ?? ""} ${body}`.toLowerCase().includes(q);
      })
      .map((t) => ({
        threadId: t.id,
        projectId: t.projectId,
        title: t.title,
        branch: t.branch,
        snippet: t.latestVisibleMessage?.text,
      }));
  }

  async addProject(workspaceRoot: string, title?: string): Promise<string> {
    const trimmed = workspaceRoot.trim();
    const cleaned = trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") || "/" : trimmed;
    const proj: ProjectShell = {
      id: this.nextId("proj"),
      title: title?.trim() || cleaned.split("/").filter(Boolean).pop() || cleaned,
      workspaceRoot: cleaned,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.projects = [...this.projects, proj];
    this.emitShell({ kind: "project.updated", project: proj });
    return proj.id;
  }

  async createNewProject(name: string): Promise<string> {
    return this.addProject(`/home/dev/projects/${name.trim()}`, name.trim());
  }

  async ensureScratchProject(): Promise<string> {
    const existing = this.projects.find((p) => p.id === "proj-scratch" || p.title.toLowerCase() === "scratch");
    if (existing) return existing.id;
    const scratch: ProjectShell = {
      id: "proj-scratch",
      title: "Scratch",
      workspaceRoot: "/home/dev/.t3/scratch",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.projects = [scratch, ...this.projects];
    this.emitShell({ kind: "project.updated", project: scratch });
    return scratch.id;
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
    const now = new Date().toISOString();
    switch (action.type) {
      case "pin":
        this.patchThread(threadId, {
          pinnedAt: action.pinned ? now : null,
          pinOrderKey: action.pinned ? (action.orderKey ?? null) : null,
          ...(action.pinned ? { settledAt: null } : {}),
        });
        break;
      case "reorderPin":
        this.patchThread(threadId, { pinOrderKey: action.orderKey });
        break;
      case "reorderActive":
        this.patchThread(threadId, { activeOrderKey: action.orderKey, activeOrderAt: now });
        break;
      case "settle":
        this.patchThread(threadId, { settledAt: action.settled ? now : null });
        break;
      case "markUnread":
        this.patchThread(threadId, { lastVisitedAt: null, latestRunCompletedAt: now });
        break;
      case "archive": {
        const found = this.threads.find((t) => t.id === threadId);
        if (action.archived && found) {
          this.threads = this.threads.filter((t) => t.id !== threadId);
          const archived = { ...found, archivedAt: now };
          this.archivedThreads = [archived, ...this.archivedThreads];
          this.emitShell({ kind: "thread.updated", location: "archive", thread: archived });
          this.emitShell({ kind: "thread.removed", location: "active", threadId });
        } else if (!action.archived) {
          const arch = this.archivedThreads.find((t) => t.id === threadId);
          if (arch) {
            this.archivedThreads = this.archivedThreads.filter((t) => t.id !== threadId);
            const restored = { ...arch, archivedAt: null };
            this.threads = [restored, ...this.threads];
            this.emitShell({ kind: "thread.updated", location: "active", thread: restored });
            this.emitShell({ kind: "thread.removed", location: "archive", threadId });
          }
        }
        break;
      }
      case "rename":
        this.patchThread(threadId, { title: action.title });
        break;
      case "group":
        this.patchThread(threadId, { group: action.group });
        break;
      case "model":
        this.patchThread(threadId, {
          modelSelection: action.modelSelection,
          providerInstanceId: action.modelSelection.instanceId,
        });
        break;
      case "runtimeMode":
        this.patchThread(threadId, { runtimeMode: action.mode });
        break;
      case "interactionMode":
        this.patchThread(threadId, { interactionMode: action.mode });
        break;
      case "visit":
        this.patchThread(threadId, { lastVisitedAt: now });
        break;
    }
  }

  async getDiffPreview(cwd: string): Promise<DiffPreviewData> {
    return DEMO_DIFFS[cwd] ?? DEMO_DIFFS["/home/dev/.t3/worktrees/vi3code-vim-engine"]!;
  }

  async getTurnDiff(
    threadId: string,
    fromTurnCount: number,
    toTurnCount: number,
  ): Promise<ThreadTurnDiff> {
    const preview = DEMO_DIFFS["/home/dev/.t3/worktrees/vi3code-vim-engine"]!;
    return {
      threadId,
      fromTurnCount,
      toTurnCount,
      diff: preview.diff,
      truncated: false,
      repositories: [
        {
          name: "vi3code",
          repositoryPath: "/home/dev/projects/vi3code",
          relativePath: ".",
          diff: preview.diff,
        },
      ],
    };
  }

  async getFullThreadDiff(threadId: string, toTurnCount: number): Promise<ThreadTurnDiff> {
    return this.getTurnDiff(threadId, 0, toTurnCount);
  }

  async getDiffFileContents(input: DiffFileContentsInput): Promise<DiffFileContentsResult> {
    const targetPath = input.newPath ?? input.oldPath ?? "README.md";
    const newContents =
      input.changeType === "deleted"
        ? null
        : (DEMO_FILES[targetPath] ?? `// ${targetPath}\n// Demo updated file contents\n`);
    const oldContents =
      input.changeType === "new" || input.changeType === "rename-pure"
        ? null
        : (DEMO_FILES[input.oldPath ?? targetPath] ?? `// ${input.oldPath ?? targetPath}\n// Demo previous file contents\n`);
    return { oldContents, newContents };
  }

  async getBranchCommits(): Promise<ReadonlyArray<BranchCommitInfo>> {
    return [
      { sha: "b8fcff6", subject: "fix: preserve threads on enrichment snapshots & niri responsiveness", committedAt: minsAgo(15) },
      { sha: "00bb5e3", subject: "feat: initial vi3code Vim-native custom frontend for T3 Code", committedAt: minsAgo(45) },
    ];
  }

  async getHostResources(){
    const gib=1024**3;
    return {cpuCount:8,cpuUtilization:0.24,totalMemoryBytes:16*gib,availableMemoryBytes:6*gib,
      diskTotalBytes:512*gib,diskFreeBytes:290*gib};
  }

  async getVcsStatus(cwd: string): Promise<VcsStatusInfo> {
    return {
      isRepo: true,
      branch: this.currentBranchByCwd.get(cwd) ?? "feat/vim-key-engine",
      ahead: 2,
      behind: 0,
      hasWorkingTreeChanges: true,
      changedFilesCount: 4,
      insertions: 86, deletions: 21,
    };
  }

  async listBranches(cwd: string, query?: string): Promise<ReadonlyArray<BranchRefInfo>> {
    const active = this.currentBranchByCwd.get(cwd) ?? "feat/vim-key-engine";
    const all: BranchRefInfo[] = [
      { name: active, current: true, isRemote: false },
      { name: "main", current: active === "main", isRemote: false },
      { name: "feat/rpc-v2-client", current: active === "feat/rpc-v2-client", isRemote: false },
      { name: "origin/main", current: false, isRemote: true },
    ];
    if (!query?.trim()) return all;
    const q = query.trim().toLowerCase();
    return all.filter((b) => b.name.toLowerCase().includes(q));
  }

  async switchBranch(cwd: string, refName: string): Promise<void> {
    this.currentBranchByCwd.set(cwd, refName);
  }

  async createBranch(cwd: string, refName: string): Promise<void> {
    this.currentBranchByCwd.set(cwd, refName);
  }

  async gitPull(): Promise<void> {}
  async gitRunStackedAction(
    _cwd: string,
    action: GitStackedAction,
    commitMessage?: string,
  ): Promise<GitStackedActionResult> {
    const summary = commitMessage?.trim()
      ? `${action}: ${commitMessage.trim()}`
      : `Demo completed ${action.replaceAll("_", " + ")}`;
    return {
      summary,
      ...(action === "create_pr" || action === "commit_push_pr"
        ? { prUrl: "https://github.com/MBA380/vi3code/pull/42" }
        : {}),
      ...(action === "commit" || action === "commit_push" || action === "commit_push_pr"
        ? { commitSha: "b8fcff6" }
        : {}),
    };
  }
  async gitRunAction(
    cwd: string,
    action: GitStackedAction,
    commitMessage?: string,
    _threadId?: string,
    _options?: GitStackedActionOptions,
  ): Promise<string | void> {
    return (await this.gitRunStackedAction(cwd, action, commitMessage)).summary;
  }

  async listFiles(_cwd: string, query?: string): Promise<ReadonlyArray<ProjectFileEntry>> {
    const all: ProjectFileEntry[] = Object.keys(DEMO_FILES).map((path) => ({
      path,
      name: path.split("/").pop() ?? path,
      kind: "file",
    }));
    if (!query?.trim()) return all;
    const q = query.trim().toLowerCase();
    return all.filter((f) => f.path.toLowerCase().includes(q));
  }

  async browseFilesystem(partialPath: string, cwd?: string): Promise<FilesystemBrowseResult> {
    const base = cwd?.trim() ? cwd.trim() : "/home/demo";
    let raw = partialPath.trim();
    if (!raw) raw = `${base}/`;
    if (raw === "~") raw = "/home/demo";
    else if (raw.startsWith("~/")) raw = `/home/demo/${raw.slice(2)}`;
    const trailingSlash = raw.endsWith("/");
    const resolved = raw.startsWith("/") ? raw : `${base}/${raw}`;
    const normalized = normalizeDemoPath(resolved);

    let parentPath: string;
    let prefix: string;
    if (trailingSlash) {
      parentPath = normalized;
      prefix = "";
    } else if (normalized === "/") {
      parentPath = "/";
      prefix = "";
    } else {
      const idx = normalized.lastIndexOf("/");
      parentPath = idx <= 0 ? "/" : normalized.slice(0, idx);
      prefix = normalized.slice(idx + 1).toLowerCase();
    }

    const parentPrefix = parentPath === "/" ? "/" : `${parentPath}/`;
    const childNames = new Set<string>();
    for (const dir of DEMO_DIRS) {
      if (!dir.startsWith(parentPrefix)) continue;
      const rest = dir.slice(parentPrefix.length);
      if (!rest) continue;
      const name = rest.split("/")[0]!;
      if (!prefix || name.toLowerCase().startsWith(prefix)) {
        childNames.add(name);
      }
    }

    const entries = [...childNames]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        name,
        fullPath: parentPath === "/" ? `/${name}` : `${parentPath}/${name}`,
      }));

    return { parentPath, entries };
  }

  async searchContents(_cwd: string, query: string): Promise<ReadonlyArray<ContentSearchMatch>> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out: ContentSearchMatch[] = [];
    for (const [path, content] of Object.entries(DEMO_FILES)) {
      const lines = content.split("\n");
      lines.forEach((text, i) => {
        if (text.toLowerCase().includes(q)) {
          out.push({ path, line: i + 1, text: text.trim() });
        }
      });
    }
    return out;
  }

  async readFile(_cwd: string, relativePath: string): Promise<string> {
    return DEMO_FILES[relativePath] ?? `// ${relativePath}\n// Demo file contents\n`;
  }

  async openInEditor(_targetPath: string, _editor?: string, _options?: OpenInEditorOptions): Promise<void> {}

  async listPreviewSessions(threadId: string): Promise<ReadonlyArray<PreviewSessionInfo>> {
    return this.previewSessions.get(threadId) ?? [];
  }

  async openPreviewSession(threadId: string, url = "http://127.0.0.1:5173"): Promise<PreviewSessionInfo | null> {
    const session: PreviewSessionInfo = {
      threadId,
      tabId: this.nextId("tab"),
      url,
      title: url,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    };
    const curr = this.previewSessions.get(threadId) ?? [];
    this.previewSessions.set(threadId, [...curr, session]);
    this.previewListeners.forEach((listener) => listener({ type: "opened", snapshot: session }));
    return session;
  }

  async closePreviewSession(threadId: string, tabId: string): Promise<void> {
    const curr = this.previewSessions.get(threadId) ?? [];
    this.previewSessions.set(threadId, curr.filter((s) => s.tabId !== tabId));
    this.previewListeners.forEach((listener) => listener({ type: "closed", threadId, tabId }));
  }

  subscribePreviewEvents(listener: (event: PreviewStreamEvent) => void) {
    this.previewListeners.add(listener);
    return () => { this.previewListeners.delete(listener); };
  }

  async reportPreviewStatus(threadId: string, tabId: string, nav: DesktopPreviewNavStatus, canGoBack: boolean, canGoForward: boolean) {
    const sessions = this.previewSessions.get(threadId) ?? [];
    const index = sessions.findIndex((s) => s.tabId === tabId);
    const previous = sessions[index];
    if (!previous) return;
    const snapshot = { ...previous, canGoBack, canGoForward, navStatusKind: nav.kind,
      url: nav.kind === "Idle" ? "" : nav.url, title: nav.kind === "Idle" ? "Browser" : nav.title,
      loading: nav.kind === "Loading", errorDescription: nav.kind === "LoadFailed" ? nav.description : undefined };
    sessions[index] = snapshot;
    this.previewListeners.forEach((listener) => listener(nav.kind === "LoadFailed"
      ? { type: "failed", threadId, tabId, ...nav, canGoBack, canGoForward }
      : { type: "navigated", snapshot }));
  }

  subscribeTerminalMetadata(listener: (event: TerminalMetadataEvent) => void) {
    this.metadataListeners.add(listener);
    listener({ type: "snapshot", terminals: [...this.terminals.values()] });
    return () => { this.metadataListeners.delete(listener); };
  }

  attachTerminal(
    threadId: string,
    cwd: string,
    _cols: number,
    _rows: number,
    onEvent: (event: TerminalEvent) => void,
    terminalId = "term-1",
    _options?: AttachTerminalOptions,
  ): () => void {
    const key = `${threadId}:${terminalId}`;
    let set = this.terminalListeners.get(key);
    if (!set) {
      set = new Set();
      this.terminalListeners.set(key, set);
    }
    set.add(onEvent);
    this.terminalLines.set(key, "");
    if (!this.terminals.has(key)) {
      const terminal = { threadId, terminalId, status: "running" };
      this.terminals.set(key, terminal);
      this.metadataListeners.forEach((listener) => listener({ type: "upsert", terminal }));
    }
    const banner =
      `\x1b[38;5;75mvi3code\x1b[0m sandbox pty (${terminalId}) · \x1b[38;5;114m${cwd}\x1b[0m\r\n` +
      `\x1b[90mType 'help', 'git status', 'pnpm test', or 'clear'. Press Ctrl+\\ Ctrl+n to return to NORMAL.\x1b[0m\r\n\r\n` +
      `\x1b[38;5;114m❯\x1b[0m `;
    onEvent({ type: "snapshot", data: banner });
    return () => {
      set?.delete(onEvent);
    };
  }

  async writeTerminal(threadId: string, data: string, terminalId = "term-1"): Promise<void> {
    const key = `${threadId}:${terminalId}`;
    const listeners = this.terminalListeners.get(key);
    if (!listeners || listeners.size === 0) return;
    let buf = this.terminalLines.get(key) ?? "";
    const emit = (chunk: string) => {
      for (const fn of listeners) fn({ type: "output", data: chunk });
    };

    for (const ch of data) {
      if (ch === "\r" || ch === "\n") {
        const cmd = buf.trim();
        buf = "";
        emit("\r\n");
        if (cmd === "clear") {
          emit("\x1b[2J\x1b[H");
        } else if (cmd === "help") {
          emit("Sandbox commands: help, git status, pnpm test, ls, pwd, clear\r\n");
        } else if (cmd === "git status") {
          emit("On branch \x1b[32mfeat/vim-key-engine\x1b[0m\r\n  modified: src/components/StatusLine.tsx\r\n");
        } else if (cmd === "pnpm test") {
          emit("\x1b[32m✓\x1b[0m 156 tests passed.\r\n");
        } else if (cmd === "ls") {
          emit("index.html  package.json  src/  vite/  vite.config.ts\r\n");
        } else if (cmd === "pwd") {
          emit("/home/dev/.t3/worktrees/vi3code-vim-engine\r\n");
        } else if (cmd.length > 0) {
          emit(`\x1b[90m[sandbox]\x1b[0m ${cmd}\r\n`);
        }
        emit("\x1b[38;5;114m❯\x1b[0m ");
      } else if (ch === "\u007f" || ch === "\b") {
        if (buf.length > 0) {
          buf = buf.slice(0, -1);
          emit("\b \b");
        }
      } else if (ch >= " ") {
        buf += ch;
        emit(ch);
      }
    }
    this.terminalLines.set(key, buf);
  }

  async resizeTerminal(): Promise<void> {}

  async clearTerminal(threadId: string, terminalId = "term-1"): Promise<void> {
    const key = `${threadId}:${terminalId}`;
    for (const fn of this.terminalListeners.get(key) ?? []) {
      fn({ type: "cleared" });
    }
  }

  async closeTerminal(threadId: string, terminalId = "term-1"): Promise<void> {
    const key = `${threadId}:${terminalId}`;
    this.terminalListeners.delete(key);
    this.terminalLines.delete(key);
    this.terminals.delete(key);
    this.metadataListeners.forEach((listener) => listener({ type: "remove", threadId, terminalId }));
  }

  private findThread(threadId: string): ThreadShell | undefined {
    return (
      this.threads.find((t) => t.id === threadId) ??
      this.archivedThreads.find((t) => t.id === threadId)
    );
  }

  private buildOlderSettledInfo() {
    if (this.olderSettledThreads.length === 0) return null;
    const countsMap = new Map<string, number>();
    let before = new Date().toISOString();
    for (const t of this.olderSettledThreads) {
      if (!t.settledAt) continue;
      countsMap.set(t.projectId, (countsMap.get(t.projectId) ?? 0) + 1);
      if (t.settledAt < before) before = t.settledAt;
    }
    // Use a cursor strictly newer than the oldest settled items so page 1 returns all of them.
    const cutoff = new Date(
      Math.max(...this.olderSettledThreads.map((t) => Date.parse(t.settledAt ?? "") || 0)) + 1000,
    ).toISOString();
    return {
      before: cutoff,
      asOfSequence: 1,
      counts: [...countsMap.entries()].map(([projectId, count]) => ({ projectId, count })),
    };
  }

  private computeDemoSuggestion(threadId: string): PromptSuggestion | null {
    const thread = this.findThread(threadId);
    if (!thread || (thread.status !== "idle" && thread.status !== "completed")) return null;
    const run = this.runsByThread.get(threadId)?.find((r) => r.id === thread.latestRunId);
    if (run?.status !== "completed") return null;
    return {
      runId: run.id,
      text: run.ordinal === 1
        ? "Run the test suite and summarize any edge cases left to cover"
        : "Review the changes and suggest the next step",
    };
  }

  private emitPromptSuggestion(threadId: string): void {
    const set = this.promptSuggestionListeners.get(threadId);
    if (!set) return;
    const suggestion = this.computeDemoSuggestion(threadId);
    for (const listener of set) listener(suggestion);
  }

  private patchThread(threadId: string, patch: Partial<ThreadShell>): void {
    this.threads = this.threads.map((t) => (t.id === threadId ? { ...t, ...patch } : t));
    this.archivedThreads = this.archivedThreads.map((t) =>
      t.id === threadId ? { ...t, ...patch } : t,
    );
    this.emitShell({ kind: "thread.patched", location: "active", threadId, patch });
    this.emitThread(threadId, { kind: "thread.updated", patch });
    if ("status" in patch) this.emitPromptSuggestion(threadId);
  }

  private emitShell(event: ShellEvent): void {
    for (const listener of this.shellListeners) listener(event);
  }

  private emitThread(threadId: string, event: ThreadStreamEvent): void {
    const set = this.threadListeners.get(threadId);
    if (!set) return;
    for (const listener of set) listener(event);
  }
}
