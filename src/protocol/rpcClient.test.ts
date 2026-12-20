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
});
