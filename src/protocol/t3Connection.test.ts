import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { T3LiveBackend } from "./t3Connection";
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

describe("T3LiveBackend subscribeShell enrichment handling", () => {
  const originalWs = globalThis.WebSocket;
  const originalFetch = globalThis.fetch;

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
    vi.stubGlobal("WebSocket", originalWs);
    vi.stubGlobal("fetch", originalFetch);
  });

  it("emits project.updated instead of wiping threads on resolvedRepositoryIdentityRoots enrichment snapshots", async () => {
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
});
