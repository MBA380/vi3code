import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveThreadExecution } from "../state/store";
import { T3LiveBackend, deriveTitleSeed } from "./t3Connection";
import type { ShellEvent } from "./types";

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = 0;
  sent: string[] = [];
  private listeners = new Map<string, Set<(ev: unknown) => void>>();

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  addEventListener(type: string, fn: (ev: unknown) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
  }

  open() {
    this.readyState = MockWebSocket.OPEN;
    for (const fn of this.listeners.get("open") ?? []) fn({});
  }

  receive(payload: unknown) {
    for (const fn of this.listeners.get("message") ?? []) {
      fn({ data: JSON.stringify(payload) });
    }
  }
}

describe("T3LiveBackend", () => {

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ticket: "test-ticket" }),
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function connect() {
    const backend = new T3LiveBackend({
      mode: "remote",
      label: "local",
      httpBaseUrl: "http://127.0.0.1:3773",
      bearerToken: "tok",
    });

    const connectPromise = backend.connect();
    await vi.waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
    const ws = MockWebSocket.instances[0]!;
    ws.open();
    await connectPromise;

    return { backend, ws };
  }

  it("emits project.updated instead of wiping threads on resolvedRepositoryIdentityRoots enrichment snapshots", async () => {
    const { backend, ws } = await connect();
    const events: ShellEvent[] = [];
    backend.subscribeShell((ev) => events.push(ev));

    // 1. Initial authoritative snapshot with real threads
    ws.receive({
      _tag: "Chunk",
      requestId: "1",
      values: [
        {
          kind: "snapshot",
          snapshot: {
            snapshotSequence: 42,
            projects: [{ id: "p1", title: "app", workspaceRoot: "/repo" }],
            threads: [
              { id: "t1", projectId: "p1", title: "Existing thread", status: "idle", createdAt: "2026-01-01T00:00:00Z" },
            ],
            archivedThreads: [],
          },
        },
      ],
    });

    // 2. Follow-up enrichment snapshot with resolvedRepositoryIdentityRoots and empty threads: []
    ws.receive({
      _tag: "Chunk",
      requestId: "1",
      values: [
        {
          kind: "snapshot",
          resolvedRepositoryIdentityRoots: ["/repo"],
          snapshot: {
            snapshotSequence: 42,
            projects: [{ id: "p1", title: "app", workspaceRoot: "/repo" }],
            threads: [],
            archivedThreads: [],
          },
        },
      ],
    });

    expect(events).toHaveLength(2);
    expect(events[0]?.kind).toBe("snapshot");
    if (events[0]?.kind === "snapshot") {
      expect(events[0].snapshot.threads).toHaveLength(1);
    }
    expect(events[1]?.kind).toBe("project.updated");
    backend.disconnect();
  });
  it("settles Git streams on success, failure, or early exit and releases subscriptions", async () => {
    const { backend, ws } = await connect();
    const success = backend.gitRunAction("/repo", "commit");
    ws.receive({ _tag: "Chunk", requestId: "1", values: [
      { kind: "action_started" },
      { kind: "action_finished", result: { toast: { title: "Committed changes" } } },
    ] });
    await expect(success).resolves.toBe("Committed changes");
    const failure = backend.gitRunAction("/repo", "commit_push");
    ws.receive({ _tag: "Chunk", requestId: "2", values: [{ kind: "action_failed", message: "Push failed" }] });
    await expect(failure).rejects.toThrow("Push failed");
    for (const requestId of ["1", "2"]) {
      expect(ws.sent.map((frame) => JSON.parse(frame))).toEqual(expect.arrayContaining([
        { _tag: "Ack", requestId },
        { _tag: "Interrupt", requestId },
      ]));
    }
    const early = backend.gitRunAction("/repo", "commit");
    ws.receive({ _tag: "Exit", requestId: "3", exit: { _tag: "Success" } });
    await expect(early).resolves.toBeUndefined();
    const error = backend.gitRunAction("/repo", "commit");
    ws.receive({ _tag: "Exit", requestId: "4", exit: { _tag: "Failure", cause: "offline" } });
    await expect(error).rejects.toThrow("offline");
    backend.disconnect();
  });

  it("reads nested terminal history and forwards restart and close", async () => {
    const { backend, ws } = await connect();
    const receive = vi.fn();
    backend.attachTerminal("t", "/repo", 80, 24, receive);
    ws.receive({ _tag: "Chunk", requestId: "1", values: [
      { type: "snapshot", snapshot: { history: "first" }, history: "stale" },
      { type: "restarted", snapshot: { history: "second" } },
      { type: "closed" },
    ] });
    expect(receive.mock.calls.flat()).toEqual([
      { type: "snapshot", data: "first" },
      { type: "restarted", data: "second" },
      { type: "closed" },
    ]);
    backend.disconnect();
  });

  it("maps content search lines and converts match starts to one-based columns", async () => {
    const { backend, ws } = await connect();
    const result = backend.searchContents("/repo", "abc");
    ws.receive({ _tag: "Exit", requestId: "1", exit: { _tag: "Success", value: {
      matches: [{ path: "a", lineNumber: 7, lineContent: "  abc", matchRanges: [{ start: 2 }] }],
    } } });
    await expect(result).resolves.toEqual([{ path: "a", line: 7, column: 3, text: "  abc" }]);
    backend.disconnect();
  });

  it("decodes thread records, updates, and mirrored deltas", async () => {
    const { backend, ws } = await connect();
    const receive = vi.fn();
    backend.subscribeThread("t", receive);
    const message = { id: "m", role: "assistant", text: "a", streaming: true };
    const plan = { id: "p", markdown: "b" };
    const delta = { kind: "text-delta", target: "message", id: "m", mirrorItemId: "i",
      offset: 1, chunk: "c", updatedAt: "now", mirrorUpdatedAt: "later", done: true };
    ws.receive({ _tag: "Chunk", requestId: "1", values: [
      { kind: "snapshot", projection: { messages: [message], plans: [plan] } },
      { kind: "event", event: { type: "message.updated", payload: message } },
      { kind: "event", event: { type: "plan.updated", payload: plan } },
      delta,
    ] });
    expect(receive.mock.calls.flat()).toEqual([
      { kind: "snapshot", projection: expect.objectContaining({ messages: [message], plans: [plan] }) },
      { kind: "message.updated", message },
      { kind: "plan.updated", plan },
      delta,
    ]);
    backend.disconnect();
  });

  function complete(ws: MockWebSocket, requestId: string, value?: unknown) {
    ws.receive({ _tag: "Exit", requestId, exit: { _tag: "Success", value } });
  }

  function requestsFor(ws: MockWebSocket, tag: string) {
    return ws.sent.map((frame) => JSON.parse(frame)).filter((frame) => frame.tag === tag);
  }

  it("retains live provider context and task lists without markdown", async () => {
    const { backend, ws } = await connect();
    const receive = vi.fn();
    const provider = {
      id: "pt",
      providerInstanceId: "codex",
      lastRunOrdinal: 2,
      contextUsage: { usedTokens: 1024 },
    };
    const plan = { id: "todo", kind: "todo_list", steps: [{ text: "Review diff", status: "running" }] };
    const updated = { ...provider, contextUsage: { usedTokens: 4096 } };
    backend.subscribeThread("t", receive);
    ws.receive({
      _tag: "Chunk",
      requestId: "1",
      values: [
        { kind: "snapshot", projection: { providerThreads: [provider], plans: [plan] } },
        { kind: "event", event: { type: "provider-thread.updated", payload: updated } },
        { kind: "event", event: { type: "plan.updated", payload: plan } },
      ],
    });
    expect(receive.mock.calls.flat()).toEqual([
      {
        kind: "snapshot",
        projection: expect.objectContaining({ providerContexts: [provider], plans: [plan] }),
      },
      { kind: "provider-context", context: updated },
      { kind: "plan.updated", plan },
    ]);
    backend.disconnect();
  });

  it("combines local change counts with incremental remote updates", async () => {
    const { backend, ws } = await connect();
    const receive = vi.fn();
    const stop = backend.subscribeVcs("/repo", receive);
    const [request] = requestsFor(ws, "subscribeVcsStatus");
    expect(request.payload).toMatchObject({ cwd: "/repo", omitWorkingTreeFiles: true });
    const local = {
      isRepo: true,
      refName: "main",
      workingTree: { fileCount: 2, insertions: 8, deletions: 4 },
    };
    ws.receive({
      _tag: "Chunk",
      requestId: request.id,
      values: [
        { _tag: "snapshot", local, remote: null },
        { _tag: "remoteUpdated", remote: { aheadCount: 1, behindCount: 0, pr: { number: 42 } } },
        { _tag: "localUpdated", local: { ...local, workingTree: { fileCount: 0 } } },
      ],
    });
    expect(receive.mock.calls[1][0]).toMatchObject({
      branch: "main",
      changedFilesCount: 2,
      insertions: 8,
      deletions: 4,
      pr: { number: 42 },
    });
    expect(receive.mock.calls[2][0]).toMatchObject({
      changedFilesCount: 0,
      hasWorkingTreeChanges: false,
      ahead: 1,
    });
    stop();
    backend.disconnect();
  });

  it("subscribes to server and schedule lists and stops updates on unmount", async () => {
    const { backend, ws } = await connect();
    const servers = vi.fn();
    const tasks = vi.fn();
    const stopServers = backend.subscribeServers(servers);
    const stopTasks = backend.subscribeAutomations(tasks);
    const send = () => {
      ws.receive({
        _tag: "Chunk",
        requestId: requestsFor(ws, "subscribeDiscoveredLocalServers")[0].id,
        values: [{ servers: [{ port: 8443 }] }],
      });
      ws.receive({
        _tag: "Chunk",
        requestId: requestsFor(ws, "scheduledTasks.subscribe")[0].id,
        values: [{ tasks: [{ id: "a" }] }],
      });
    };
    send();
    stopServers();
    stopTasks();
    send();
    expect(servers.mock.calls).toEqual([[[{ port: 8443 }]]]);
    expect(tasks.mock.calls).toEqual([[[{ id: "a" }]]]);
    backend.disconnect();
  });

  it("requests history for the selected period on demand", async () => {
    const { backend, ws } = await connect();
    const result = backend.getUsageSummary(1);
    const [request] = requestsFor(ws, "server.getUsageSummary");
    expect(request.payload).toEqual({
      sinceDay: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      untilDay: expect.any(String),
      sinceTime: expect.any(String),
      untilTime: expect.any(String),
      resolution: "hour",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      awaitRefresh: true,
    });
    complete(ws, request.id, { buckets: [] });
    await expect(result).resolves.toMatchObject({ buckets: [], range: { resolution: "hour", sinceTime: request.payload.sinceTime } });
    backend.disconnect();
  });

  it("sends question-specific files and exact answers through the request, without an approval decision", async () => {
    const { backend, ws } = await connect();
    const image = { name: "trace.png", mimeType: "image/png", sizeBytes: 3 };
    const result = backend.respondToRequest(
      "t",
      "r",
      "accept",
      undefined,
      { q: " x " },
      {
        q: [{ ...image, dataUrl: "data:image/png;base64,YWJj" }],
      },
    );
    const [upload] = requestsFor(ws, "assets.persistChatAttachments");
    const file = { ...image, id: "image1", type: "image" };
    complete(ws, upload.id, { attachments: [file] });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));
    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload).toMatchObject({
      type: "runtime-request.respond",
      threadId: "t",
      requestId: "r",
      answers: { q: " x " },
      attachmentsByQuestionId: { q: [file] },
    });
    expect(dispatch.payload).not.toHaveProperty("decision");
    complete(ws, dispatch.id);
    await result;
    backend.disconnect();
  });
  it("uploads a recording through a signed URL before dispatching its file reference", async () => {
    const { backend, ws } = await connect();
    const meta = { name: "recording-1.wav", mimeType: "audio/wav", sizeBytes: 3 };
    const sending = backend.sendMessage("t", "", {
      attachments: [{ ...meta, dataUrl: "data:audio/wav;base64,YWJj" }],
    });
    const [upload] = requestsFor(ws, "attachments.createUploadUrl");
    expect(upload.payload).toEqual({ ...meta, type: "file" });
    complete(ws, upload.id, { relativeUrl: "/api/attachments/upload/test", attachmentId: "file-1" });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:3773/api/attachments/upload/test",
      expect.objectContaining({ method: "POST", body: new Uint8Array([97,98,99]) }));
    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload.attachments).toEqual([{ ...meta, type: "file", id: "file-1" }]);
    expect(dispatch.payload.titleSeed).toBe("Voice note");
    complete(ws, dispatch.id);
    await sending;
    backend.disconnect();
  });

  it("includes titleSeed on message.dispatch so T3 Code auto-names new threads", async () => {
    const { backend, ws } = await connect();
    const sending = backend.sendMessage("thr-new", "  hello\n   world  ");
    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload).toMatchObject({
      type: "message.dispatch",
      threadId: "thr-new",
      text: "  hello\n   world  ",
      titleSeed: "hello world",
    });
    complete(ws, dispatch.id);
    await sending;
    expect(deriveTitleSeed("x".repeat(120))).toHaveLength(80);
    expect(deriveTitleSeed("", [{ name: "shot.png", mimeType: "image/png" }])).toBe("Attached image");
    backend.disconnect();
  });

  it("aborts dispatch and releases a failed voice upload", async () => {
    const { backend, ws } = await connect();
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, {status: 500}));
    const sending = backend.sendMessage("t", "keep me", {
      attachments: [{ name: "test.wav", mimeType: "audio/wav", dataUrl: "data:audio/wav;base64,YQ==" }],
    });
    const [upload] = requestsFor(ws, "attachments.createUploadUrl");
    complete(ws, upload.id, { relativeUrl: "/api/attachments/upload/test", attachmentId: "file-2" });
    await expect(sending).rejects.toThrow("Voice upload failed");
    expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(0);
    const [cleanup] = requestsFor(ws, "attachments.delete");
    expect(cleanup.payload).toEqual({ attachmentId: "file-2" });
    complete(ws, cleanup.id);
    backend.disconnect();
  });

  it("reads audio support and applies project and server defaults to new threads", async () => {
    const { backend, ws } = await connect();
    const reading = backend.getServerConfig();
    complete(ws, requestsFor(ws, "server.getConfig")[0].id, {
      providers: [{ instanceId: "codex", models: [{ slug: "astra", supportsAudioInput: true }] }],
      settings: {
        defaultRuntimeMode: "approval-required",
        defaultModelSelection: { instanceId: "codex", model: "astra" },
        projectSettingsOverrides: { p: { defaultThreadEnvMode: "worktree" } },
      },
    });
    expect((await reading).providers[0].models[0].supportsAudioInput).toBe(true);
    const launched = backend.launchThread({projectId:"p", title:"New"});
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.launchThread")).toHaveLength(1));
    const [launch] = requestsFor(ws, "orchestration.launchThread");
    expect(launch.payload).toMatchObject({runtimeMode:"approval-required",workspaceStrategy:{type:"worktree"},
      modelSelection:{model:"astra",instanceId:"codex"}});
    complete(ws, launch.id, {threadId:"new"});
    await launched;
    backend.disconnect();
  });

  it("persists image bytes before dispatch and encodes model options", async () => {
    const { backend, ws } = await connect();
    const image = { id: "i", name: "photo.png", mimeType: "image/png", sizeBytes: 3, type: "image" };
    const upload = { ...image, dataUrl: "data:image/png;base64,YWJj" };
    const sending = backend.sendMessage("t", "hello", {
      attachments: [upload],
      modelSelection: { model: "m", options: { effort: "high", fast: false, blank: " ", bad: 2 } },
    });
    const [persist] = requestsFor(ws, "assets.persistChatAttachments");
    expect(persist.payload).toEqual({ threadId: "t", messageId: expect.any(String), attachments: [upload] });
    expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(0);
    complete(ws, persist.id, { attachments: [image] });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));
    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload).toMatchObject({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      messageId: persist.payload.messageId,
      modelSelection: { options: [{ id: "effort", value: "high" }, { id: "fast", value: false }] },
    });
    expect(dispatch.payload.attachments).toEqual([image]);
    complete(ws, dispatch.id);
    await sending;
    backend.disconnect();
  });

  it("includes required creation fields on thread.fork and uses root workspaceStrategy on launchThread", async () => {
    const { backend, ws } = await connect();
    const forking = backend.forkThread("t-parent");
    const [projReq] = requestsFor(ws, "orchestration.getThreadProjection");
    complete(ws, projReq.id, { runs: [{ id: "run-1" }] });
    await Promise.resolve();
    const [forkReq] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(forkReq.payload).toMatchObject({
      type: "thread.fork",
      sourceThreadId: "t-parent",
      createdBy: "user",
      creationSource: "web",
    });
    complete(ws, forkReq.id, {});
    await forking;

    const launching = backend.launchThread({ projectId: "proj-1", title: "New chat", worktree: false });
    const [cfgReq] = requestsFor(ws, "server.getConfig");
    complete(ws, cfgReq.id, { providers: [{ instanceId: "inst-1", models: [{ id: "m-1" }] }] });
    await new Promise((r) => setTimeout(r, 0));
    const [launchReq] = requestsFor(ws, "orchestration.launchThread");
    expect(launchReq.payload).toMatchObject({
      projectId: "proj-1",
      title: "New chat",
      creationSource: "web",
      workspaceStrategy: { type: "root" },
    });
    complete(ws, launchReq.id, { threadId: "t-new" });
    await expect(launching).resolves.toBe("t-new");
    backend.disconnect();
  });

  it("bounds global search and decodes matches without inventing titles", async () => {
    const { backend, ws } = await connect();
    await expect(backend.searchThreads(" a ")).resolves.toEqual([]);
    expect(ws.sent).toEqual([]);
    const result = backend.searchThreads("  " + "x".repeat(201));
    const [request] = requestsFor(ws, "orchestration.searchThreads");
    expect(request.payload.query).toBe("x".repeat(200));
    const match = { threadId: "t", projectId: "p", snippet: "hello", branch: "main" };
    complete(ws, request.id, { matches: [match] });
    await expect(result).resolves.toEqual([{ ...match, title: "" }]);
    backend.disconnect();
  });

  it("reads initial limits, tracks pushed usage and requests limits-only refreshes", async () => {
    const { backend, ws } = await connect();
    const providers = (usedPercent: number) => [{
      instanceId: "codex-work", driver: "codex", displayName: "Work", enabled: true,
      usageLimits: { windows: [{ id: "primary", label: "Session", kind: "session", usedPercent }] },
    }];
    const initial = backend.getServerConfig();
    complete(ws, "1", { providers: providers(10) });
    expect((await initial).usageProviders?.[0].windows[0].usedPercent).toBe(10);
    const changed = vi.fn();
    const stop = backend.subscribeUsage(changed);
    const [stream] = requestsFor(ws, "subscribeServerConfig");
    ws.receive({ _tag: "Chunk", requestId: stream.id, values: [
      { type: "snapshot", config: { providers: providers(12) } },
      { type: "settingsUpdated", payload: {} },
      { type: "providerStatuses", payload: { providers: providers(37) } },
    ] });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(changed.mock.calls[1][0][0]).toMatchObject({
      label: "Work", instanceId: "codex-work", windows: [{ usedPercent: 37 }],
    });
    const refresh = backend.refreshUsage(true);
    const [request] = requestsFor(ws, "server.refreshProviders");
    expect(request.payload).toMatchObject({ limitsOnly: true, fresh: true, omitProviders: true });
    complete(ws, request.id, { providers: [] });
    await refresh;
    stop();
    expect(JSON.parse(ws.sent.at(-1)!)).toEqual({ _tag: "Interrupt", requestId: stream.id });
    backend.disconnect();
  });

  it("decodes shared and inline provider option descriptors", async () => {
    const { backend, ws } = await connect();
    const result = backend.getServerConfig();
    const options = [{ id: "low", label: "Low" }, { id: "high", label: "High", isDefault: true }];
    complete(ws, "1", { modelCapabilityProfiles: { p: [{ type: "select", id: "effort", role: "reasoning", options }] },
      providers: [{ models: [
        { id: "one", capabilities: { optionProfileId: "p" } },
        { id: "two", capabilities: { optionDescriptors: [{ type: "boolean", id: "fast", currentValue: true }] } },
      ] }] });
    expect((await result).providers[0]?.models).toMatchObject([
      { options: [{ type: "select", role: "reasoning", default: "high", values: ["low", "high"], options }] },
      { options: [{ type: "boolean", default: true, values: [true, false], currentValue: true }] },
    ]);
    backend.disconnect();
  });

  it("uses local refName and fileCount even with partial files", async () => {
    const { backend, ws } = await connect();
    const result = backend.getVcsStatus("/repo");
    complete(ws, "1", { local: { refName: "topic", workingTree: { files: [], fileCount: 7 } } });
    await expect(result).resolves.toMatchObject({ branch: "topic", changedFilesCount: 7, hasWorkingTreeChanges: true });
    backend.disconnect();
  });

  it("serializes large terminal writes without splitting surrogate pairs", async () => {
    const { backend, ws } = await connect();
    const data = "a".repeat(59999) + "🚀" + "b".repeat(8000);
    const result = backend.writeTerminal("t", data, "term");
    const writes = () => requestsFor(ws, "terminal.write");
    expect(writes()).toHaveLength(1);
    expect(writes()[0].payload.data).toHaveLength(59999);
    complete(ws, writes()[0].id);
    await Promise.resolve();
    expect(writes()[1].payload.data.startsWith("🚀")).toBe(true);
    expect(writes().map((w) => w.payload.data).join("")).toBe(data);
    complete(ws, writes()[1].id);
    await result;
    backend.disconnect();
  });

  it("preserves rich turn items and normalizes model selections in snapshots", async () => {
    const { backend, ws } = await connect();
    const receive = vi.fn();
    backend.subscribeThread("t", receive);
    const attachments = [{ id: "a", type: "image", name: "test", path: "/img", mimeType: "image/png", sizeBytes: 8 }];
    const items = [
      { id: "1", type: "user_message", attachments },
      { id: "2", type: "assistant_message", attachments },
      { id: "3", type: "secret_request", label: "Key", reason: "Login", pageUrl: "https://example.org",
        secretStatus: "pending", fields: [{ name: "key" }] },
      { id: "4", type: "user_input_request", questions: [{ multiSelect: true, required: false,
        minSelections: 1, allowCustomAnswer: true, initialAnswer: "x",
        options: [{ label: "X", value: "x", description: "Choose X", preview: "x" }] }] },
    ];
    ws.receive({ _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot", projection: {
      thread: { modelSelection: { model: "m", options: [{ id: "fast", value: false }] } }, turnItems: items,
    } }] });
    expect(receive.mock.calls[0]?.[0].projection).toMatchObject({
      items, thread: { modelSelection: { model: "m", options: { fast: false } } },
    });
    backend.disconnect();
  });

  it("bounds shell retries and cancels pending thread retries on unsubscribe", async () => {
    const { backend, ws } = await connect();
    vi.useFakeTimers();
    backend.subscribeShell(vi.fn());
    const stop = backend.subscribeThread("t", vi.fn());
    complete(ws, "2");
    stop();
    const shell = () => requestsFor(ws, "orchestration.subscribeShell");
    for (const delay of [400, 1200, 3000]) {
      const count = shell().length;
      complete(ws, shell().at(-1).id);
      vi.advanceTimersByTime(delay - 1);
      expect(shell()).toHaveLength(count);
      vi.advanceTimersByTime(1);
      expect(shell()).toHaveLength(count + 1);
    }
    complete(ws, shell().at(-1).id);
    vi.advanceTimersByTime(10000);
    expect(shell()).toHaveLength(4);
    expect(requestsFor(ws, "orchestration.subscribeThread")).toHaveLength(1);
    backend.disconnect();
  });

  async function connectStore(hash = "#/split/a/b") {
    const replaceState = vi.fn();
    vi.stubGlobal("localStorage", { getItem: vi.fn(), setItem: vi.fn() });
    vi.stubGlobal("document", { documentElement: { setAttribute: vi.fn() } });
    vi.stubGlobal("window", { location: { hash }, history: { replaceState } });
    const { workspaceStore: store } = await import("../state/store");
    const connecting = store.connectRemote("http://localhost:3773", "tok");
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    const ws = MockWebSocket.instances[0]!;
    ws.open();
    await connecting;
    const requests = (tag: string) => ws.sent.map((frame) => JSON.parse(frame)).filter((f) => f.tag === tag);
    const chunk = (requestId: string, ...values: unknown[]) => ws.receive({ _tag: "Chunk", requestId, values });
    const shell = requests("orchestration.subscribeShell")[0].id;
    return { store, ws, requests, chunk, shell, replaceState };
  }

  it("reports send success only after dispatch and forwards persistent approval", async () => {
    const { store, ws, requests } = await connectStore();
    const command = () => requests("orchestration.dispatchCommand").at(-1);
    await expect(store.sendMessage("a", " ")).resolves.toBe(false);
    expect(command()).toBeUndefined();
    const failed = store.sendMessage("a", "draft");
    ws.receive({ _tag: "Exit", requestId: command().id, exit: { _tag: "Failure", cause: "offline" } });
    await expect(failed).resolves.toBe(false);
    expect(store.getState().toasts.at(-1)?.text).toContain("offline");
    const sent = store.sendMessage("a", "draft");
    ws.receive({ _tag: "Exit", requestId: command().id, exit: { _tag: "Success" } });
    await expect(sent).resolves.toBe(true);
    const approval = store.respondToRequest("a", "req", "acceptAlways");
    expect(command().payload).toMatchObject({ type: "runtime-request.respond", decision: "acceptAlways" });
    ws.receive({ _tag: "Exit", requestId: command().id, exit: { _tag: "Success" } });
    await approval;
    store.getBackend()?.disconnect();
  });

  it("disconnects a superseded connection that finishes after switching to demo", async () => {
    const { store } = await connectStore();
    const pending = store.connectRemote("http://localhost:3774", "tok");
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));
    const stale = MockWebSocket.instances[1]!;
    await store.connectDemo();
    stale.open();
    await pending;
    expect(stale.readyState).toBe(MockWebSocket.CLOSED);
    expect(store.getState().connection).toMatchObject({ status: "connected", mode: "demo" });
    store.disconnect();
  });

  it("keeps live moves when a stale archive snapshot arrives", async () => {
    const { store, ws, requests, chunk, shell } = await connectStore("#/thread/a");
    const thread = { id: "a" };
    chunk(shell, { kind: "snapshot", snapshot: { threads: [thread] } },
      { kind: "thread.updated", location: "archive", thread });
    complete(ws, requests("orchestration.getArchivedShellSnapshot")[0].id, { threads: [{ id: "b" }] });
    await vi.waitFor(() => expect(store.getState().archivedThreads).toHaveLength(2));
    expect(store.getState().primaryThreadId).toBe("a");
    chunk(shell, { kind: "thread.updated", location: "active", thread });
    expect(store.getState().threads).toEqual([thread]);
    expect(store.getState().archivedThreads).toEqual([{ id: "b" }]);
    store.disconnect();
  });

  it("translates tagged preview status in both directions", async () => {
    const { backend, ws } = await connect();
    const receive = vi.fn();
    const stop = backend.subscribePreviewEvents(receive);
    const tab = { threadId: "t", tabId: "tab", runtime: "server", profileId: "p", headless: true, reveal: false };
    const navStatus = { _tag: "LoadFailed", url: "https://example.org", title: "Page", code: 1, description: "offline" };
    ws.receive({ _tag: "Chunk", requestId: "1", values: [{ type: "opened", snapshot: { ...tab, navStatus } }] });
    expect(receive.mock.calls[0]?.[0].snapshot).toMatchObject({ ...tab, navStatusKind: "LoadFailed", errorDescription: "offline" });
    const { _tag, ...details } = navStatus;
    const reporting = backend.reportPreviewStatus("t", "tab", { kind: "LoadFailed", ...details }, false, true);
    const [request] = requestsFor(ws, "preview.reportStatus");
    expect(request.payload.navStatus).toEqual(navStatus);
    complete(ws, request.id);
    await reporting;
    stop();
    backend.disconnect();
  });

  it("holds an archived deep link and coalesces visibility changes", async () => {
    const { store, ws, requests, chunk, shell } = await connectStore("#/thread/old");
    chunk(shell, { kind: "snapshot", snapshot: { threads: [{ id: "new" }] } });
    expect(store.getState().primaryThreadId).toBe("old");
    const streams = () => requests("orchestration.subscribeThread");
    expect(streams()[0].payload.threadId).toBe("old");
    complete(ws, requests("orchestration.getArchivedShellSnapshot")[0].id, { threads: [{ id: "old" }] });
    await vi.waitFor(() => expect(store.getState().archivedThreads).toHaveLength(1));
    expect(store.getState().primaryThreadId).toBe("old");
    vi.useFakeTimers();
    chunk(streams()[0].id, ...["run.updated", "attempt.started", "checkpoint.rollback-requested"].map((type) =>
      ({ kind: "domain-event", event: { type, payload: {} } })));
    vi.advanceTimersByTime(250);
    expect(streams()).toHaveLength(2);
    store.disconnect();
  });

  it("updates mirrors atomically, resubscribes on gaps, and reconciles split removal", async () => {
    const { store, ws, requests, chunk, shell, replaceState } = await connectStore();
    const thread = { id: "b", projectId: "repo" };
    chunk(shell, { kind: "snapshot", snapshot: { threads: [{ id: "a" }, thread] } });
    store.setActivePane("secondary");
    store.setActivePane("inspector");
    expect(store.getFocusedThreadId()).toBe("b");
    const subscriptions = () => requests("orchestration.subscribeThread").filter((f) => f.payload.threadId === "b");
    const stream = subscriptions()[0].id;
    const running = { status: "running", streaming: true };
    const snapshot = { kind: "snapshot", projection: { thread, turnItems: [
      { ...running, id: "i", type: "assistant_message", messageId: "m", text: "a" },
      { ...running, id: "j", type: "proposed_plan", planId: "p", markdown: "" },
    ] } };
    const delta = { kind: "text-delta", target: "message", id: "m", offset: 1, chunk: "b" };
    chunk(stream, snapshot,
      { kind: "event", event: { type: "message.updated", payload: { id: "m", role: "assistant", text: "a", streaming: true } } },
      { kind: "event", event: { type: "plan.updated", payload: { id: "p", markdown: "" } } },
      { ...delta, mirrorItemId: "i" },
      { ...delta, target: "plan", id: "p", offset: 0, mirrorItemId: "j" },
      { ...delta, target: "turn-item", id: "j", done: true },
    );
    chunk(stream, { ...delta, offset: 2, chunk: "c" });
    await new Promise((r) => setTimeout(r, 25));
    const before = store.getState().projections.b;
    expect(before).toMatchObject({
      messages: [{ text: "abc" }], plans: [{ markdown: "b" }],
      items: [{ text: "ab" }, { markdown: "bb", streaming: false, status: "completed" }],
    });
    chunk(stream, { ...delta, offset: 3, mirrorItemId: "j" });
    await new Promise((r) => setTimeout(r, 25));
    expect(store.getState().projections.b).toBe(before);
    expect(subscriptions()).toHaveLength(2);
    expect(ws.sent.map((frame) => JSON.parse(frame))).toContainEqual({ _tag: "Interrupt", requestId: stream });
    chunk(subscriptions()[1].id, delta, { ...delta, target: "turn-item", id: "missing" });
    await new Promise((r) => setTimeout(r, 25));
    expect(store.getState().projections.b).toBe(before);
    expect(subscriptions()).toHaveLength(2);
    chunk(shell, { kind: "thread.updated", location: "archive", thread });
    expect(store.getState().threads.map((t) => t.id)).toEqual(["a"]);
    expect(store.getState().archivedThreads).toEqual([thread]);
    chunk(shell, { kind: "thread.removed", location: "active", threadId: "b" });
    expect(store.getFocusedThreadId()).toBe("b");
    chunk(shell, { kind: "thread.removed", location: "archive", threadId: "b" });
    expect(store.getFocusedThreadId()).toBe("a");
    expect(store.getState().projections.b).toBeUndefined();
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "#/thread/a");
    store.getBackend()?.disconnect();
  });

  it("retains queued runs without clobbering activeRunId, restores queued items on start, and dispatches queue/holdQueue/fork commands", async () => {
    const { store, ws, requests, chunk, shell } = await connectStore("#/thread/t1");
    const thread = { id: "t1", projectId: "repo", status: "running", activeRunId: "run-active" };
    chunk(shell, { kind: "snapshot", snapshot: { threads: [thread] } });
    const stream = requests("orchestration.subscribeThread").find((f) => f.payload.threadId === "t1")!.id;

    chunk(stream, {
      kind: "snapshot",
      projection: {
        thread,
        runs: [
          { id: "run-active", ordinal: 1, status: "running", userMessageId: "m-active" },
          { id: "run-q2", ordinal: 3, status: "queued", userMessageId: "m-q2", queuePosition: 2 },
          { id: "run-q1", ordinal: 2, status: "queued", userMessageId: "m-q1", queuePosition: 1, queueHeld: true },
          { id: "run-auto", ordinal: 4, status: "queued", userMessageId: "m-auto", queuePosition: 3 },
        ],
        messages: [
          { id: "m-active", role: "user", text: "first" },
          { id: "m-q1", role: "user", text: "queued one" },
          { id: "m-q2", role: "user", text: "queued two" },
          { id: "m-auto", role: "user", text: "auto", delegatedCompletion: { taskIds: ["x"] } },
        ],
        visibleTurnItems: [{ id: "u-active", type: "user_message", ordinal: 1, status: "completed", text: "first" }],
        turnItems: [
          { id: "u-active", type: "user_message", ordinal: 1, status: "completed", text: "first" },
          { id: "u-q1", type: "user_message", ordinal: 2, status: "pending", inputIntent: "queued_turn", runId: "run-q1", messageId: "m-q1", text: "queued one" },
        ],
        runtimeRequests: [
          { id: "req-1", kind: "approval", status: "pending", prompt: "Run deploy?", responseCapability: { type: "live", supportsFeedback: true } },
          { id: "req-2", kind: "approval", status: "pending", prompt: "Second approval", responseCapability: { type: "live" } },
        ],
      },
    });

    const proj1 = store.getState().projections.t1!;
    const exec1 = deriveThreadExecution(store.getThreadById("t1"), proj1);
    expect(exec1.activeRun?.id).toBe("run-active");
    expect(exec1.isWorking).toBe(true);
    expect(exec1.isHeldQueue).toBe(true);
    expect(exec1.queuedMessages.map((q) => [q.runId, q.text])).toEqual([
      ["run-q1", "queued one"],
      ["run-q2", "queued two"],
    ]);
    expect(exec1.pendingApprovals).toHaveLength(2);
    expect(exec1.pendingApprovals[0]?.hasTurnItem).toBe(false);

    // Resolving one runtime request keeps the second pending request active
    chunk(stream, {
      kind: "event",
      event: { type: "runtime-request.updated", payload: { id: "req-1", kind: "approval", status: "resolved" } },
    });
    expect(deriveThreadExecution(store.getThreadById("t1"), store.getState().projections.t1!).pendingApprovals.map((a) => a.requestId)).toEqual(["req-2"]);

    // Adding another queued run must NOT overwrite activeRunId
    chunk(stream, {
      kind: "event",
      event: { type: "run.created", payload: { id: "run-q3", ordinal: 5, status: "queued", userMessageId: "m-q3", queuePosition: 4 } },
    });
    expect(store.getState().projections.t1?.thread.activeRunId).toBe("run-active");

    // Stop sends run.interrupt with holdQueue: true against the active run (never a queued run)
    const stopping = store.stopThread("t1");
    const cmds = () => requests("orchestration.dispatchCommand");
    const stopCmd = cmds().at(-1)!;
    expect(stopCmd.payload).toMatchObject({ type: "run.interrupt", threadId: "t1", runId: "run-active", holdQueue: true });
    ws.receive({ _tag: "Exit", requestId: stopCmd.id, exit: { _tag: "Success", value: {} } });
    await stopping;

    // Send now promotes queued run to steer active run
    const promoting = store.sendQueuedNow("t1", "run-q1");
    const promoteCmd = cmds().at(-1)!;
    expect(promoteCmd.payload).toMatchObject({
      type: "queued-message.promote-to-steer",
      threadId: "t1",
      queuedRunId: "run-q1",
      targetRunId: "run-active",
    });
    ws.receive({ _tag: "Exit", requestId: promoteCmd.id, exit: { _tag: "Success", value: {} } });
    await promoting;

    // Edit & cancel queued run dispatch exact upstream commands
    const editing = store.editQueuedRun("t1", "run-q2", "edited text");
    const editCmd = cmds().at(-1)!;
    expect(editCmd.payload).toMatchObject({ type: "queued-run.edit", threadId: "t1", runId: "run-q2", text: "edited text" });
    ws.receive({ _tag: "Exit", requestId: editCmd.id, exit: { _tag: "Success", value: {} } });
    await editing;

    const cancelling = store.cancelQueuedRun("t1", "run-q2");
    const cancelCmd = cmds().at(-1)!;
    expect(cancelCmd.payload).toMatchObject({ type: "queued-run.cancel", threadId: "t1", runId: "run-q2" });
    ws.receive({ _tag: "Exit", requestId: cancelCmd.id, exit: { _tag: "Success", value: {} } });
    await cancelling;

    // Side-chat fork uses sourcePoint: { type: "latest_stable" } without hitting getThreadProjection
    const sideForking = store.forkThread("t1", { sideChat: true });
    const sideForkCmd = cmds().at(-1)!;
    expect(sideForkCmd.payload).toMatchObject({
      type: "thread.fork",
      sourceThreadId: "t1",
      sideChat: true,
      sourcePoint: { type: "latest_stable" },
    });
    ws.receive({ _tag: "Exit", requestId: sideForkCmd.id, exit: { _tag: "Success", value: {} } });
    await sideForking;

    // Transitioning run-q1 from queued to running restores its queued user_message once into visible items
    chunk(stream, {
      kind: "event",
      event: { type: "run.updated", payload: { id: "run-q1", ordinal: 2, status: "running", userMessageId: "m-q1" } },
    });
    expect(store.getState().projections.t1?.items.filter((i) => i.id === "u-q1")).toHaveLength(1);

    // Thread group dispatch + server.updateSettings for threadGroupsEnabled
    const grouping = store.setThreadGroup("t1", {
      id: "grp_release",
      name: "Release v2",
      icon: { kind: "lucide", name: "rocket", color: "purple" },
    });
    const groupCmd = cmds().at(-1)!;
    expect(groupCmd.payload).toMatchObject({
      type: "thread.group.set",
      threadId: "t1",
      group: { id: "grp_release", name: "Release v2", icon: { kind: "lucide", name: "rocket", color: "purple" } },
      expectedGroup: null,
    });
    ws.receive({ _tag: "Exit", requestId: groupCmd.id, exit: { _tag: "Success", value: {} } });
    await grouping;

    const enabling = store.setThreadGroupsEnabled(true);
    const updateReq = requests("server.updateSettings").at(-1)!;
    expect(updateReq?.payload).toEqual({ patch: { threadGroupsEnabled: true } });
    ws.receive({ _tag: "Exit", requestId: updateReq.id, exit: { _tag: "Success", value: {} } });
    await vi.waitFor(() => expect(requests("server.getConfig").length).toBeGreaterThan(1));
    const refreshReq = requests("server.getConfig").at(-1)!;
    ws.receive({
      _tag: "Exit",
      requestId: refreshReq.id,
      exit: { _tag: "Success", value: { settings: { threadGroupsEnabled: true }, providers: [] } },
    });
    await enabling;
    expect(store.getState().serverConfig?.threadGroupsEnabled).toBe(true);

    // Drag-and-drop reorder dispatches thread.active.reorder & thread.pin.reorder
    const reorderingActive = store.moveThreads({
      threadIds: ["t1"],
      targetSection: "active",
      beforeOrderKey: "0aaaaaaaaaan",
      afterOrderKey: "0zzzzzzzzzzn",
    });
    const activeReorderCmd = cmds().at(-1)!;
    expect(activeReorderCmd.payload).toMatchObject({
      type: "thread.active.reorder",
      threadId: "t1",
    });
    expect(typeof activeReorderCmd.payload.orderKey).toBe("string");
    ws.receive({ _tag: "Exit", requestId: activeReorderCmd.id, exit: { _tag: "Success", value: {} } });
    await reorderingActive;

    const pinningWithOrder = store.moveThreads({
      threadIds: ["t1"],
      targetSection: "pinned",
      beforeOrderKey: null,
      afterOrderKey: "n",
    });
    const pinCmd = cmds().at(-1)!;
    expect(pinCmd.payload).toMatchObject({
      type: "thread.pin",
      threadId: "t1",
    });
    expect(typeof pinCmd.payload.orderKey).toBe("string");
    expect(String(pinCmd.payload.orderKey) < "n").toBe(true);
    ws.receive({ _tag: "Exit", requestId: pinCmd.id, exit: { _tag: "Success", value: {} } });
    await pinningWithOrder;

    // Editing a queued message with existing + newly attached images persists new images and preserves order
    store.requestEditQueuedRun("t1", "run-q1");
    const editReq = store.getState().editQueuedRequest;
    expect(editReq).toMatchObject({ threadId: "t1", runId: "run-q1" });
    store.clearEditQueuedRequest(editReq!.nonce);
    expect(store.getState().editQueuedRequest).toBeNull();

    const editingWithImages = store.editQueuedRun("t1", "run-q1", "", {
      messageId: "m-q1",
      attachments: [
        { id: "att-existing", type: "image", name: "first.png", mimeType: "image/png", sizeBytes: 120 },
        { id: "tmp-new", name: "second.png", mimeType: "image/png", sizeBytes: 64, dataUrl: "data:image/png;base64,iVBORw0KGgo=" },
      ],
    });
    const persistReq = requests("assets.persistChatAttachments").at(-1)!;
    expect(persistReq?.payload).toMatchObject({
      threadId: "t1",
      messageId: "m-q1",
      attachments: [{ id: "tmp-new", type: "image", name: "second.png", mimeType: "image/png", sizeBytes: 64 }],
    });
    ws.receive({
      _tag: "Exit",
      requestId: persistReq.id,
      exit: {
        _tag: "Success",
        value: {
          attachments: [{ id: "att-persisted", type: "image", name: "second.png", mimeType: "image/png", sizeBytes: 64 }],
        },
      },
    });
    await vi.waitFor(() => expect(cmds().at(-1)?.payload.type).toBe("queued-run.edit"));
    const editAttCmd = cmds().at(-1)!;
    expect(editAttCmd.payload).toMatchObject({
      type: "queued-run.edit",
      threadId: "t1",
      runId: "run-q1",
      text: "",
      attachments: [
        { id: "att-existing", type: "image", name: "first.png", mimeType: "image/png", sizeBytes: 120 },
        { id: "att-persisted", type: "image", name: "second.png", mimeType: "image/png", sizeBytes: 64 },
      ],
    });
    ws.receive({ _tag: "Exit", requestId: editAttCmd.id, exit: { _tag: "Success", value: {} } });
    await expect(editingWithImages).resolves.toBe(true);

    store.getBackend()?.disconnect();
  });

  it("decodes snooze, auto-settle, tags, and olderSettled in shell snapshots and patches", async () => {
    const { store, chunk, shell } = await connectStore("#/thread/t1");
    chunk(shell, {
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 12,
        projects: [{ id: "p1", title: "app", workspaceRoot: "/repo" }],
        threads: [
          {
            id: "t1",
            projectId: "p1",
            title: "Main",
            status: "idle",
            createdAt: "2026-01-01T00:00:00Z",
            snoozedUntil: "2026-12-30T10:00:00Z",
            snoozedAt: "2026-12-22T10:00:00Z",
            autoSettleDisabledAt: "2026-12-21T08:00:00Z",
            tags: ["bug", 123, "urgent"],
            runningSubagentCount: 2,
            latestRunBackgroundWake: true,
            pendingBackgroundTasks: [
              { id: "bg-1", kind: "subagent", label: "Audit", childThreadId: "t-child" },
              { id: "bad" },
              null,
            ],
          },
        ],
        archivedThreads: [],
        olderSettled: {
          before: "2026-12-01T00:00:00Z",
          asOfSequence: 12,
          counts: [
            { projectId: "p1", count: 4 },
            { projectId: "bad" },
          ],
        },
      },
    });

    expect(store.getState().olderSettled).toEqual({
      before: "2026-12-01T00:00:00Z",
      asOfSequence: 12,
      counts: [{ projectId: "p1", count: 4 }],
    });
    expect(store.getThreadById("t1")).toMatchObject({
      snoozedUntil: "2026-12-30T10:00:00Z",
      snoozedAt: "2026-12-22T10:00:00Z",
      autoSettleDisabledAt: "2026-12-21T08:00:00Z",
      tags: ["bug", "urgent"],
      runningSubagentCount: 2,
      latestRunBackgroundWake: true,
      pendingBackgroundTasks: [{ id: "bg-1", kind: "subagent", label: "Audit", childThreadId: "t-child" }],
    });

    // Partial patch without snooze/tag fields must preserve existing values
    chunk(shell, {
      kind: "thread.patched",
      location: "active",
      threadId: "t1",
      patch: { status: "running" },
    });
    expect(store.getThreadById("t1")).toMatchObject({
      status: "running",
      snoozedUntil: "2026-12-30T10:00:00Z",
      autoSettleDisabledAt: "2026-12-21T08:00:00Z",
      tags: ["bug", "urgent"],
      runningSubagentCount: 2,
      latestRunBackgroundWake: true,
      pendingBackgroundTasks: [{ id: "bg-1", kind: "subagent", label: "Audit", childThreadId: "t-child" }],
    });

    // thread.upserted replaces with decoded fields and explicit null clears snooze
    chunk(shell, {
      kind: "thread.upserted",
      location: "active",
      thread: {
        id: "t1",
        projectId: "p1",
        title: "Main",
        status: "idle",
        createdAt: "2026-01-01T00:00:00Z",
        snoozedUntil: null,
        snoozedAt: null,
        autoSettleDisabledAt: null,
        tags: ["done"],
        runningSubagentCount: 0,
        latestRunBackgroundWake: false,
        pendingBackgroundTasks: [],
      },
    });
    expect(store.getThreadById("t1")).toMatchObject({
      snoozedUntil: null,
      snoozedAt: null,
      autoSettleDisabledAt: null,
      tags: ["done"],
      runningSubagentCount: 0,
      latestRunBackgroundWake: false,
      pendingBackgroundTasks: [],
    });

    // disconnect resets olderSettled
    store.disconnect();
    expect(store.getState().olderSettled).toBeNull();
    expect(store.getState().loadingOlderSettled).toBe(false);
  });

  it("dispatches snooze, unsnooze, auto-settle, tag, queue reorder, and subagent stop commands", async () => {
    const { backend, ws } = await connect();
    const cmds = () => requestsFor(ws, "orchestration.dispatchCommand");

    const p1 = backend.snoozeThread("t1", "2026-12-25T09:00:00Z");
    expect(cmds().at(-1)?.payload).toMatchObject({
      type: "thread.snooze",
      commandId: expect.any(String),
      threadId: "t1",
      snoozedUntil: "2026-12-25T09:00:00Z",
    });
    complete(ws, cmds().at(-1)!.id, {});
    await p1;

    const p2 = backend.unsnoozeThread("t1");
    expect(cmds().at(-1)?.payload).toMatchObject({
      type: "thread.unsnooze",
      commandId: expect.any(String),
      threadId: "t1",
      reason: "user",
    });
    complete(ws, cmds().at(-1)!.id, {});
    await p2;

    const p3 = backend.setAutoSettle("t1", false);
    expect(cmds().at(-1)?.payload).toMatchObject({
      type: "thread.auto-settle.set",
      commandId: expect.any(String),
      threadId: "t1",
      enabled: false,
    });
    complete(ws, cmds().at(-1)!.id, {});
    await p3;

    const p4 = backend.setThreadTag("t1", "  priority  ", true);
    expect(cmds().at(-1)?.payload).toMatchObject({
      type: "thread.tag.set",
      commandId: expect.any(String),
      threadId: "t1",
      tag: "priority",
      tagged: true,
    });
    complete(ws, cmds().at(-1)!.id, {});
    await p4;

    const p5 = backend.reorderQueuedRun("t1", "run-2", "run-1");
    expect(cmds().at(-1)?.payload).toMatchObject({
      type: "queued-run.reorder",
      commandId: expect.any(String),
      threadId: "t1",
      runId: "run-2",
      beforeRunId: "run-1",
    });
    complete(ws, cmds().at(-1)!.id, {});
    await p5;

    const p6 = backend.reorderQueuedRun("t1", "run-2", null);
    expect(cmds().at(-1)?.payload).toMatchObject({
      type: "queued-run.reorder",
      commandId: expect.any(String),
      threadId: "t1",
      runId: "run-2",
      beforeRunId: null,
    });
    complete(ws, cmds().at(-1)!.id, {});
    await p6;

    const p7 = backend.stopSubagent("t1", "run-1", "sub-9");
    expect(cmds().at(-1)?.payload).toMatchObject({
      type: "subagent.stop",
      commandId: expect.any(String),
      threadId: "t1",
      runId: "run-1",
      subagentId: "sub-9",
    });
    complete(ws, cmds().at(-1)!.id, {});
    await p7;

    backend.disconnect();
  });

  it("honors T3 suggestion settings and forwards bare null and stream termination as clears", async () => {
    const { backend, ws } = await connect();
    const read = backend.getServerConfig();
    complete(ws, requestsFor(ws, "server.getConfig")[0].id, { settings: { promptSuggestionsEnabled: true } });
    expect((await read).promptSuggestionsEnabled).toBe(true);
    const refreshed = backend.getServerConfig(true);
    complete(ws, requestsFor(ws, "server.getConfig")[1].id, { settings: { promptSuggestionsEnabled: false } });
    expect((await refreshed).promptSuggestionsEnabled).toBe(false);
    const received = vi.fn();
    const stop = backend.subscribePromptSuggestion("t", received);
    const [{ id }] = requestsFor(ws, "orchestration.subscribePromptSuggestion");
    const first = { runId: "a", text: "Earlier" };
    const next = { runId: "b", text: "Next" };
    ws.receive({ _tag: "Chunk", requestId: id, values: [first, null, next] });
    expect(received.mock.calls).toEqual([[first], [null], [next]]);
    complete(ws, id);
    expect(received).toHaveBeenLastCalledWith(null);
    stop();
    backend.disconnect();
  });

  it("calls forceStopThread, getOlderSettledThreads, subscribePromptSuggestion, moveWorkspace, and createFromThread", async () => {
    const { backend, ws } = await connect();

    // 1. orchestration.forceStopThread (with and without runId)
    const fs1 = backend.forceStopThread("t1", "run-7");
    const fsReq1 = requestsFor(ws, "orchestration.forceStopThread").at(-1)!;
    expect(fsReq1.payload).toEqual({ threadId: "t1", runId: "run-7" });
    complete(ws, fsReq1.id, { outcome: "shared", sharedWithThreadIds: ["t2", 42, "t3"] });
    await expect(fs1).resolves.toEqual({ outcome: "shared", sharedWithThreadIds: ["t2", "t3"] });

    const fs2 = backend.forceStopThread("t1");
    const fsReq2 = requestsFor(ws, "orchestration.forceStopThread").at(-1)!;
    expect(fsReq2.payload).toEqual({ threadId: "t1" });
    complete(ws, fsReq2.id, { outcome: "killed", sharedWithThreadIds: [] });
    await expect(fs2).resolves.toEqual({ outcome: "killed", sharedWithThreadIds: [] });

    // 2. orchestration.getOlderSettledThreads
    const osReqPromise = backend.getOlderSettledThreads({
      before: { settledAt: "2026-12-01T00:00:00Z", threadId: "t-prev" },
      projectIds: ["p1"],
      limit: 25,
    });
    const osReq = requestsFor(ws, "orchestration.getOlderSettledThreads").at(-1)!;
    expect(osReq.payload).toEqual({
      before: { settledAt: "2026-12-01T00:00:00Z", threadId: "t-prev" },
      projectIds: ["p1"],
      limit: 25,
    });
    complete(ws, osReq.id, {
      threads: [
        {
          id: "t-old",
          projectId: "p1",
          title: "Old settled",
          status: "idle",
          createdAt: "2026-11-01T00:00:00Z",
          settledAt: "2026-11-20T00:00:00Z",
          tags: ["legacy", 99],
          modelSelection: { model: "m", options: [{ id: "effort", value: "low" }] },
        },
      ],
      counts: [{ projectId: "p1", count: 2 }],
    });
    await expect(osReqPromise).resolves.toEqual({
      threads: [
        expect.objectContaining({
          id: "t-old",
          projectId: "p1",
          tags: ["legacy"],
          modelSelection: { model: "m", options: { effort: "low" } },
        }),
      ],
      counts: [{ projectId: "p1", count: 2 }],
    });

    // 3. orchestration.subscribePromptSuggestion
    const suggestions: unknown[] = [];
    const unsub = backend.subscribePromptSuggestion("t1", (s) => suggestions.push(s));
    const psReq = requestsFor(ws, "orchestration.subscribePromptSuggestion").at(-1)!;
    expect(psReq.payload).toEqual({ threadId: "t1" });
    ws.receive({
      _tag: "Chunk",
      requestId: psReq.id,
      values: [
        { suggestion: { runId: "r1", text: "Add tests" } },
        { suggestion: null },
        { runId: "r2", text: "Refactor parser" },
        { kind: "cleared" },
      ],
    });
    expect(suggestions).toEqual([
      { runId: "r1", text: "Add tests" },
      null,
      { runId: "r2", text: "Refactor parser" },
      null,
    ]);
    unsub();

    // 4. threads.moveWorkspace
    const mw = backend.moveThreadWorkspace("t1", { type: "project", projectId: "p2" });
    const mwReq = requestsFor(ws, "threads.moveWorkspace").at(-1)!;
    expect(mwReq.payload).toEqual({ threadId: "t1", target: { type: "project", projectId: "p2" } });
    complete(ws, mwReq.id, { projectId: "p2", cwd: "/repo-2" });
    await expect(mw).resolves.toEqual({ projectId: "p2", cwd: "/repo-2" });

    // 5. projects.createFromThread
    const cp = backend.createProjectFromThread("t1");
    const cpReq = requestsFor(ws, "projects.createFromThread").at(-1)!;
    expect(cpReq.payload).toEqual({ threadId: "t1" });
    complete(ws, cpReq.id, { projectId: "p-created" });
    await expect(cp).resolves.toEqual({ projectId: "p-created" });

    const cpBad = backend.createProjectFromThread("t1");
    const cpBadReq = requestsFor(ws, "projects.createFromThread").at(-1)!;
    complete(ws, cpBadReq.id, {});
    await expect(cpBad).rejects.toThrow("projectId");

    backend.disconnect();
  });

  it("calls filesystem.browse with optional cwd and normalizes entries", async () => {
    const { backend, ws } = await connect();

    const p1 = backend.browseFilesystem("/home/demo/Pro");
    const req1 = requestsFor(ws, "filesystem.browse").at(-1)!;
    expect(req1.payload).toEqual({ partialPath: "/home/demo/Pro" });
    complete(ws, req1.id, {
      parentPath: "/home/demo",
      entries: [
        { name: "Projects", fullPath: "/home/demo/Projects" },
        { name: "bad-entry" },
        null,
      ],
    });
    await expect(p1).resolves.toEqual({
      parentPath: "/home/demo",
      entries: [{ name: "Projects", fullPath: "/home/demo/Projects" }],
    });

    const p2 = backend.browseFilesystem("sub/", "/home/demo/Projects");
    const req2 = requestsFor(ws, "filesystem.browse").at(-1)!;
    expect(req2.payload).toEqual({ partialPath: "sub/", cwd: "/home/demo/Projects" });
    complete(ws, req2.id, { parentPath: "/home/demo/Projects/sub", entries: [] });
    await expect(p2).resolves.toEqual({
      parentPath: "/home/demo/Projects/sub",
      entries: [],
    });

    backend.disconnect();
  });

  it("uploads video (Blob and dataUrl) and PDF attachments via createUploadUrl and cleans up on failure", async () => {
    const { backend, ws } = await connect();

    // 1. Video via Blob
    const videoBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" });
    const sendVideoBlob = backend.sendMessage("t1", "", {
      attachments: [{ name: "clip.mp4", mimeType: "video/mp4", file: videoBlob, previewUrl: "blob:local-1" }],
    });
    const up1 = requestsFor(ws, "attachments.createUploadUrl").at(-1)!;
    expect(up1.payload).toEqual({ type: "file", name: "clip.mp4", mimeType: "video/mp4", sizeBytes: 4 });
    expect(up1.payload).not.toHaveProperty("previewUrl");
    expect(up1.payload).not.toHaveProperty("file");
    complete(ws, up1.id, { relativeUrl: "/api/attachments/upload/vid-1", attachmentId: "att-vid-1" });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:3773/api/attachments/upload/vid-1",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "video/mp4" },
        body: videoBlob,
        redirect: "error",
      }),
    );
    const d1 = requestsFor(ws, "orchestration.dispatchCommand").at(-1)!;
    expect(d1.payload.attachments).toEqual([
      { id: "att-vid-1", type: "file", name: "clip.mp4", mimeType: "video/mp4", sizeBytes: 4 },
    ]);
    expect(d1.payload.titleSeed).toBe("Attached video");
    complete(ws, d1.id);
    await sendVideoBlob;

    // 2. Video via dataUrl
    const sendVideoData = backend.sendMessage("t1", "", {
      attachments: [
        { name: "a.mp4", mimeType: "video/mp4", dataUrl: "data:video/mp4;base64,YWJj" },
        { name: "b.webm", mimeType: "video/webm", dataUrl: "data:video/webm;base64,ZGVm" },
      ],
    });
    const up2 = requestsFor(ws, "attachments.createUploadUrl").at(-1)!;
    expect(up2.payload).toEqual({ type: "file", name: "a.mp4", mimeType: "video/mp4", sizeBytes: 3 });
    complete(ws, up2.id, { relativeUrl: "/api/attachments/upload/vid-2", attachmentId: "att-vid-2" });
    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(3));
    const up3 = requestsFor(ws, "attachments.createUploadUrl").at(-1)!;
    expect(up3.payload).toEqual({ type: "file", name: "b.webm", mimeType: "video/webm", sizeBytes: 3 });
    complete(ws, up3.id, { relativeUrl: "/api/attachments/upload/vid-3", attachmentId: "att-vid-3" });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(2));
    const d2 = requestsFor(ws, "orchestration.dispatchCommand").at(-1)!;
    expect(d2.payload.titleSeed).toBe("2 videos");
    expect(d2.payload.attachments).toEqual([
      { id: "att-vid-2", type: "file", name: "a.mp4", mimeType: "video/mp4", sizeBytes: 3 },
      { id: "att-vid-3", type: "file", name: "b.webm", mimeType: "video/webm", sizeBytes: 3 },
    ]);
    complete(ws, d2.id);
    await sendVideoData;

    // 3. PDF upload failure cleans up uploaded files via attachments.delete
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    const sendPdfFail = backend.sendMessage("t1", "", {
      attachments: [
        { name: "ok.pdf", mimeType: "application/pdf", file: new Blob(["ok"], { type: "application/pdf" }) },
        { name: "fail.pdf", mimeType: "application/pdf", dataUrl: "data:application/pdf;base64,ZmFpbA==" },
      ],
    });
    const up4 = requestsFor(ws, "attachments.createUploadUrl").at(-1)!;
    complete(ws, up4.id, { relativeUrl: "/api/attachments/upload/pdf-1", attachmentId: "att-pdf-1" });
    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(5));
    const up5 = requestsFor(ws, "attachments.createUploadUrl").at(-1)!;
    complete(ws, up5.id, { relativeUrl: "/api/attachments/upload/pdf-2", attachmentId: "att-pdf-2" });
    await expect(sendPdfFail).rejects.toThrow("File upload failed (500)");
    const deletes = requestsFor(ws, "attachments.delete").map((r) => r.payload);
    expect(deletes).toEqual([{ attachmentId: "att-pdf-1" }, { attachmentId: "att-pdf-2" }]);
    for (const del of requestsFor(ws, "attachments.delete")) complete(ws, del.id);

    backend.disconnect();
  });

  it("preserves original order for mixed image + video + audio attachments and derives titles", async () => {
    const { backend, ws } = await connect();

    expect(deriveTitleSeed("", [{ name: "a.wav", mimeType: "audio/wav" }, { name: "b.mp3", mimeType: "audio/mpeg" }])).toBe("2 audio clips");
    expect(deriveTitleSeed("", [{ name: "a.png", mimeType: "image/png" }, { name: "b.webp", mimeType: "image/webp" }])).toBe("2 images");
    expect(deriveTitleSeed("", [{ name: "report.pdf", mimeType: "application/pdf" }])).toBe("report.pdf");
    expect(deriveTitleSeed("", [{ name: "a.png", mimeType: "image/png" }, { name: "b.mp4", mimeType: "video/mp4" }])).toBe("2 files");

    const videoBlob = new Blob([new Uint8Array([9, 8])], { type: "video/mp4" });
    const sending = backend.sendMessage("t1", "", {
      attachments: [
        { name: "clip.mp4", mimeType: "video/mp4", file: videoBlob },
        { id: "img-tmp", name: "shot.png", mimeType: "image/png", sizeBytes: 3, dataUrl: "data:image/png;base64,YWJj" },
        { name: "note.wav", mimeType: "audio/wav", dataUrl: "data:audio/wav;base64,ZGU=" },
      ],
    });

    const [persist] = requestsFor(ws, "assets.persistChatAttachments");
    expect(persist.payload.attachments).toHaveLength(1);
    const persistedImg = { id: "img-persisted", type: "image", name: "shot.png", mimeType: "image/png", sizeBytes: 3 };
    complete(ws, persist.id, { attachments: [persistedImg] });

    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(1));
    const upVid = requestsFor(ws, "attachments.createUploadUrl").at(-1)!;
    expect(upVid.payload).toMatchObject({ type: "file", name: "clip.mp4", mimeType: "video/mp4", sizeBytes: 2 });
    complete(ws, upVid.id, { relativeUrl: "/api/attachments/upload/m-vid", attachmentId: "att-m-vid" });

    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(2));
    const upAud = requestsFor(ws, "attachments.createUploadUrl").at(-1)!;
    expect(upAud.payload).toMatchObject({ type: "file", name: "note.wav", mimeType: "audio/wav", sizeBytes: 2 });
    complete(ws, upAud.id, { relativeUrl: "/api/attachments/upload/m-aud", attachmentId: "att-m-aud" });

    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));
    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload.titleSeed).toBe("3 files");
    expect(dispatch.payload.attachments).toEqual([
      { id: "att-m-vid", type: "file", name: "clip.mp4", mimeType: "video/mp4", sizeBytes: 2 },
      persistedImg,
      { id: "att-m-aud", type: "file", name: "note.wav", mimeType: "audio/wav", sizeBytes: 2 },
    ]);
    complete(ws, dispatch.id);
    await sending;

    backend.disconnect();
  });

  it("BUG-P15: closes socket and does not attach if disconnect() is called while awaiting ticket", async () => {
    let resolveTicket!: (v: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveTicket = resolve;
          }),
      ),
    );
    const backend = new T3LiveBackend({
      mode: "remote",
      label: "local",
      httpBaseUrl: "http://127.0.0.1:3773",
      bearerToken: "tok",
    });
    const connectPromise = backend.connect();
    await vi.waitFor(() => expect(resolveTicket).toBeTypeOf("function"));
    backend.disconnect();
    resolveTicket({
      ok: true,
      status: 200,
      json: async () => ({ ticket: "late-ticket" }),
    });
    await connectPromise;
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it("BUG-P16: clears pending archiveRetryTimer when a fresh snapshot triggers loadArchive", async () => {
    vi.useFakeTimers();
    const { backend, ws } = await connect();
    backend.subscribeShell(() => {});

    const sendSnapshot = (seq: number) =>
      ws.receive({
        _tag: "Chunk",
        requestId: "1",
        values: [
          {
            kind: "snapshot",
            snapshot: { snapshotSequence: seq, projects: [], threads: [], archivedThreads: [] },
          },
        ],
      });

    sendSnapshot(1);
    const arch1 = requestsFor(ws, "orchestration.getArchivedShellSnapshot")[0]!;
    // Fail first archive load to schedule a 1000ms retry timer
    ws.receive({ _tag: "Exit", requestId: arch1.id, exit: { _tag: "Failure", cause: "boom" } });
    await vi.advanceTimersByTimeAsync(0);

    // Fire a fresh snapshot before the 1000ms retry fires; it must cancel the retry timer
    sendSnapshot(2);
    expect(requestsFor(ws, "orchestration.getArchivedShellSnapshot")).toHaveLength(2);
    const arch2 = requestsFor(ws, "orchestration.getArchivedShellSnapshot")[1]!;
    complete(ws, arch2.id, { threads: [] });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(requestsFor(ws, "orchestration.getArchivedShellSnapshot")).toHaveLength(2);

    backend.disconnect();
  });

  it("BUG-P17: estimates base64 byte length when sizeBytes and blob are omitted so >10 MiB images go via direct upload", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ticket: "t" }) });
    vi.stubGlobal("fetch", fetchMock);
    const { backend, ws } = await connect();

    // Create a >10 MiB base64 payload (~10.5 MiB decoded)
    const oversizedBytes = Buffer.alloc(10 * 1024 * 1024 + 1024, 0x41);
    const dataUrl = `data:image/png;base64,${oversizedBytes.toString("base64")}`;

    const sending = backend.sendMessage("thr-1", "big image", {
      attachments: [{ name: "huge.png", mimeType: "image/png", dataUrl }],
    });

    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(1));
    expect(requestsFor(ws, "assets.persistChatAttachments")).toHaveLength(0);
    const up = requestsFor(ws, "attachments.createUploadUrl")[0]!;
    complete(ws, up.id, { relativeUrl: "/api/attachments/upload/huge", attachmentId: "att-huge" });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));
    complete(ws, requestsFor(ws, "orchestration.dispatchCommand")[0]!.id);
    await sending;

    backend.disconnect();
  });

  it("BUG-P19: supports non-base64 UTF-8 percent-encoded data URL attachments", async () => {
    const uploadedBodies: Uint8Array[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes("/api/auth/websocket-ticket")) {
          return { ok: true, status: 200, json: async () => ({ ticket: "t" }) };
        }
        uploadedBodies.push(init?.body as Uint8Array);
        return { ok: true, status: 200 };
      }),
    );
    const { backend, ws } = await connect();
    const sending = backend.sendMessage("thr-1", "note", {
      attachments: [{ name: "hi.txt", mimeType: "text/plain", dataUrl: "data:text/plain,hello%20world%20%F0%9F%9A%80" }],
    });
    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(1));
    complete(ws, requestsFor(ws, "attachments.createUploadUrl")[0]!.id, {
      relativeUrl: "/api/attachments/upload/txt-1",
      attachmentId: "att-txt-1",
    });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));
    expect(new TextDecoder().decode(uploadedBodies[0])).toBe("hello world 🚀");
    complete(ws, requestsFor(ws, "orchestration.dispatchCommand")[0]!.id);
    await sending;
    backend.disconnect();
  });

  it("BUG-P20: cleans up earlier uploaded attachments if a later question upload fails in respondToRequest", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/api/auth/websocket-ticket")) {
          return { ok: true, status: 200, json: async () => ({ ticket: "t" }) };
        }
        return { ok: true, status: 200 };
      }),
    );
    const { backend, ws } = await connect();
    const responding = backend.respondToRequest(
      "thr-1",
      "req-1",
      "accept",
      undefined,
      { q1: "a", q2: "b" },
      {
        q1: [{ name: "q1.txt", mimeType: "text/plain", dataUrl: "data:text/plain,one" }],
        q2: [{ name: "q2.txt", mimeType: "text/plain", dataUrl: "data:text/plain,two" }],
      },
    );
    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(1));
    complete(ws, requestsFor(ws, "attachments.createUploadUrl")[0]!.id, {
      relativeUrl: "/api/attachments/upload/q1",
      attachmentId: "att-q1",
    });
    await vi.waitFor(() => expect(requestsFor(ws, "attachments.createUploadUrl")).toHaveLength(2));
    ws.receive({
      _tag: "Exit",
      requestId: requestsFor(ws, "attachments.createUploadUrl")[1]!.id,
      exit: { _tag: "Failure", cause: "q2 boom" },
    });
    await expect(responding).rejects.toThrow("q2 boom");
    await vi.waitFor(() => expect(requestsFor(ws, "attachments.delete")).toHaveLength(1));
    expect(requestsFor(ws, "attachments.delete")[0]!.payload).toEqual({ attachmentId: "att-q1" });
    backend.disconnect();
  });

  it("BUG-P21: falls through to next configured cloud speech provider when first fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/api/auth/websocket-ticket")) {
          return { ok: true, status: 200, json: async () => ({ ticket: "t" }) };
        }
        if (url.endsWith("/api/voice/transcribe")) {
          return { ok: false, status: 503, text: async () => "local unavailable" };
        }
        if (url.endsWith("/api/voice/cloud/keys")) {
          return { ok: true, status: 200, json: async () => ({ openai: true, xai: true }) };
        }
        if (url.endsWith("/api/voice/cloud/openai/transcribe")) {
          return { ok: false, status: 401, text: async () => "openai key expired" };
        }
        if (url.endsWith("/api/voice/cloud/xai/transcribe")) {
          return { ok: true, status: 200, json: async () => ({ text: "  hello from xai  " }) };
        }
        return { ok: false, status: 404, text: async () => "not found" };
      }),
    );
    const { backend } = await connect();
    await expect(backend.transcribeVoice(new Float32Array([0.1, 0.2]))).resolves.toBe("hello from xai");
    backend.disconnect();
  });

  it("BUG-P22: resolves relative, slashless, and absolute asset URLs properly", async () => {
    const { backend, ws } = await connect();
    const cases: Array<[string, string]> = [
      ["/api/assets/1", "http://127.0.0.1:3773/api/assets/1"],
      ["api/assets/2", "http://127.0.0.1:3773/api/assets/2"],
      ["https://cdn.example.com/a.png", "https://cdn.example.com/a.png"],
    ];
    for (const [relativeUrl, expected] of cases) {
      const p = backend.createAssetUrl({ _tag: "attachment", attachmentId: "a" });
      const req = requestsFor(ws, "assets.createUrl").at(-1)!;
      complete(ws, req.id, { relativeUrl });
      await expect(p).resolves.toBe(expected);
    }
    backend.disconnect();
  });

  it("BUG-P23 & BUG-P24: guards non-object projectSettingsOverrides and skips empty select model options", async () => {
    const { backend, ws } = await connect();
    const cfgPromise = backend.getServerConfig(true);
    const req = requestsFor(ws, "server.getConfig")[0]!;
    complete(ws, req.id, {
      settings: { projectSettingsOverrides: "corrupted-string" },
      providers: [
        {
          instanceId: "p1",
          models: [
            {
              id: "m1",
              options: [
                { id: "empty-sel", type: "select", options: [] },
                { id: "ok-sel", type: "select", options: [{ id: "low", label: "Low" }] },
              ],
            },
          ],
        },
      ],
    });
    const cfg = await cfgPromise;
    expect(cfg.projectDefaults).toEqual({});
    expect(cfg.providers[0]?.models[0]?.options?.map((o) => o.id)).toEqual(["ok-sel"]);
    backend.disconnect();
  });

  it("BUG-P25: does not schedule retry timer if onStreamEnd stops subscription synchronously", async () => {
    vi.useFakeTimers();
    const { backend, ws } = await connect();
    let unsub!: () => void;
    const onItem = vi.fn();
    unsub = backend.subscribePromptSuggestion("thr-1", onItem);
    expect(requestsFor(ws, "orchestration.subscribePromptSuggestion")).toHaveLength(1);

    // Override subscribeWithRetry indirectly by checking a direct call with stop in onStreamEnd
    let stopRef!: () => void;
    const sub = (
      backend as unknown as {
        subscribeWithRetry: (
          tag: string,
          payload: Record<string, unknown>,
          onItem: (i: unknown) => void,
          onStreamEnd?: () => void,
        ) => () => void;
      }
    ).subscribeWithRetry("custom.stream", {}, () => {}, () => stopRef());
    stopRef = sub;

    const customReq = requestsFor(ws, "custom.stream")[0]!;
    ws.receive({ _tag: "Exit", requestId: customReq.id, exit: { _tag: "Success", value: null } });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requestsFor(ws, "custom.stream")).toHaveLength(1);

    unsub();
    backend.disconnect();
  });

  it("PAR-26: calls getTurnDiff, getFullThreadDiff, and getDiffFileContents with exact contracts", async () => {
    const { backend, ws } = await connect();

    const turnDiffPromise = backend.getTurnDiff("thr-1", 1, 3, true);
    const turnReq = requestsFor(ws, "orchestration.getTurnDiff")[0]!;
    expect(turnReq.payload).toEqual({
      threadId: "thr-1",
      fromTurnCount: 1,
      toTurnCount: 3,
      ignoreWhitespace: true,
    });
    complete(ws, turnReq.id, {
      threadId: "thr-1",
      fromTurnCount: 1,
      toTurnCount: 3,
      diff: "diff --git a/a.ts b/a.ts\n\n[truncated]",
      repositories: [
        { name: "app", repositoryPath: "/repo", relativePath: ".", diff: "diff --git a/a.ts b/a.ts" },
      ],
    });
    await expect(turnDiffPromise).resolves.toEqual({
      threadId: "thr-1",
      fromTurnCount: 1,
      toTurnCount: 3,
      diff: "diff --git a/a.ts b/a.ts\n\n[truncated]",
      truncated: true,
      repositories: [
        { name: "app", repositoryPath: "/repo", relativePath: ".", diff: "diff --git a/a.ts b/a.ts" },
      ],
    });

    const fullDiffPromise = backend.getFullThreadDiff("thr-1", 5, false);
    const fullReq = requestsFor(ws, "orchestration.getFullThreadDiff")[0]!;
    expect(fullReq.payload).toEqual({
      threadId: "thr-1",
      toTurnCount: 5,
      ignoreWhitespace: false,
    });
    complete(ws, fullReq.id, {
      threadId: "thr-1",
      fromTurnCount: 0,
      toTurnCount: 5,
      diff: "diff --git a/b.ts b/b.ts",
    });
    await expect(fullDiffPromise).resolves.toEqual({
      threadId: "thr-1",
      fromTurnCount: 0,
      toTurnCount: 5,
      diff: "diff --git a/b.ts b/b.ts",
    });

    const contentsPromise = backend.getDiffFileContents({
      cwd: "/repo",
      sourceKind: "branch-range",
      changeType: "rename-changed",
      baseRef: "main",
      headRef: "feat/x",
      oldPath: "old.ts",
      newPath: "new.ts",
    });
    const contentsReq = requestsFor(ws, "review.getDiffFileContents")[0]!;
    expect(contentsReq.payload).toEqual({
      cwd: "/repo",
      sourceKind: "branch-range",
      changeType: "rename-changed",
      baseRef: "main",
      headRef: "feat/x",
      oldPath: "old.ts",
      newPath: "new.ts",
    });
    complete(ws, contentsReq.id, { oldContents: "before", newContents: "after" });
    await expect(contentsPromise).resolves.toEqual({ oldContents: "before", newContents: "after" });

    backend.disconnect();
  });

  it("PAR-10: forwards context.records on message.dispatch without explicit undefined optional keys", async () => {
    const { backend, ws } = await connect();
    const sending = backend.sendMessage("thr-1", "Please address these", {
      context: {
        version: 1,
        records: [
          {
            version: 1,
            contextId: "ctx-1",
            kind: "review-comment",
            label: "a.ts:10-12",
            sectionId: "sec-1",
            sectionTitle: "Diff",
            filePath: "src/a.ts",
            startIndex: 10,
            endIndex: 12,
            rangeLabel: "L10-L12",
            text: "Use early return here",
            diff: "@@ -10,3 +10,3 @@\n-old\n+new",
            fenceLanguage: undefined,
          },
          {
            version: 1,
            contextId: "ctx-2",
            kind: "review-comment",
            label: "b.ts:4",
            sectionId: "sec-2",
            sectionTitle: "File",
            filePath: "src/b.ts",
            startIndex: 4,
            endIndex: 4,
            rangeLabel: "L4",
            text: "Add type guard",
            diff: "const x = value;",
            fenceLanguage: "ts",
          },
        ],
      },
    });
    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload.context).toEqual({
      version: 1,
      records: [
        {
          version: 1,
          contextId: "ctx-1",
          kind: "review-comment",
          label: "a.ts:10-12",
          sectionId: "sec-1",
          sectionTitle: "Diff",
          filePath: "src/a.ts",
          startIndex: 10,
          endIndex: 12,
          rangeLabel: "L10-L12",
          text: "Use early return here",
          diff: "@@ -10,3 +10,3 @@\n-old\n+new",
        },
        {
          version: 1,
          contextId: "ctx-2",
          kind: "review-comment",
          label: "b.ts:4",
          sectionId: "sec-2",
          sectionTitle: "File",
          filePath: "src/b.ts",
          startIndex: 4,
          endIndex: 4,
          rangeLabel: "L4",
          text: "Add type guard",
          diff: "const x = value;",
          fenceLanguage: "ts",
        },
      ],
    });
    expect("fenceLanguage" in dispatch.payload.context.records[0]).toBe(false);
    expect(Object.values(dispatch.payload.context.records[0])).not.toContain(undefined);
    complete(ws, dispatch.id);
    await sending;
    backend.disconnect();
  });

  it("PAR-02, PAR-03 & PAR-39: preserves skills, slashCommands, workspaceSnapshots, and version-skew metadata in parseServerConfig", async () => {
    const { backend, ws } = await connect();
    const reading = backend.getServerConfig(true);
    const req = requestsFor(ws, "server.getConfig")[0]!;
    complete(ws, req.id, {
      environment: {
        environmentId: "env-1",
        label: "Local",
        serverVersion: "0.9.4",
        orchestrationProtocolVersion: 3,
        capabilities: {
          threadGroups: true,
          serverSelfUpdate: true,
          serverInstallation: { kind: "npm-global", command: "npm i -g t3code@latest" },
        },
      },
      cwd: "/repo",
      hostname: "devbox",
      availableEditors: ["zed", "vscode"],
      providers: [
        {
          instanceId: "codex",
          driver: "codex",
          displayName: "Codex",
          models: [{ id: "gpt-6" }],
          skills: [
            {
              name: "review",
              displayName: "Review",
              shortDescription: "Review diff",
              path: ".agents/skills/review/SKILL.md",
              scope: "project",
              enabled: true,
              userInvocable: true,
            },
          ],
          slashCommands: [
            { name: "plan", description: "Plan mode", input: { hint: "goal" } },
          ],
          workspaceSnapshots: [
            {
              cwd: "/repo",
              checkedAt: "2026-12-24T00:00:00Z",
              skills: [{ name: "ws-skill", enabled: true }],
              slashCommands: [{ name: "ws-cmd", description: "Workspace cmd" }],
            },
          ],
        },
      ],
    });
    const cfg = await reading;
    expect(cfg.environmentId).toBe("env-1");
    expect(cfg.serverVersion).toBe("0.9.4");
    expect(cfg.orchestrationProtocolVersion).toBe(3);
    expect(cfg.serverSelfUpdate).toBe(true);
    expect(cfg.serverInstallation).toEqual({ kind: "npm-global", command: "npm i -g t3code@latest" });
    expect(cfg.threadGroupsSupported).toBe(true);
    expect(cfg.availableEditors).toEqual(["zed", "vscode"]);
    expect(cfg.providers[0]?.skills).toEqual([
      {
        name: "review",
        displayName: "Review",
        shortDescription: "Review diff",
        path: ".agents/skills/review/SKILL.md",
        scope: "project",
        enabled: true,
        userInvocable: true,
      },
    ]);
    expect(cfg.providers[0]?.slashCommands).toEqual([
      { name: "plan", description: "Plan mode", input: { hint: "goal" } },
    ]);
    expect(cfg.providers[0]?.workspaceSnapshots).toEqual([
      {
        cwd: "/repo",
        checkedAt: "2026-12-24T00:00:00Z",
        skills: [{ name: "ws-skill", enabled: true }],
        slashCommands: [{ name: "ws-cmd", description: "Workspace cmd" }],
      },
    ]);
    backend.disconnect();
  });

  it("PAR-30, PAR-27 & PAR-31: supports widened gitRunStackedAction, openInEditor options, and attachTerminal resume", async () => {
    const { backend, ws } = await connect();

    const pushPromise = backend.gitRunStackedAction("/repo", "create_pr", "feat: pr", "thr-1", {
      expectedBranch: "feat/x",
      featureBranch: true,
      filePaths: ["src/a.ts"],
    });
    const gitReq = requestsFor(ws, "git.runStackedAction")[0]!;
    expect(gitReq.payload).toMatchObject({
      cwd: "/repo",
      action: "create_pr",
      commitMessage: "feat: pr",
      threadId: "thr-1",
      expectedBranch: "feat/x",
      featureBranch: true,
      filePaths: ["src/a.ts"],
    });
    ws.receive({
      _tag: "Chunk",
      requestId: gitReq.id,
      values: [
        {
          kind: "action_finished",
          result: {
            toast: { title: "Opened PR #42" },
            pr: { url: "https://github.com/org/repo/pull/42" },
            commit: { sha: "abc1234", subject: "feat: pr" },
          },
        },
      ],
    });
    await expect(pushPromise).resolves.toEqual({
      summary: "Opened PR #42",
      prUrl: "https://github.com/org/repo/pull/42",
      commitSha: "abc1234",
    });

    const compatPromise = backend.gitRunAction("/repo", "push", undefined, undefined, {
      expectedBranch: "main",
    });
    const pushReq = requestsFor(ws, "git.runStackedAction")[1]!;
    expect(pushReq.payload).toMatchObject({ action: "push", expectedBranch: "main" });
    ws.receive({
      _tag: "Chunk",
      requestId: pushReq.id,
      values: [{ kind: "action_finished", result: { toast: { title: "Pushed main" } } }],
    });
    await expect(compatPromise).resolves.toBe("Pushed main");

    const openPromise = backend.openInEditor("/repo/src/a.ts", "vscode", {
      reveal: true,
      line: 42,
      column: 7,
    });
    const cfgReq = requestsFor(ws, "server.getConfig")[0]!;
    complete(ws, cfgReq.id, { providers: [], availableEditors: ["vscode"] });
    await vi.waitFor(() => expect(requestsFor(ws, "shell.openInEditor")).toHaveLength(1));
    const openReq = requestsFor(ws, "shell.openInEditor")[0]!;
    expect(openReq.payload).toEqual({
      cwd: "/repo/src/a.ts",
      editor: "vscode",
      reveal: true,
      line: 42,
      column: 7,
    });
    complete(ws, openReq.id);
    await openPromise;

    const onTerm = vi.fn();
    backend.attachTerminal("thr-1", "/repo", 120, 40, onTerm, "term-2", {
      afterSequence: 15,
      sessionGeneration: 3,
      maxHistoryBytes: 65536,
      resume: true,
    });
    const termReq = requestsFor(ws, "terminal.attach")[0]!;
    expect(termReq.payload).toMatchObject({
      threadId: "thr-1",
      terminalId: "term-2",
      afterSequence: 15,
      sessionGeneration: 3,
      maxHistoryBytes: 65536,
      resume: true,
    });
    ws.receive({
      _tag: "Chunk",
      requestId: termReq.id,
      values: [{ type: "snapshot", snapshot: { history: "ok", sequence: 16, sessionGeneration: 3 } }],
    });
    expect(onTerm).toHaveBeenCalledWith({
      type: "snapshot",
      data: "ok",
      sequence: 16,
      sessionGeneration: 3,
    });

    backend.disconnect();
  });

  it("supports slash command RPCs: freshContext (never steers), secrets.storePasted, provider.uploadFeedback, and server capabilities", async () => {
    const { backend, ws } = await connect();

    const cfgPromise = backend.getServerConfig(true);
    const cfgReq = requestsFor(ws, "server.getConfig")[0]!;
    complete(ws, cfgReq.id, {
      pastedSecretFiles: true,
      environment: { capabilities: { freshContext: true } },
      providers: [],
    });
    const cfg = await cfgPromise;
    expect(cfg.freshContextSupported).toBe(true);
    expect(cfg.pastedSecretFiles).toBe(true);

    // freshContext: true must queue (never steer) when an active run exists
    const sendFresh = backend.sendMessage("thr-1", "start fresh", {
      activeRunId: "run-9",
      steer: true,
      freshContext: true,
    });
    const dispatch = requestsFor(ws, "orchestration.dispatchCommand")[0]!;
    expect(dispatch.payload).toMatchObject({
      type: "message.dispatch",
      threadId: "thr-1",
      text: "start fresh",
      freshContext: true,
      dispatchMode: { type: "queue_after_active" },
    });
    complete(ws, dispatch.id);
    await sendFresh;

    const secretPromise = backend.storePastedSecret("thr-1", "sk-secret-123");
    const secretReq = requestsFor(ws, "secrets.storePasted")[0]!;
    expect(secretReq.payload).toEqual({ threadId: "thr-1", value: "sk-secret-123" });
    complete(ws, secretReq.id, { file: "/tmp/t3/secrets/files/0123456789abcdef0123456789abcdef" });
    await expect(secretPromise).resolves.toEqual({
      file: "/tmp/t3/secrets/files/0123456789abcdef0123456789abcdef",
    });

    const fbPromise = backend.uploadFeedback("thr-1", "slow tool call");
    const fbReq = requestsFor(ws, "provider.uploadFeedback")[0]!;
    expect(fbReq.payload).toEqual({ threadId: "thr-1", reason: "slow tool call" });
    complete(ws, fbReq.id, { feedbackId: "fb-42" });
    await expect(fbPromise).resolves.toEqual({ feedbackId: "fb-42" });

    // refreshProviderWorkspace fetches on-demand workspaceSnapshots and merges providerStatuses updates
    const updates: unknown[] = [];
    const unsubCfg = backend.subscribeServerConfig((c) => updates.push(c));
    const subReq = requestsFor(ws, "subscribeServerConfig")[0]!;
    ws.receive({
      _tag: "Chunk",
      requestId: subReq.id,
      values: [
        {
          type: "snapshot",
          config: {
            providers: [{ instanceId: "antigravity", driver: "antigravity", models: [], slashCommands: [], skills: [] }],
          },
        },
      ],
    });

    const refreshPromise = backend.refreshProviderWorkspace("antigravity", "/repo");
    const refreshReq = requestsFor(ws, "server.refreshProviders")[0]!;
    expect(refreshReq.payload).toEqual({ instanceId: "antigravity", cwd: "/repo" });
    complete(ws, refreshReq.id, {
      providers: [
        {
          instanceId: "antigravity",
          driver: "antigravity",
          models: [],
          workspaceSnapshots: [
            {
              cwd: "/repo",
              checkedAt: "2026-12-25T19:00:00.000Z",
              slashCommands: [{ name: "goal", description: "Run until done" }, { name: "swarm", description: "Swarm" }],
              skills: [{ name: "orca-cli", description: "Orca CLI" }],
            },
          ],
        },
      ],
    });
    const refreshed = await refreshPromise;
    expect(refreshed?.[0]?.workspaceSnapshots?.[0]?.slashCommands?.map((c) => c.name)).toEqual(["goal", "swarm"]);
    expect(refreshed?.[0]?.workspaceSnapshots?.[0]?.skills?.map((s) => s.name)).toEqual(["orca-cli"]);

    // Subsequent providerStatuses push without workspaceSnapshots must preserve the fetched snapshot
    ws.receive({
      _tag: "Chunk",
      requestId: subReq.id,
      values: [
        {
          type: "providerStatuses",
          payload: {
            providers: [
              {
                instanceId: "antigravity",
                driver: "antigravity",
                models: [],
                slashCommands: [{ name: "compact", description: "Compact" }],
              },
            ],
          },
        },
      ],
    });
    const latestCfg = updates.at(-1) as { providers: Array<{ slashCommands?: Array<{ name: string }>; workspaceSnapshots?: Array<{ cwd: string }> }> };
    expect(latestCfg.providers[0]?.slashCommands?.map((c) => c.name)).toEqual(["compact"]);
    expect(latestCfg.providers[0]?.workspaceSnapshots?.[0]?.cwd).toBe("/repo");

    unsubCfg();
    backend.disconnect();
  });

  it("maps inline image refs in sendMessage to ImageContextRecord entries using persisted attachmentId", async () => {
    const { backend, ws } = await connect();
    const localId = "LOCAL-IMG-1";
    const contextId = "image_local-img-1";
    const text = `Fix this bug [screenshot.png](t3-context://v1/image/${contextId}) please`;
    const sending = backend.sendMessage("thr-1", text, {
      attachments: [
        {
          id: localId,
          name: "screenshot.png",
          mimeType: "image/png",
          sizeBytes: 123,
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
      context: {
        version: 1,
        records: [
          {
            version: 1,
            contextId: "rc-1",
            kind: "review-comment",
            label: "a.ts:4",
            sectionId: "file:src/a.ts",
            sectionTitle: "src/a.ts",
            filePath: "src/a.ts",
            startIndex: 4,
            endIndex: 4,
            rangeLabel: "L4",
            text: "Check null",
            diff: "const x = 1;",
          },
        ],
      },
    });

    const persistReq = requestsFor(ws, "assets.persistChatAttachments")[0]!;
    complete(ws, persistReq.id, {
      attachments: [
        {
          type: "image",
          id: "persisted-att-99",
          name: "screenshot.png",
          mimeType: "image/png",
          sizeBytes: 456,
        },
      ],
    });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));

    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload.context).toEqual({
      version: 1,
      records: [
        {
          version: 1,
          contextId: "rc-1",
          kind: "review-comment",
          label: "a.ts:4",
          sectionId: "file:src/a.ts",
          sectionTitle: "src/a.ts",
          filePath: "src/a.ts",
          startIndex: 4,
          endIndex: 4,
          rangeLabel: "L4",
          text: "Check null",
          diff: "const x = 1;",
        },
        {
          version: 1,
          contextId,
          kind: "image",
          label: "screenshot.png",
          attachmentId: "persisted-att-99",
          name: "screenshot.png",
          mimeType: "image/png",
          sizeBytes: 456,
        },
      ],
    });
    complete(ws, dispatch.id, {});
    await sending;
    backend.disconnect();
  });

  it("deduplicates repeated inline image refs and drops unmatched inline refs", async () => {
    const { backend, ws } = await connect();
    const text =
      "[one.png](t3-context://v1/image/image_a1) and [one.png](t3-context://v1/image/image_a1) and [ghost.png](t3-context://v1/image/image_missing)";
    const sending = backend.sendMessage("thr-1", text, {
      attachments: [
        {
          id: "a1",
          name: "one.png",
          mimeType: "image/png",
          sizeBytes: 222,
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
    });

    const persistReq = requestsFor(ws, "assets.persistChatAttachments")[0]!;
    complete(ws, persistReq.id, {
      attachments: [
        {
          type: "image",
          id: "srv-a1",
          name: "one.png",
          mimeType: "image/png",
          sizeBytes: 222,
        },
      ],
    });
    await vi.waitFor(() => expect(requestsFor(ws, "orchestration.dispatchCommand")).toHaveLength(1));

    const [dispatch] = requestsFor(ws, "orchestration.dispatchCommand");
    expect(dispatch.payload.context).toEqual({
      version: 1,
      records: [
        {
          version: 1,
          contextId: "image_a1",
          kind: "image",
          label: "one.png",
          attachmentId: "srv-a1",
          name: "one.png",
          mimeType: "image/png",
          sizeBytes: 222,
        },
      ],
    });
    complete(ws, dispatch.id, {});
    await sending;
    backend.disconnect();
  });
});
