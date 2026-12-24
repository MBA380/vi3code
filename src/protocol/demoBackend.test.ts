import { afterEach, describe, expect, it, vi } from "vitest";
import { DemoBackend } from "./demoBackend";

describe("DemoBackend", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("BUG-P36: removes completed timers from activeTimers", async () => {
    vi.useFakeTimers();
    const backend = new DemoBackend();
    await backend.sendMessage("thr-ws-protocol", "hello timer test");
    const timers = (backend as unknown as { activeTimers: Set<unknown> }).activeTimers;
    expect(timers.size).toBeGreaterThan(0);

    await vi.runAllTimersAsync();
    expect(timers.size).toBe(0);
    backend.disconnect();
  });

  it("BUG-P37: generates distinct IDs for synchronous operations", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    const backend = new DemoBackend();
    const id1 = await backend.launchThread({ projectId: "proj-vi3code", title: "A" });
    const id2 = await backend.launchThread({ projectId: "proj-vi3code", title: "B" });
    expect(id1).not.toBe(id2);

    const p1 = await backend.addProject("/tmp/demo-a");
    const p2 = await backend.addProject("/tmp/demo-b");
    expect(p1).not.toBe(p2);
    backend.disconnect();
  });

  it("BUG-P38: stopThread is a no-op on an idle thread", async () => {
    const backend = new DemoBackend();
    const patches: Array<Record<string, unknown>> = [];
    backend.subscribeShell((ev) => {
      if (ev.kind === "thread.patched" && ev.threadId === "thr-ws-protocol") {
        patches.push(ev.patch as Record<string, unknown>);
      }
    });
    await backend.stopThread("thr-ws-protocol");
    expect(patches).toHaveLength(0);
    backend.disconnect();
  });

  it("BUG-P39: deleteThread removes all 6 per-thread map entries", async () => {
    const backend = new DemoBackend();
    const threadId = await backend.launchThread({ projectId: "proj-vi3code", title: "Disposable" });
    backend.subscribeThread(threadId, () => {});
    backend.subscribePromptSuggestion(threadId, () => {});
    await backend.openPreviewSession(threadId, "http://127.0.0.1:5173");
    await backend.sendMessage(threadId, "seed item");

    await backend.deleteThread(threadId);
    const internals = backend as unknown as Record<string, Map<string, unknown>>;
    for (const mapName of [
      "itemsByThread",
      "runsByThread",
      "messagesByThread",
      "threadListeners",
      "promptSuggestionListeners",
      "previewSessions",
    ]) {
      expect(internals[mapName]!.has(threadId), mapName).toBe(false);
    }
    backend.disconnect();
  });
});
