import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { EffectRpcSocket } from "./rpcClient";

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

  close(code = 1000, reason = "") {
    this.readyState = MockWebSocket.CLOSED;
    this.emit("close", { code, reason });
  }

  open() {
    this.readyState = MockWebSocket.OPEN;
    this.emit("open", {});
  }

  receive(payload: unknown) {
    this.emit("message", { data: JSON.stringify(payload) });
  }

  private emit(type: string, ev: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

describe("EffectRpcSocket", () => {
  const originalWs = globalThis.WebSocket;

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.stubGlobal("WebSocket", originalWs);
  });

  it("encodes Effect-RPC unary Request and resolves Success Exit", async () => {
    const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws?orchestrationProtocol=2");
    const connecting = client.connect();
    const ws = MockWebSocket.instances[0]!;
    ws.open();
    await connecting;

    const promise = client.call<{ ok: boolean }>("server.getConfig", {});
    const req = JSON.parse(ws.sent[0]!);
    expect(req).toEqual({
      _tag: "Request",
      id: "1",
      tag: "server.getConfig",
      payload: {},
      headers: [],
    });

    ws.receive({
      _tag: "Exit",
      requestId: "1",
      exit: { _tag: "Success", value: { ok: true } },
    });

    await expect(promise).resolves.toEqual({ ok: true });
    client.close();
  });

  it("streams Chunk values, sends Ack per chunk, and sends Interrupt on unsubscribe", async () => {
    const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws?orchestrationProtocol=2");
    const connecting = client.connect();
    const ws = MockWebSocket.instances[0]!;
    ws.open();
    await connecting;

    const received: unknown[] = [];
    const unsubscribe = client.subscribe("orchestration.subscribeShell", {}, (item) => {
      received.push(item);
    });

    ws.receive([
      { _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot" }, { kind: "cursor", sequence: 2 }] },
    ]);

    expect(received).toEqual([{ kind: "snapshot" }, { kind: "cursor", sequence: 2 }]);
    expect(JSON.parse(ws.sent[1]!)).toEqual({ _tag: "Ack", requestId: "1" });

    unsubscribe();
    expect(JSON.parse(ws.sent[2]!)).toEqual({ _tag: "Interrupt", requestId: "1" });
    client.close();
  });

  it("stops delivering remaining chunk values after unsubscribe inside handler", async () => {
    const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws");
    const connecting = client.connect();
    const ws = MockWebSocket.instances[0]!;
    ws.open();
    await connecting;

    const received: number[] = [];
    let unsub: (() => void) | undefined;
    unsub = client.subscribe<number>("stream", {}, (item) => {
      received.push(item);
      if (item === 1) unsub?.();
    });

    ws.receive({ _tag: "Chunk", requestId: "1", values: [1, 2, 3] });
    expect(received).toEqual([1]);
    client.close();
  });

  it("gates onDisconnect on opened && !closed", async () => {
    const onDisconnect = vi.fn();
    const failed = new EffectRpcSocket("ws://127.0.0.1:3773/ws", { onDisconnect });
    const connecting = failed.connect();
    MockWebSocket.instances[0]!.close(1006, "refused");
    await expect(connecting).rejects.toThrow("refused");
    expect(onDisconnect).not.toHaveBeenCalled();

    const ok = new EffectRpcSocket("ws://127.0.0.1:3773/ws", { onDisconnect });
    const connecting2 = ok.connect();
    const ws2 = MockWebSocket.instances[1]!;
    ws2.open();
    await connecting2;
    ws2.close(1006, "dropped");
    expect(onDisconnect).toHaveBeenCalledWith("dropped");
  });

  it("closes a half-open socket when no inbound frame arrives after Ping", async () => {
    vi.useFakeTimers();
    try {
      const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws");
      const connecting = client.connect();
      const ws = MockWebSocket.instances[0]!;
      ws.open();
      await connecting;

      // 5s idle triggers first Ping.
      vi.advanceTimersByTime(5_000);
      expect(JSON.parse(ws.sent[0]!)).toEqual({ _tag: "Ping" });
      expect(ws.readyState).toBe(MockWebSocket.OPEN);

      // Inbound Pong resets the liveness window.
      vi.advanceTimersByTime(15_000);
      ws.receive({ _tag: "Pong" });
      vi.advanceTimersByTime(15_000);
      expect(ws.readyState).toBe(MockWebSocket.OPEN);

      // 20s after the next Ping without inbound traffic closes the socket.
      vi.advanceTimersByTime(15_000);
      expect(ws.readyState).toBe(MockWebSocket.CLOSED);
      client.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
