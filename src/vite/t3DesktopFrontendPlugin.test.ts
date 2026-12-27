import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  let supportsMlDsa44 = false;
  try {
    actual.generateKeyPairSync("ml-dsa-44" as never);
    supportsMlDsa44 = true;
  } catch {
    supportsMlDsa44 = false;
  }
  if (supportsMlDsa44) return actual;
  return {
    ...actual,
    generateKeyPairSync: ((type: string, ...rest: unknown[]) =>
      (actual.generateKeyPairSync as (...args: unknown[]) => unknown)(
        type === "ml-dsa-44" ? "ed25519" : type,
        ...rest,
      )) as typeof actual.generateKeyPairSync,
  };
});

const fsOverrides = vi.hoisted(() => ({
  existsSync: null as null | ((p: unknown) => boolean),
  writeFileSync: null as null | ((...args: unknown[]) => void),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    existsSync: (...args: Parameters<typeof actual.existsSync>) =>
      fsOverrides.existsSync ? fsOverrides.existsSync(...args) : actual.existsSync(...args),
    writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) =>
      fsOverrides.writeFileSync
        ? fsOverrides.writeFileSync(...args)
        : actual.writeFileSync(...args),
  };
});

import { t3DesktopFrontendPlugin } from "../../vite/t3DesktopFrontendPlugin";

type Middleware = (
  req: { url?: string; method?: string; headers: Record<string, string | undefined> },
  res: MockRes,
  next: () => void,
) => void;

class MockRes extends EventEmitter {
  statusCode = 200;
  destroyed = false;
  writableEnded = false;
  headers = new Map<string, string>();
  written: string[] = [];
  endedBody: Buffer | string | undefined;

  setHeader(k: string, v: string | number | readonly string[]) {
    this.headers.set(k.toLowerCase(), Array.isArray(v) ? v.join(",") : String(v));
  }
  getHeader(k: string) {
    return this.headers.get(k.toLowerCase());
  }
  removeHeader(k: string) {
    this.headers.delete(k.toLowerCase());
  }
  writeHead(status: number, headers?: Record<string, string>) {
    this.statusCode = status;
    if (headers) {
      for (const [k, v] of Object.entries(headers)) this.setHeader(k, v);
    }
    return this;
  }
  write(chunk: string | Uint8Array) {
    this.written.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }
  end(chunk?: string | Uint8Array | (() => void)) {
    this.writableEnded = true;
    if (typeof chunk === "string" || chunk instanceof Uint8Array) {
      this.endedBody = Buffer.isBuffer(chunk) ? chunk : String(chunk);
    }
    return this;
  }
}

function createServer(root: string, keyDir: string) {
  let middleware!: Middleware;
  const plugin = t3DesktopFrontendPlugin(keyDir);
  const configure = plugin.configureServer;
  const fn = typeof configure === "function" ? configure : configure?.handler;
  (fn as (server: unknown) => void).call({} as never, {
    config: { root, logger: { info: vi.fn() } },
    middlewares: { use: (m: Middleware) => (middleware = m) },
  });
  return middleware;
}

const VALID_CHALLENGE = "0123456789abcdef0123456789abcdef";

describe("t3DesktopFrontendPlugin", () => {
  const dirs: string[] = [];
  function makeDir() {
    const d = mkdtempSync(join(tmpdir(), "vi3-dfp-test-"));
    dirs.push(d);
    return d;
  }

  afterEach(() => {
    fsOverrides.existsSync = null;
    fsOverrides.writeFileSync = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it("BUG-P06 & BUG-P07: matches SSE watch path with query string and guards keepalive writes", () => {
    vi.useFakeTimers();
    const root = makeDir();
    const keyDir = makeDir();
    const mw = createServer(root, keyDir);

    const res = new MockRes();
    const next = vi.fn();
    mw(
      {
        method: "GET",
        url: "/@t3code/desktop-frontend?t=123",
        headers: { "x-t3code-desktop-frontend": VALID_CHALLENGE },
      },
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.getHeader("content-type")).toBe("text/event-stream");
    expect(res.written).toEqual([": connected\n\n"]);

    // One healthy heartbeat tick
    vi.advanceTimersByTime(15_000);
    expect(res.written).toEqual([": connected\n\n", ": ping\n\n"]);

    // Abrupt destroy stops further writes without throwing
    res.destroyed = true;
    vi.advanceTimersByTime(15_000);
    expect(res.written).toHaveLength(2);

    // Also verify error listener cleans up interval
    const res2 = new MockRes();
    mw(
      {
        method: "GET",
        url: "/@t3code/desktop-frontend?v=2",
        headers: { "x-t3code-desktop-frontend": VALID_CHALLENGE },
      },
      res2,
      vi.fn(),
    );
    res2.emit("error", new Error("EPIPE"));
    vi.advanceTimersByTime(15_000);
    expect(res2.written).toEqual([": connected\n\n"]);
  });

  it("BUG-P08: handles EEXIST by reading existing key and rethrows unexpected FS errors like EACCES", () => {
    const root = makeDir();
    const keyDir = makeDir();
    const mw1 = createServer(root, keyDir);
    const mw2 = createServer(root, keyDir);

    // First call generates key legitimately
    const res1 = new MockRes();
    mw1(
      {
        method: "GET",
        url: "/@t3code/desktop-frontend",
        headers: { "x-t3code-desktop-frontend": VALID_CHALLENGE },
      },
      res1,
      vi.fn(),
    );
    const expectedKey = res1.getHeader("x-t3code-frontend-key");
    expect(expectedKey).toBeTruthy();

    // Simulate EEXIST race on a fresh server instance reading the already-written key
    fsOverrides.existsSync = () => false;
    fsOverrides.writeFileSync = () => {
      const err = new Error("file exists") as NodeJS.ErrnoException;
      err.code = "EEXIST";
      throw err;
    };

    const res2 = new MockRes();
    mw2(
      {
        method: "GET",
        url: "/@t3code/desktop-frontend",
        headers: { "x-t3code-desktop-frontend": VALID_CHALLENGE },
      },
      res2,
      vi.fn(),
    );
    expect(res2.getHeader("x-t3code-frontend-key")).toBe(expectedKey);

    // Now simulate EACCES — must rethrow instead of silently falling through to next()
    fsOverrides.writeFileSync = () => {
      const err = new Error("permission denied") as NodeJS.ErrnoException;
      err.code = "EACCES";
      throw err;
    };
    const mw3 = createServer(root, keyDir);
    const next3 = vi.fn();
    expect(() =>
      mw3(
        {
          method: "GET",
          url: "/@t3code/desktop-frontend",
          headers: { "x-t3code-desktop-frontend": VALID_CHALLENGE },
        },
        new MockRes(),
        next3,
      ),
    ).toThrow("permission denied");
    expect(next3).not.toHaveBeenCalled();
  });

  it("BUG-P09: strips Content-Encoding & Content-Length, restores res.write/writeHead, and sends 502 text body when >64 MB", () => {
    const root = makeDir();
    const keyDir = makeDir();
    const mw = createServer(root, keyDir);

    const res = new MockRes();
    const origWrite = res.write;
    const origWriteHead = res.writeHead;
    mw(
      {
        method: "GET",
        url: "/index.html",
        headers: { "x-t3code-desktop-frontend": VALID_CHALLENGE },
      },
      res,
      () => {
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Content-Length", "99999999");
        res.write(Buffer.alloc(64 * 1024 * 1024 + 1));
        res.end();
      },
    );

    expect(res.statusCode).toBe(502);
    expect(res.getHeader("content-encoding")).toBeUndefined();
    expect(res.getHeader("content-length")).toBeUndefined();
    expect(res.getHeader("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.write).toBe(origWrite);
    expect(res.writeHead).toBe(origWriteHead);
    expect(Buffer.isBuffer(res.endedBody) ? res.endedBody.toString("utf8") : res.endedBody).toContain(
      "64 MB",
    );
  });
});
