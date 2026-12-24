/**
 * Minimal, zero-dependency Effect-RPC v4 WebSocket JSON protocol client.
 *
 * Wire format verified directly against `effect@4.2.0` (`RpcSerialization.json`
 * + `RpcMessage.EncodedSchema`) used by T3 Code's `/ws` endpoint:
 * - Request:   `{ _tag: "Request", id, tag, payload, headers: [] }`
 * - Ack:       `{ _tag: "Ack", requestId }`
 * - Interrupt: `{ _tag: "Interrupt", requestId }`
 * - Ping/Pong: `{ _tag: "Ping" }` / `{ _tag: "Pong" }`
 * - Chunk:     `{ _tag: "Chunk", requestId, values: [...] }`
 * - Exit:      `{ _tag: "Exit", requestId, exit: { _tag: "Success", value } | { _tag: "Failure", cause } }`
 */

interface RpcServerChunkFrame {
  readonly _tag: "Chunk";
  readonly requestId: string | number;
  readonly values: unknown;
}

interface RpcServerExitFrame {
  readonly _tag: "Exit";
  readonly requestId: string | number;
  readonly exit:
    | { readonly _tag: "Success"; readonly value: unknown }
    | { readonly _tag: "Failure"; readonly cause: unknown };
}

interface RpcServerDefectFrame {
  readonly _tag: "Defect";
  readonly defect: unknown;
}

interface RpcServerPongFrame {
  readonly _tag: "Pong";
}

type RpcServerFrame =
  | RpcServerChunkFrame
  | RpcServerExitFrame
  | RpcServerDefectFrame
  | RpcServerPongFrame;

interface PendingUnary {
  readonly kind: "unary";
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

interface PendingStream {
  readonly kind: "stream";
  readonly onItem: (item: unknown) => void;
  readonly onEnd?: (error?: Error) => void;
}

type PendingEntry = PendingUnary | PendingStream;

function formatRpcFailure(cause: unknown): string {
  if (typeof cause === "string") return cause;
  if (cause && typeof cause === "object") {
    const obj = cause as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message.length > 0 && obj.message !== "Missing key") {
      return obj.message;
    }
    if (Array.isArray(cause)) {
      for (const item of cause) {
        if (item && typeof item === "object") {
          const entry = item as Record<string, unknown>;
          const inner = (entry.error ?? entry.defect ?? entry) as Record<string, unknown>;
          if (inner && typeof inner === "object") {
            const msg = typeof inner.message === "string" ? inner.message : "";
            const detail = inner.cause ?? inner.issue;
            if (msg && msg !== "Missing key") return msg;
            if (detail && typeof detail === "object") {
              try {
                return `${msg || "Schema error"}: ${JSON.stringify(detail).slice(0, 220)}`;
              } catch {}
            }
            if (msg) return msg;
          }
        }
      }
    }
    if ("error" in obj && obj.error && typeof obj.error === "object") {
      const err = obj.error as Record<string, unknown>;
      if (typeof err.message === "string" && err.message !== "Missing key") return err.message;
    }
    try {
      return JSON.stringify(cause).slice(0, 280);
    } catch {
      return String(cause);
    }
  }
  return "RPC request failed";
}

export class EffectRpcSocket {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<string, PendingEntry>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastInboundMs = 0;
  private pingSentAtMs: number | null = null;
  private closed = false;
  private detachListeners: (() => void) | null = null;
  private cancelPendingConnect: ((reason: string) => void) | null = null;
  private readonly onDisconnect?: (reason: string) => void;

  constructor(
    private readonly socketUrl: string,
    options?: { readonly onDisconnect?: (reason: string) => void },
  ) {
    this.onDisconnect = options?.onDisconnect;
  }

  connect(timeoutMs = 15_000): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error("Socket already closed"));
        return;
      }
      if (this.ws || this.cancelPendingConnect) {
        this.teardownSocket("Replaced by new connection");
      }

      let settled = false;
      let opened = false;
      const ws = new WebSocket(this.socketUrl);
      this.ws = ws;

      const onOpen = () => {
        if (this.ws !== ws) return;
        clearTimeout(timer);
        opened = true;
        this.lastInboundMs = Date.now();
        this.pingSentAtMs = null;
        this.startHeartbeat();
        if (!settled) {
          settled = true;
          this.cancelPendingConnect = null;
          resolve();
        }
      };

      const onMessage = (event: MessageEvent) => {
        if (this.ws !== ws) return;
        this.lastInboundMs = Date.now();
        this.pingSentAtMs = null;
        this.handleRawMessage(event.data);
      };

      const onError = () => {
        if (this.ws !== ws) return;
        if (!settled) {
          settled = true;
          this.cancelPendingConnect = null;
          clearTimeout(timer);
          reject(new Error("WebSocket connection failed"));
        }
      };

      const onClose = (ev: CloseEvent) => {
        if (this.ws !== ws) return;
        clearTimeout(timer);
        this.stopHeartbeat();
        this.ws = null;
        detach();
        if (this.detachListeners === detach) this.detachListeners = null;
        this.cancelPendingConnect = null;
        const reason = ev.reason || `WebSocket closed (code ${ev.code})`;
        if (!settled) {
          settled = true;
          reject(new Error(reason));
        }
        this.failAllPending(new Error(reason));
        if (opened && !this.closed) {
          this.onDisconnect?.(reason);
        }
      };

      const detach = () => {
        clearTimeout(timer);
        if (typeof ws.removeEventListener === "function") {
          ws.removeEventListener("open", onOpen);
          ws.removeEventListener("message", onMessage);
          ws.removeEventListener("error", onError);
          ws.removeEventListener("close", onClose);
        }
      };
      this.detachListeners = detach;
      this.cancelPendingConnect = (reason: string) => {
        if (!settled) {
          settled = true;
          reject(new Error(reason));
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.closed = true;
          this.cancelPendingConnect = null;
          this.stopHeartbeat();
          detach();
          if (this.detachListeners === detach) this.detachListeners = null;
          if (this.ws === ws) this.ws = null;
          try {
            ws.close();
          } catch {}
          reject(new Error("WebSocket connection timed out"));
        }
      }, timeoutMs);

      ws.addEventListener("open", onOpen);
      ws.addEventListener("message", onMessage);
      ws.addEventListener("error", onError);
      ws.addEventListener("close", onClose);
    });
  }

  private teardownSocket(reason: string): void {
    this.stopHeartbeat();
    const cancel = this.cancelPendingConnect;
    this.cancelPendingConnect = null;
    const detach = this.detachListeners;
    this.detachListeners = null;
    const ws = this.ws;
    this.ws = null;
    detach?.();
    cancel?.(reason);
    for (const [id, entry] of this.pending.entries()) {
      if (entry.kind === "stream" && ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ _tag: "Interrupt", requestId: id }));
        } catch {}
      }
    }
    this.failAllPending(new Error(reason));
    if (ws && ws.readyState <= WebSocket.OPEN) {
      try {
        ws.close(1000, "client close");
      } catch {}
    }
  }

  private handleFatalDisconnect(reason: string): void {
    const wasClosed = this.closed;
    this.closed = true;
    this.stopHeartbeat();
    const cancel = this.cancelPendingConnect;
    this.cancelPendingConnect = null;
    const detach = this.detachListeners;
    this.detachListeners = null;
    const ws = this.ws;
    this.ws = null;
    detach?.();
    cancel?.(reason);
    this.failAllPending(new Error(reason));
    if (ws && ws.readyState <= WebSocket.OPEN) {
      try {
        ws.close(4000, reason.slice(0, 120));
      } catch {}
    }
    if (!wasClosed) {
      this.onDisconnect?.(reason);
    }
  }

  close(): void {
    this.closed = true;
    this.teardownSocket("Client disconnected");
  }

  call<T = unknown>(tag: string, payload: Record<string, unknown> = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error("WebSocket is not connected"));
        return;
      }
      const id = String(this.nextId++);
      this.pending.set(id, {
        kind: "unary",
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      const sendErr = this.sendRaw({
        _tag: "Request",
        id,
        tag,
        payload,
        headers: [],
      });
      if (sendErr) {
        this.pending.delete(id);
        reject(sendErr);
      }
    });
  }

  subscribe<T = unknown>(
    tag: string,
    payload: Record<string, unknown>,
    onItem: (item: T) => void,
    onEnd?: (error?: Error) => void,
  ): () => void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      onEnd?.(new Error("WebSocket is not connected"));
      return () => {};
    }
    const id = String(this.nextId++);
    this.pending.set(id, {
      kind: "stream",
      onItem: onItem as (item: unknown) => void,
      onEnd,
    });
    const sendErr = this.sendRaw({
      _tag: "Request",
      id,
      tag,
      payload,
      headers: [],
    });
    if (sendErr) {
      this.pending.delete(id);
      onEnd?.(sendErr);
      return () => {};
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      if (this.pending.delete(id)) {
        this.sendRaw({ _tag: "Interrupt", requestId: id });
      }
    };
  }

  private sendRaw(frame: Record<string, unknown>): Error | null {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return new Error("WebSocket is not connected");
    }
    try {
      this.ws.send(JSON.stringify(frame));
      return null;
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }

  private handleRawMessage(raw: unknown): void {
    if (typeof raw !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const frames: ReadonlyArray<RpcServerFrame> = Array.isArray(parsed)
      ? (parsed as RpcServerFrame[])
      : [parsed as RpcServerFrame];

    for (const frame of frames) {
      if (!frame || typeof frame !== "object") continue;
      if (frame._tag === "Pong") continue;
      if (frame._tag === "Defect") {
        this.handleFatalDisconnect(formatRpcFailure(frame.defect));
        return;
      }
      if (frame._tag === "Chunk") {
        const reqId = String(frame.requestId);
        const entry = this.pending.get(reqId);
        if (!entry || entry.kind !== "stream") continue;
        // Acknowledge chunk so the server advances its output window.
        this.sendRaw({ _tag: "Ack", requestId: reqId });
        const values = Array.isArray(frame.values) ? frame.values : [frame.values];
        for (const item of values) {
          try {
            entry.onItem(item);
          } catch (err) {
            console.error("[vi3code rpc] stream handler error:", err);
          }
          if (this.pending.get(reqId) !== entry) break;
        }
        continue;
      }
      if (frame._tag === "Exit") {
        const reqId = String(frame.requestId);
        const entry = this.pending.get(reqId);
        if (!entry) continue;
        this.pending.delete(reqId);
        const exit = frame.exit;
        if (exit && exit._tag === "Success") {
          if (entry.kind === "unary") {
            entry.resolve(exit.value);
          } else {
            entry.onEnd?.();
          }
        } else {
          const error = new Error(formatRpcFailure(exit && "cause" in exit ? exit.cause : exit));
          if (entry.kind === "unary") {
            entry.reject(error);
          } else {
            entry.onEnd?.(error);
          }
        }
      }
    }
  }

  private failAllPending(error: Error): void {
    const entries = Array.from(this.pending.values());
    this.pending.clear();
    for (const entry of entries) {
      if (entry.kind === "unary") {
        entry.reject(error);
      } else {
        entry.onEnd?.(error);
      }
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      if (this.pingSentAtMs !== null && now - this.pingSentAtMs >= 20_000) {
        this.handleFatalDisconnect("Heartbeat timed out");
        return;
      }
      const idleMs = now - this.lastInboundMs;
      if (idleMs >= 5_000) {
        if (this.pingSentAtMs === null) this.pingSentAtMs = now;
        this.sendRaw({ _tag: "Ping" });
      }
    }, 5_000);
  }

  private stopHeartbeat(): void {
    this.pingSentAtMs = null;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
