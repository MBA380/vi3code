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

  removeEventListener(type: string, fn: (ev: unknown) => void) {
    this.listeners.get(type)?.delete(fn);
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

  it("BUG-P10: does not trigger onDisconnect after connect() timeout followed by late open/close", async () => {
    vi.useFakeTimers();
    try {
      const onDisconnect = vi.fn();
      const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws", { onDisconnect });
      const connecting = client.connect(100);
      const ws = MockWebSocket.instances[0]!;
      vi.advanceTimersByTime(100);
      await expect(connecting).rejects.toThrow("WebSocket connection timed out");
      ws.open();
      ws.close(1006, "late close");
      expect(onDisconnect).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("BUG-P11: calling connect() twice closes the first socket without disabling future onDisconnect", async () => {
    const onDisconnect = vi.fn();
    const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws", { onDisconnect });
    const c1 = client.connect();
    const ws1 = MockWebSocket.instances[0]!;
    ws1.open();
    await c1;

    const c2 = client.connect();
    const ws2 = MockWebSocket.instances[1]!;
    expect(ws1.readyState).toBe(MockWebSocket.CLOSED);
    ws2.open();
    await c2;

    ws2.close(1006, "real drop");
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onDisconnect).toHaveBeenCalledWith("real drop");
  });

  it("BUG-P12: cleans up pending entry and notifies error when ws.send throws", async () => {
    const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws");
    const connecting = client.connect();
    const ws = MockWebSocket.instances[0]!;
    ws.open();
    await connecting;

    ws.send = () => {
      throw new Error("send boom");
    };
    await expect(client.call("server.getConfig")).rejects.toThrow("send boom");
    expect((client as unknown as { pending: Map<string, unknown> }).pending.size).toBe(0);

    const onEnd = vi.fn();
    client.subscribe("stream", {}, () => {}, onEnd);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0]?.[0]?.message).toBe("send boom");
    expect((client as unknown as { pending: Map<string, unknown> }).pending.size).toBe(0);
    client.close();
  });

  it("BUG-P13: Defect frame fails pending requests, closes socket, and triggers onDisconnect", async () => {
    const onDisconnect = vi.fn();
    const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws", { onDisconnect });
    const connecting = client.connect();
    const ws = MockWebSocket.instances[0]!;
    ws.open();
    await connecting;

    const pending = client.call("server.getConfig");
    ws.receive({ _tag: "Defect", defect: { message: "fatal defect" } });
    await expect(pending).rejects.toThrow("fatal defect");
    expect(ws.readyState).toBe(MockWebSocket.CLOSED);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onDisconnect).toHaveBeenCalledWith("fatal defect");
  });

  it("BUG-P14: heartbeat timeout immediately fails pending requests and invokes onDisconnect even if close stalls", async () => {
    vi.useFakeTimers();
    try {
      const onDisconnect = vi.fn();
      const client = new EffectRpcSocket("ws://127.0.0.1:3773/ws", { onDisconnect });
      const connecting = client.connect();
      const ws = MockWebSocket.instances[0]!;
      ws.open();
      await connecting;

      // Simulate half-open TCP where close() never emits "close"
      ws.close = () => {
        ws.readyState = MockWebSocket.CLOSED;
      };
      const pending = client.call("slow.op");
      vi.advanceTimersByTime(5_000); // sends Ping
      vi.advanceTimersByTime(20_000); // heartbeat timeout
      await expect(pending).rejects.toThrow("Heartbeat timed out");
      expect(onDisconnect).toHaveBeenCalledTimes(1);
      expect(onDisconnect).toHaveBeenCalledWith("Heartbeat timed out");
    } finally {
      vi.useRealTimers();
    }
  });
});
