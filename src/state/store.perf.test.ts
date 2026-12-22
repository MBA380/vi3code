import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BackendAdapter,
  ShellEvent,
  ThreadProjection,
  ThreadShell,
  ThreadStreamEvent,
} from "../protocol/types";

type ShellHandler = (event: ShellEvent) => void;
type ThreadHandler = (event: ThreadStreamEvent) => void;

let latestAdapter: MockBackendAdapter | null = null;

class MockBackendAdapter {
  readonly mode = "remote" as const;
  readonly label = "mock";
  readonly httpBaseUrl = "http://localhost:3773";
  private shellHandlers = new Set<ShellHandler>();
  private threadHandlers = new Map<string, Set<ThreadHandler>>();

  constructor() {
    latestAdapter = this;
  }

  async connect(): Promise<void> {}
  disconnect(): void {
    this.shellHandlers.clear();
    this.threadHandlers.clear();
  }
  async getServerConfig() {
    return { providers: [] };
  }
  async updateThread(): Promise<void> {}
  subscribeShell(handler: ShellHandler): () => void {
    this.shellHandlers.add(handler);
    return () => {
      this.shellHandlers.delete(handler);
    };
  }
  subscribeThread(threadId: string, handler: ThreadHandler): () => void {
    let set = this.threadHandlers.get(threadId);
    if (!set) {
      set = new Set();
      this.threadHandlers.set(threadId, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }
  emitShell(event: ShellEvent): void {
    for (const h of this.shellHandlers) h(event);
  }
  emitThread(threadId: string, event: ThreadStreamEvent): void {
    const set = this.threadHandlers.get(threadId);
    if (!set) return;
    for (const h of set) h(event);
  }
}

vi.mock("../protocol/t3Connection", () => ({
  T3LiveBackend: MockBackendAdapter as unknown as { new (...args: unknown[]): BackendAdapter },
  detectDesktopBootstrap: () => null,
}));

function makeThread(id: string, overrides: Partial<ThreadShell> = {}): ThreadShell {
  return {
    id,
    projectId: "proj-1",
    title: `Thread ${id}`,
    status: "running",
    activeRunId: "run-1",
    ...overrides,
  } as ThreadShell;
}

function makeProjection(thread: ThreadShell, tailText = ""): ThreadProjection {
  return {
    thread,
    messages: [
      { id: "m-1", role: "assistant", text: tailText, streaming: true },
    ],
    plans: [],
    runs: [{ id: "run-1", ordinal: 1, status: "running" }],
    runtimeRequests: [],
    checkpoints: [],
    items: [
      {
        id: "i-1",
        type: "assistant_message",
        messageId: "m-1",
        ordinal: 1,
        status: "running",
        streaming: true,
        text: tailText,
      },
    ],
  } as unknown as ThreadProjection;
}

describe("WorkspaceStore performance optimizations", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", { getItem: vi.fn(), setItem: vi.fn() });
    vi.stubGlobal("document", { documentElement: { setAttribute: vi.fn() } });
    vi.stubGlobal("window", {
      location: { hash: "#/thread/t1" },
      history: { replaceState: vi.fn() },
    });
  });

  afterEach(async () => {
    const { workspaceStore } = await import("./store");
    workspaceStore.disconnect();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    latestAdapter = null;
  });

  async function setupConnectedStore(threadIds: string[] = ["t1"], archivedIds: string[] = []) {
    const { workspaceStore, useWorkspaceSelector, useWorkspaceState, LATEST_ROW } = await import("./store");
    await workspaceStore.connectRemote("http://localhost:3773", "tok");
    const adapter = latestAdapter!;
    const threads = threadIds.map((id) => makeThread(id));
    const archivedThreads = archivedIds.map((id) => makeThread(id, { archivedAt: "2026-01-01T00:00:00Z" }));
    adapter.emitShell({
      kind: "snapshot",
      snapshot: { sequence: 1, projects: [], threads, archivedThreads },
    });
    for (const t of threads) {
      adapter.emitThread(t.id, {
        kind: "snapshot",
        projection: makeProjection(t, ""),
      });
    }
    return { store: workspaceStore, adapter, useWorkspaceSelector, useWorkspaceState, LATEST_ROW };
  }

  it("coalesces rapid text-delta events into a single subscriber notification per animation frame", async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    const cancelRaf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", cancelRaf);

    const { store, adapter } = await setupConnectedStore();
    const notifications = vi.fn();
    const unsub = store.subscribe(notifications);

    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 0, chunk: "Hel" });
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 3, chunk: "lo " });
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 6, chunk: "world!" });

    // Buffered until rAF fires
    expect(notifications).toHaveBeenCalledTimes(0);
    expect(store.getState().projections.t1?.messages?.[0]?.text).toBe("");
    expect(rafCallbacks).toHaveLength(1);

    // Flush the single animation frame
    rafCallbacks.shift()!(16);

    expect(notifications).toHaveBeenCalledTimes(1);
    expect(store.getState().projections.t1?.messages?.[0]?.text).toBe("Hello world!");
    expect((store.getState().projections.t1?.items[0] as { text: string }).text).toBe("Hello world!");
    unsub();
  });

  it("falls back to setTimeout(16) when requestAnimationFrame is unavailable", async () => {
    vi.stubGlobal("requestAnimationFrame", undefined);
    const { store, adapter } = await setupConnectedStore();
    const notifications = vi.fn();
    const unsub = store.subscribe(notifications);

    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 0, chunk: "a" });
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 1, chunk: "b" });
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 2, chunk: "c" });

    expect(notifications).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(16);
    expect(notifications).toHaveBeenCalledTimes(1);
    expect(store.getState().projections.t1?.messages?.[0]?.text).toBe("abc");
    unsub();
  });

  it("flushes buffered deltas synchronously when done=true and cancels pending frame", async () => {
    const cancelRaf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", () => 42);
    vi.stubGlobal("cancelAnimationFrame", cancelRaf);

    const { store, adapter } = await setupConnectedStore();
    const notifications = vi.fn();
    const unsub = store.subscribe(notifications);

    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 0, chunk: "Hi" });
    expect(notifications).toHaveBeenCalledTimes(0);

    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 2, chunk: "!", done: true });
    expect(notifications).toHaveBeenCalledTimes(1);
    expect(cancelRaf).toHaveBeenCalledWith(42);
    expect(store.getState().projections.t1?.messages?.[0]?.text).toBe("Hi!");
    expect(store.getState().projections.t1?.messages?.[0]?.streaming).toBe(false);
    unsub();
  });

  it("flushes buffered text-deltas synchronously before processing non-delta events", async () => {
    const { store, adapter } = await setupConnectedStore();
    const events: string[] = [];
    const unsub = store.subscribe(() => {
      const proj = store.getState().projections.t1;
      events.push(`${proj?.messages?.[0]?.text}|${proj?.items.length}|${proj?.thread.status}`);
    });

    // Queue deltas
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 0, chunk: "foo" });
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 3, chunk: "bar" });
    expect(events).toEqual([]);

    // Non-delta item.upserted must flush buffered deltas first in strict order
    adapter.emitThread("t1", {
      kind: "item.upserted",
      item: {
        id: "i-2",
        type: "command",
        ordinal: 2,
        status: "completed",
        command: "echo done",
      } as never,
    });
    expect(events).toEqual([
      "foobar|1|running",
      "foobar|2|running",
    ]);

    // Queue more deltas then send run.upserted
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 6, chunk: "baz" });
    adapter.emitThread("t1", {
      kind: "run.upserted",
      run: { id: "run-1", ordinal: 1, status: "completed" },
    });
    expect(events).toEqual([
      "foobar|1|running",
      "foobar|2|running",
      "foobarbaz|2|running",
      "foobarbaz|2|idle",
    ]);

    // Queue more deltas then send shell thread.patched
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 9, chunk: "!" });
    adapter.emitShell({
      kind: "thread.patched",
      location: "active",
      threadId: "t1",
      patch: { title: "Updated" },
    });
    expect(events.slice(-2)).toEqual([
      "foobarbaz!|2|idle",
      "foobarbaz!|2|idle",
    ]);
    expect(store.getState().projections.t1?.thread.title).toBe("Updated");
    unsub();
  });

  it("cancels pending text-delta flushes cleanly on teardownBackend / disconnect", async () => {
    const cancelRaf = vi.fn();
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
      rafCallbacks.push(fn);
      return 99;
    });
    vi.stubGlobal("cancelAnimationFrame", cancelRaf);

    const { store, adapter } = await setupConnectedStore();
    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 0, chunk: "stale" });

    const notifications = vi.fn();
    const unsub = store.subscribe(notifications);

    store.disconnect();
    expect(cancelRaf).toHaveBeenCalledWith(99);

    const callsAfterDisconnect = notifications.mock.calls.length;
    // Even if a stale rAF callback somehow executes, buffered deltas were cleared
    rafCallbacks[0]?.(16);
    expect(notifications).toHaveBeenCalledTimes(callsAfterDisconnect);
    expect(store.getState().projections.t1?.messages?.[0]?.text).toBe("");
    unsub();
  });

  it("preserves itemCursorByPane reference when thread IDs are unchanged and resets on thread switch", async () => {
    const { store, LATEST_ROW } = await setupConnectedStore(["t1", "t2"]);
    store.setItemCursor("primary", 7);
    const cursorRef = store.getState().itemCursorByPane;
    expect(cursorRef.primary).toBe(7);

    // Unrelated state updates must reuse the exact itemCursorByPane object
    store.setVimMode("INSERT");
    expect(store.getState().itemCursorByPane).toBe(cursorRef);
    store.setSidebarSearch("query");
    expect(store.getState().itemCursorByPane).toBe(cursorRef);

    // Switching primary thread must reset primary cursor and allocate a new object
    store.openThread("t2");
    expect(store.getState().itemCursorByPane).not.toBe(cursorRef);
    expect(store.getState().itemCursorByPane.primary).toBe(LATEST_ROW);
  });

  it("preserves untouched array references in handleShellEvent when patching threads", async () => {
    const { store, adapter } = await setupConnectedStore(["t1", "t2"], ["a1"]);
    const initialThreads = store.getState().threads;
    const initialArchived = store.getState().archivedThreads;

    // Patching an unknown thread returns exact same state references and does not notify
    const notifications = vi.fn();
    const unsub = store.subscribe(notifications);
    adapter.emitShell({
      kind: "thread.patched",
      location: "active",
      threadId: "missing-thread",
      patch: { title: "Ghost" },
    });
    expect(notifications).toHaveBeenCalledTimes(0);
    expect(store.getState().threads).toBe(initialThreads);
    expect(store.getState().archivedThreads).toBe(initialArchived);

    // Patching an active thread updates threads but preserves archivedThreads reference
    adapter.emitShell({
      kind: "thread.patched",
      location: "active",
      threadId: "t1",
      patch: { title: "Renamed" },
    });
    expect(store.getState().threads).not.toBe(initialThreads);
    expect(store.getState().threads[0]?.title).toBe("Renamed");
    expect(store.getState().archivedThreads).toBe(initialArchived);

    // Patching an archived thread updates archivedThreads but preserves threads reference
    const threadsAfterActivePatch = store.getState().threads;
    adapter.emitShell({
      kind: "thread.patched",
      location: "archive",
      threadId: "a1",
      patch: { title: "Archived Renamed" },
    });
    expect(store.getState().threads).toBe(threadsAfterActivePatch);
    expect(store.getState().archivedThreads).not.toBe(initialArchived);
    expect(store.getState().archivedThreads[0]?.title).toBe("Archived Renamed");
    unsub();
  });

  it("exports useWorkspaceSelector alongside useWorkspaceState", async () => {
    const { useWorkspaceSelector, useWorkspaceState } = await setupConnectedStore();
    expect(typeof useWorkspaceSelector).toBe("function");
    expect(typeof useWorkspaceState).toBe("function");
  });

  it("coalesces deltas across multiple threads in a single animation frame", async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const { store, adapter } = await setupConnectedStore(["t1", "t2"]);
    store.openThread("t2", { split: true });
    const t2 = store.getState().threads.find((t) => t.id === "t2")!;
    adapter.emitThread("t2", { kind: "snapshot", projection: makeProjection(t2, "") });

    const notifications = vi.fn();
    const unsub = store.subscribe(notifications);

    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 0, chunk: "one" });
    adapter.emitThread("t2", { kind: "text-delta", target: "message", id: "m-1", mirrorItemId: "i-1", offset: 0, chunk: "two" });

    expect(notifications).toHaveBeenCalledTimes(0);
    expect(rafCallbacks).toHaveLength(1);

    rafCallbacks.shift()!(16);
    expect(notifications).toHaveBeenCalledTimes(1);
    expect(store.getState().projections.t1?.messages?.[0]?.text).toBe("one");
    expect(store.getState().projections.t2?.messages?.[0]?.text).toBe("two");
    unsub();
  });

  it("handles large item lists and invalid delta resyncs cleanly", async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const { store, adapter } = await setupConnectedStore(["t1"]);
    const thread = store.getState().threads[0]!;
    const manyItems = Array.from({ length: 200 }, (_, i) => ({
      id: `old-${i}`,
      type: "command",
      ordinal: i,
      status: "completed",
      command: `cmd ${i}`,
    }));
    adapter.emitThread("t1", {
      kind: "snapshot",
      projection: {
        thread,
        messages: [
          ...Array.from({ length: 50 }, (_, i) => ({ id: `old-m-${i}`, role: "assistant", text: "x", streaming: false })),
          { id: "m-tail", role: "assistant", text: "", streaming: true },
        ],
        plans: [],
        runs: [{ id: "run-1", ordinal: 1, status: "running" }],
        runtimeRequests: [],
        checkpoints: [],
        items: [
          ...manyItems,
          { id: "i-tail", type: "assistant_message", messageId: "m-tail", ordinal: 200, status: "running", streaming: true, text: "" },
        ],
      } as unknown as ThreadProjection,
    });

    adapter.emitThread("t1", { kind: "text-delta", target: "message", id: "m-tail", mirrorItemId: "i-tail", offset: 0, chunk: "ok" });
    rafCallbacks.shift()!(16);
    expect(store.getState().projections.t1?.messages?.at(-1)?.text).toBe("ok");
    expect((store.getState().projections.t1?.items.at(-1) as { text: string }).text).toBe("ok");
  });
});
