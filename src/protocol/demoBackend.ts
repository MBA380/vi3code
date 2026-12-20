import type {
  BackendAdapter,
  DiffPreviewData,
  LaunchThreadOptions,
  ModelSelection,
  ProjectFileEntry,
  ProjectShell,
  ServerConfigSnapshot,
  ShellEvent,
  TerminalEvent,
  ThreadShell,
  ThreadStreamEvent,
  TurnItem,
} from "./types";

const NOW = Date.now();
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

const DEMO_PROJECTS: ProjectShell[] = [
  {
    id: "proj-vi3code",
    title: "vi3code",
    workspaceRoot: "/home/dev/projects/vi3code",
    defaultThreadEnvMode: "worktree",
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

const INITIAL_THREADS: ThreadShell[] = [
  {
    id: "thr-vim-engine",
    projectId: "proj-vi3code",
    title: "Modal Vim keybinding engine & Which-Key overlay",
    providerInstanceId: "antigravity",
    modelSelection: { instanceId: "antigravity", model: "gemini-4-neon" },
    interactionMode: "default",
    branch: "feat/vim-key-engine",
    worktreePath: "/home/dev/.t3/worktrees/vi3code-vim-engine",
    status: "running",
    activeRunId: "run-vim-2",
    latestRunId: "run-vim-2",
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
    modelSelection: { instanceId: "codex", model: "gpt-6.3-astra" },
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
    interactionMode: "default",
    branch: "feat/rpc-v2-client",
    worktreePath: "/home/dev/.t3/worktrees/vi3code-rpc-v2",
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
    interactionMode: "plan",
    branch: "feat/otel-traceparent",
    worktreePath: "/home/dev/.t3/worktrees/edge-gateway-otel",
    status: "idle",
    latestRunId: "run-otel-1",
    latestRunCompletedAt: minsAgo(18),
    lastVisitedAt: minsAgo(15),
    createdAt: minsAgo(180),
    updatedAt: minsAgo(18),
    latestVisibleMessage: {
      id: "m-otel-2",
      role: "assistant",
      text: "Drafted 4-step rollout plan for injecting traceparent headers in Envoy filter and Go gRPC interceptors.",
      updatedAt: minsAgo(18),
    },
  },
  {
    id: "thr-stripe-idemp",
    projectId: "proj-billing",
    title: "Idempotency keys for invoice finalization retries",
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-6.3-astra" },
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
];

const INITIAL_ITEMS: Record<string, TurnItem[]> = {
  "thr-vim-engine": [
    {
      id: "item-v-1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Build a rock-solid Vim keybinding engine with counted motions (`5j`, `10k`), `Ctrl+w` split navigation, `Space` Which-Key leader menu, and `:ex` commands (`:vsplit`, `:diff`, `:term`, `:theme`).",
      updatedAt: minsAgo(14),
    },
    {
      id: "item-v-2",
      type: "reasoning",
      ordinal: 2,
      status: "completed",
      title: "Designing conflict-free modal state machine",
      text: "To avoid fighting native text inputs while preserving instant Vim muscle memory:\n1. Separate NORMAL / INSERT / COMMAND / SEARCH modes explicitly.\n2. Support numeric count accumulation (`1-9`, then `0-9`) before vertical motions (`j`, `k`).\n3. Reserve `Alt+1..9` and `g1..g9` for Orca-style direct worktree index jumps so counts like `5j` never conflict.\n4. Emit structured `WhichKeyHint[]` whenever `Space`, `Ctrl+w`, or `g` is pending.",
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
      diffStr: `@@ -0,0 +1,22 @@
+export function processNormalKey(
+  state: KeyEngineState,
+  event: KeyEventLike,
+  activePane: PaneId,
+): KeyEngineStep {
+  if (event.key === "Escape" || (event.ctrlKey && event.key === "[")) {
+    return { state: INITIAL_KEY_ENGINE_STATE, action: { type: "mode.normal" }, consumed: true };
+  }
+  if (event.ctrlKey && !event.metaKey && !event.altKey) {
+    if (event.key === "h") return focus("left");
+    if (event.key === "j") return focus("down");
+    if (event.key === "k") return focus("up");
+    if (event.key === "l") return focus("right");
+  }
+  // Leader Space -> Which-Key overlay
+  if (!state.pendingKeys && !state.countBuffer && event.key === " ") {
+    return { state: { ...state, leaderActive: true, pendingKeys: "<Space>", hints: LEADER_HINTS }, action: null, consumed: true };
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
      output: ` ✓ src/vim/keyEngine.test.ts (24 tests) 18ms
   ✓ accumulates count prefixes for 5j and 12k
   ✓ handles Ctrl+w v vertical split and Ctrl+w h/j/k/l focus
   ✓ opens Space leader Which-Key hints and dispatches Space d -> diff
   ✓ parses :vsplit, :wt, :theme gruvbox, :mode plan

 Test Files  1 passed (1)
      Tests  24 passed (24)`,
      updatedAt: minsAgo(4),
    },
    {
      id: "item-v-5",
      type: "assistant_message",
      ordinal: 5,
      status: "completed",
      text: `The modal Vim engine is live and verified with **24 passing unit tests**.

### Highlights
- **Spatial pane focus**: \`Ctrl+h/j/k/l\` and \`Ctrl+w h/j/k/l\` move seamlessly between the **Sidebar**, **Primary/Split Thread Panes**, and the **Diff/Files/Terminal Inspector**.
- **Orca-inspired split worktrees**: Press \`Ctrl+w v\` (or \`Space v\`) to monitor two agent worktrees side-by-side, and \`Alt+1..9\` / \`g1..g9\` to jump directly to indexed worktrees.
- **Zero-ambiguity folds & motions**: Use \`j/k\` (with counts like \`5j\`), \`gg/G\`, \`Ctrl+d/u\`, \`Enter\`/\`za\` to toggle any tool block, \`]a\` to jump to the next thread needing attention, and \`Space\` anytime for the **Which-Key** overlay.

Try pressing **\`Space\`**, **\`:\`**, or **\`Ctrl+w v\`** right now — or press **\`i\`** to jump into the composer and send a live streaming message!`,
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
      text: "Replace the fixed-window Redis counter with an atomic Lua token-bucket script that supports 2x burst capacity without race conditions.",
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
      diffStr: `@@ -1,14 +1,23 @@
--- Fixed window increment (racy on boundary)
-local current = redis.call("INCR", KEYS[1])
-if current == 1 then
-  redis.call("PEXPIRE", KEYS[1], ARGV[1])
-end
-return current <= tonumber(ARGV[2])
+-- Atomic GCRA / Token Bucket with burst allowance
+local key = KEYS[1]
+local rate = tonumber(ARGV[1])
+local burst = tonumber(ARGV[2])
+local now_ms = tonumber(ARGV[3])
+local state = redis.call("HMGET", key, "tokens", "ts")
+local tokens = tonumber(state[1]) or burst
+local last_ts = tonumber(state[2]) or now_ms
+local elapsed = math.max(0, now_ms - last_ts)
+tokens = math.min(burst, tokens + (elapsed / 1000.0) * rate)
+if tokens < 1 then
+  return {0, math.floor(tokens)}
+end
+redis.call("HSET", key, "tokens", tokens - 1, "ts", now_ms)
+redis.call("PEXPIRE", key, math.ceil((burst / rate) * 2000))
+return {1, math.floor(tokens - 1)}`,
      updatedAt: minsAgo(10),
    },
    {
      id: "item-r-3",
      type: "approval_request",
      ordinal: 3,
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
      text: "Wire up T3 Code's Orchestration Protocol v2 over `/ws` without requiring a fork of `pingdotgg/t3code`.",
      updatedAt: minsAgo(40),
    },
    {
      id: "item-w-2",
      type: "assistant_message",
      ordinal: 2,
      status: "completed",
      text: `Connected cleanly to T3 Code's **Orchestration Protocol v2** using a self-contained Effect-RPC JSON WebSocket client:

- Auto-detects \`window.desktopBridge.getLocalEnvironmentBootstraps()\` inside **T3 Code Desktop** (\`View → Use Custom Frontend…\`).
- Exchanges bootstrap/pairing tokens via \`POST /oauth/token\` and mints short-lived WebSocket tickets via \`POST /api/auth/websocket-ticket/rpc\`.
- Opts out of wire compaction (\`compactShell: false\`) so upstream schema additions stay forward-compatible without maintaining a fork.`,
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
      text: "Added deterministic `SHA-256(org_id:invoice_id:attempt_window)` idempotency headers to `StripeClient.finalizeInvoice` and added regression tests for duplicate delivery.",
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
      { path: "src/components/WhichKeyOverlay.tsx", changeType: "change", additions: 64, deletions: 11 },
      { path: "src/components/StatusLine.tsx", changeType: "change", additions: 51, deletions: 8 },
    ],
    diff: `diff --git a/src/vim/keyEngine.ts b/src/vim/keyEngine.ts
new file mode 100644
--- /dev/null
+++ b/src/vim/keyEngine.ts
@@ -0,0 +1,26 @@
+import type { KeyEngineState, KeyEventLike, PaneId, VimAction } from "./types";
+
+export function processNormalKey(
+  state: KeyEngineState,
+  event: KeyEventLike,
+  activePane: PaneId,
+): { state: KeyEngineState; action: VimAction | null; consumed: boolean } {
+  if (event.key === "Escape" || (event.ctrlKey && event.key === "[")) {
+    return { state: INITIAL_KEY_ENGINE_STATE, action: { type: "mode.normal" }, consumed: true };
+  }
+  if (event.ctrlKey && ["h", "j", "k", "l"].includes(event.key)) {
+    const map = { h: "left", j: "down", k: "up", l: "right" } as const;
+    return {
+      state: INITIAL_KEY_ENGINE_STATE,
+      action: { type: "focus.pane", direction: map[event.key as keyof typeof map] },
+      consumed: true,
+    };
+  }
+  return { state, action: null, consumed: false };
+}
diff --git a/src/components/StatusLine.tsx b/src/components/StatusLine.tsx
--- a/src/components/StatusLine.tsx
+++ b/src/components/StatusLine.tsx
@@ -12,8 +12,14 @@
-  <div className="h-7 bg-zinc-900 px-3 flex items-center text-xs">
-    <span>{mode}</span>
+  <footer className="h-7 bg-[var(--bg-status)] border-t border-[var(--border)] flex items-center text-xs font-mono">
+    <span className={modeBadgeClass(mode)}>{mode}</span>
+    {branch && <span className="px-2 text-[var(--accent)]">⎇ {branch}</span>}
+    <span className="ml-auto px-2 text-[var(--muted)]">{pendingKeys || "NORMAL"}</span>
+  </footer>`,
  },
  "/home/dev/.t3/worktrees/edge-gateway-limiter": {
    title: "fix/redis-rate-limiter vs main",
    baseRef: "main",
    headRef: "fix/redis-rate-limiter",
    files: [
      { path: "internal/ratelimit/bucket.lua", changeType: "change", additions: 34, deletions: 19 },
      { path: "internal/ratelimit/limiter.go", changeType: "change", additions: 42, deletions: 15 },
      { path: "internal/ratelimit/limiter_test.go", changeType: "change", additions: 68, deletions: 4 },
    ],
    diff: `diff --git a/internal/ratelimit/bucket.lua b/internal/ratelimit/bucket.lua
--- a/internal/ratelimit/bucket.lua
+++ b/internal/ratelimit/bucket.lua
@@ -1,9 +1,18 @@
-local current = redis.call("INCR", KEYS[1])
-if current == 1 then
-  redis.call("PEXPIRE", KEYS[1], ARGV[1])
-end
-return current <= tonumber(ARGV[2])
+local key = KEYS[1]
+local rate = tonumber(ARGV[1])
+local burst = tonumber(ARGV[2])
+local now_ms = tonumber(ARGV[3])
+local state = redis.call("HMGET", key, "tokens", "ts")
+local tokens = tonumber(state[1]) or burst
+local last_ts = tonumber(state[2]) or now_ms
+local elapsed = math.max(0, now_ms - last_ts)
+tokens = math.min(burst, tokens + (elapsed / 1000.0) * rate)
+if tokens < 1 then
+  return {0, math.floor(tokens)}
+end
+redis.call("HSET", key, "tokens", tokens - 1, "ts", now_ms)
+return {1, math.floor(tokens - 1)}`,
  },
};

const DEMO_FILES: Record<string, string> = {
  "src/vim/keyEngine.ts": `// Pure Vim modal keybinding state machine for vi3code
export const LEADER_HINTS = [
  { key: "Space", label: "Fuzzy Switcher" },
  { key: "v", label: "Split Vertical (Orca 2-pane)" },
  { key: "d", label: "Diff Inspector" },
  { key: "t", label: "Worktree Terminal" },
  { key: "m", label: "Model Picker" },
  { key: "a", label: "Next Needs-Attention Thread" },
  { key: "?", label: "Keybinding Reference" },
];\n`,
  "src/protocol/rpcClient.ts": `// Zero-dependency Effect-RPC v4 WebSocket JSON client
// Connects directly to T3 Code /ws?orchestrationProtocol=2
export class EffectRpcSocket {
  // Supports Request, Ack, Interrupt, Ping/Pong, Chunk, Exit frames
}\n`,
  "internal/ratelimit/bucket.lua": `-- Atomic Redis Token Bucket script
local key = KEYS[1]
local rate = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
-- Refills proportionally to elapsed milliseconds\n`,
  "README.md": `# vi3code\n\nKeyboard-first, Vim-native custom frontend for T3 Code.\nZero fork required — speaks Orchestration Protocol v2 directly.\n`,
};

export class DemoBackend implements BackendAdapter {
  readonly mode = "demo" as const;
  readonly label = "Interactive Sandbox";
  private projects = [...DEMO_PROJECTS];
  private threads = INITIAL_THREADS.map((t) => ({ ...t }));
  private archivedThreads: ThreadShell[] = [];
  private itemsByThread = new Map<string, TurnItem[]>(
    Object.entries(INITIAL_ITEMS).map(([k, v]) => [k, v.map((i) => ({ ...i }))]),
  );
  private shellListeners = new Set<(ev: ShellEvent) => void>();
  private threadListeners = new Map<string, Set<(ev: ThreadStreamEvent) => void>>();
  private terminalListeners = new Map<string, Set<(ev: TerminalEvent) => void>>();
  private terminalLines = new Map<string, string>();
  private activeTimers = new Set<ReturnType<typeof setTimeout>>();

  async connect(): Promise<void> {
    return Promise.resolve();
  }

  disconnect(): void {
    for (const timer of this.activeTimers) clearTimeout(timer);
    this.activeTimers.clear();
    this.shellListeners.clear();
    this.threadListeners.clear();
    this.terminalListeners.clear();
  }

  async getServerConfig(): Promise<ServerConfigSnapshot> {
    return {
      environmentId: "demo-sandbox",
      label: "Interactive Sandbox",
      cwd: "/home/dev/projects/vi3code",
      hostname: "vi3code-demo",
      providers: [
        {
          instanceId: "antigravity",
          driverKind: "antigravity",
          displayName: "Antigravity",
          enabled: true,
          models: [
            { id: "gemini-4-neon", label: "Gemini Neon", favorite: true },
            { id: "gemini-helium", label: "Gemini Helium" },
            { id: "gemini-4-carbon", label: "Gemini Carbon" },
          ],
        },
        {
          instanceId: "codex",
          driverKind: "codex",
          displayName: "Codex",
          enabled: true,
          models: [
            { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", favorite: true },
            { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
          ],
        },
        {
          instanceId: "claudeAgent",
          driverKind: "claudeAgent",
          displayName: "Claude",
          enabled: true,
          models: [
            { id: "claude-opus-5-5", label: "Claude Opus 5.5", favorite: true },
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
      },
    });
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
      onEvent({
        kind: "snapshot",
        projection: {
          thread,
          items: this.itemsByThread.get(threadId) ?? [],
          updatedAt: thread.updatedAt,
        },
      });
    }
    return () => {
      set?.delete(onEvent);
    };
  }

  async sendMessage(threadId: string, text: string): Promise<void> {
    const thread = this.findThread(threadId);
    if (!thread) return;
    const list = this.itemsByThread.get(threadId) ?? [];
    const nextOrd = (list[list.length - 1]?.ordinal ?? 0) + 1;
    const userItem: TurnItem = {
      id: `demo-user-${Date.now()}`,
      type: "user_message",
      ordinal: nextOrd,
      status: "completed",
      text,
      updatedAt: new Date().toISOString(),
    };
    list.push(userItem);
    this.itemsByThread.set(threadId, list);
    this.emitThread(threadId, { kind: "item.upserted", item: userItem });

    const runId = `demo-run-${Date.now()}`;
    this.patchThread(threadId, {
      status: "running",
      activeRunId: runId,
      latestRunId: runId,
      updatedAt: new Date().toISOString(),
    });

    const assistantId = `demo-asst-${Date.now()}`;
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

    const reply = `Got it — processing **"${text.slice(0, 72)}"** inside \`${thread.branch ?? "main"}\`.\n\n- **Sandbox stream**: Real T3 Code servers stream live \`text-delta\` chunks over Orchestration Protocol v2.\n- Connect your running T3 Code Desktop or local server via **\`:connect\`** (or \`Space c\`) to execute real agent turns, worktrees, diffs, and PTY terminals.`;
    const words = reply.split(" ");
    let idx = 0;

    const tick = () => {
      if (this.findThread(threadId)?.status !== "running") return;
      if (idx < words.length) {
        const chunk = (idx === 0 ? "" : " ") + words[idx]!;
        idx += 1;
        const curr = list.find((i) => i.id === assistantId);
        if (curr && curr.type === "assistant_message") {
          (curr as { text: string }).text += chunk;
        }
        this.emitThread(threadId, {
          kind: "text-delta",
          target: "turn-item",
          id: assistantId,
          chunk,
        });
        const t = setTimeout(tick, 28);
        this.activeTimers.add(t);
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
        this.patchThread(threadId, {
          status: "idle",
          activeRunId: null,
          latestRunCompletedAt: new Date().toISOString(),
          latestVisibleMessage: {
            id: assistantId,
            role: "assistant",
            text: reply.slice(0, 120),
            updatedAt: new Date().toISOString(),
          },
        });
      }
    };

    const startTimer = setTimeout(tick, 180);
    this.activeTimers.add(startTimer);
  }

  async stopThread(threadId: string): Promise<void> {
    this.patchThread(threadId, { status: "idle", activeRunId: null });
  }

  async respondToRequest(
    threadId: string,
    requestId: string,
    decision: "accept" | "acceptForSession" | "decline" | "cancel",
  ): Promise<void> {
    const list = this.itemsByThread.get(threadId) ?? [];
    const reqIndex = list.findIndex(
      (i) => (i.type === "approval_request" || i.type === "user_input_request") && i.requestId === requestId,
    );
    if (reqIndex >= 0) {
      const existing = list[reqIndex]!;
      const updated: TurnItem = {
        ...existing,
        status: decision === "decline" || decision === "cancel" ? "cancelled" : "completed",
      };
      list[reqIndex] = updated;
      this.emitThread(threadId, { kind: "item.upserted", item: updated });
    }
    const nextOrd = (list[list.length - 1]?.ordinal ?? 0) + 1;
    const outcome: TurnItem =
      decision === "decline" || decision === "cancel"
        ? {
            id: `demo-dec-${Date.now()}`,
            type: "system_notice",
            ordinal: nextOrd,
            status: "completed",
            level: "warning",
            message: "Approval declined by user. Standing by for next instruction.",
          }
        : {
            id: `demo-cmd-${Date.now()}`,
            type: "command_execution",
            ordinal: nextOrd,
            status: "completed",
            description: "Redis token-bucket benchmark",
            input: "go test -bench=BenchmarkTokenBucket -benchmem ./internal/ratelimit/...",
            exitCode: 0,
            output: `goos: linux\ngoarch: amd64\nBenchmarkTokenBucket-16    184210    6142 ns/op    112 B/op    3 allocs/op\nPASS\nok  edge-gateway/internal/ratelimit  1.412s`,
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

  async launchThread(options: LaunchThreadOptions): Promise<string> {
    const id = `thr-demo-${Date.now().toString(36)}`;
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
      interactionMode: options.interactionMode ?? "default",
      branch: options.worktree ? `feat/${slug || "worktree"}` : "main",
      worktreePath: options.worktree ? `/home/dev/.t3/worktrees/${slug || id}` : null,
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
    const now = new Date().toISOString();
    switch (action.type) {
      case "pin":
        this.patchThread(threadId, { pinnedAt: action.pinned ? now : null });
        break;
      case "settle":
        this.patchThread(threadId, { settledAt: action.settled ? now : null });
        break;
      case "archive": {
        const found = this.threads.find((t) => t.id === threadId);
        if (action.archived && found) {
          this.threads = this.threads.filter((t) => t.id !== threadId);
          const archived = { ...found, archivedAt: now };
          this.archivedThreads = [archived, ...this.archivedThreads];
          this.emitShell({ kind: "thread.removed", location: "active", threadId });
          this.emitShell({ kind: "thread.updated", location: "archive", thread: archived });
        } else if (!action.archived) {
          const arch = this.archivedThreads.find((t) => t.id === threadId);
          if (arch) {
            this.archivedThreads = this.archivedThreads.filter((t) => t.id !== threadId);
            const restored = { ...arch, archivedAt: null };
            this.threads = [restored, ...this.threads];
            this.emitShell({ kind: "thread.removed", location: "archive", threadId });
            this.emitShell({ kind: "thread.updated", location: "active", thread: restored });
          }
        }
        break;
      }
      case "rename":
        this.patchThread(threadId, { title: action.title });
        break;
      case "model":
        this.patchThread(threadId, {
          modelSelection: action.modelSelection,
          providerInstanceId: action.modelSelection.instanceId,
        });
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
    return (
      DEMO_DIFFS[cwd] ??
      DEMO_DIFFS["/home/dev/.t3/worktrees/vi3code-vim-engine"]!
    );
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

  async readFile(_cwd: string, relativePath: string): Promise<string> {
    return DEMO_FILES[relativePath] ?? `// ${relativePath}\n// Demo file contents\n`;
  }

  attachTerminal(
    threadId: string,
    cwd: string,
    _cols: number,
    _rows: number,
    onEvent: (event: TerminalEvent) => void,
  ): () => void {
    let set = this.terminalListeners.get(threadId);
    if (!set) {
      set = new Set();
      this.terminalListeners.set(threadId, set);
    }
    set.add(onEvent);
    this.terminalLines.set(threadId, "");
    const banner =
      `\x1b[38;5;75mvi3code\x1b[0m sandbox pty · \x1b[38;5;114m${cwd}\x1b[0m\r\n` +
      `\x1b[90mType 'help', 'git status', 'pnpm test', or 'clear'. Press Ctrl+\\ Ctrl+n to return to NORMAL mode.\x1b[0m\r\n\r\n` +
      `\x1b[38;5;114m❯\x1b[0m `;
    onEvent({ type: "snapshot", data: banner });
    return () => {
      set?.delete(onEvent);
    };
  }

  async writeTerminal(threadId: string, data: string): Promise<void> {
    const listeners = this.terminalListeners.get(threadId);
    if (!listeners || listeners.size === 0) return;
    let buf = this.terminalLines.get(threadId) ?? "";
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
          emit("Available sandbox commands: help, git status, pnpm test, ls, pwd, clear\r\n");
        } else if (cmd === "git status") {
          emit(
            "On branch \x1b[32mfeat/vim-key-engine\x1b[0m\r\n" +
              "Changes not staged for commit:\r\n" +
              "  \x1b[33mmodified:\x1b[0m   src/components/StatusLine.tsx\r\n" +
              "  \x1b[32mnew file:\x1b[0m   src/vim/keyEngine.ts\r\n",
          );
        } else if (cmd === "pnpm test") {
          emit("\x1b[32m✓\x1b[0m src/vim/keyEngine.test.ts (24 tests) 18ms\r\n\x1b[32mAll tests passed.\x1b[0m\r\n");
        } else if (cmd === "ls") {
          emit("index.html  package.json  src/  vite/  vite.config.ts\r\n");
        } else if (cmd === "pwd") {
          emit("/home/dev/.t3/worktrees/vi3code-vim-engine\r\n");
        } else if (cmd.length > 0) {
          emit(`\x1b[90m[sandbox]\x1b[0m executed: ${cmd}\r\n`);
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
    this.terminalLines.set(threadId, buf);
  }

  async resizeTerminal(): Promise<void> {}

  private findThread(threadId: string): ThreadShell | undefined {
    return (
      this.threads.find((t) => t.id === threadId) ??
      this.archivedThreads.find((t) => t.id === threadId)
    );
  }

  private patchThread(threadId: string, patch: Partial<ThreadShell>): void {
    this.threads = this.threads.map((t) => (t.id === threadId ? { ...t, ...patch } : t));
    this.archivedThreads = this.archivedThreads.map((t) =>
      t.id === threadId ? { ...t, ...patch } : t,
    );
    this.emitShell({ kind: "thread.patched", location: "active", threadId, patch });
    this.emitThread(threadId, { kind: "thread.updated", patch });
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
