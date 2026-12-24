import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import type * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { Plugin } from "vite";

/**
 * Self-contained Vite dev plugin compatible with T3 Code Desktop's
 * `View -> Use Custom Frontend...` live dev server verification protocol
 * (ML-DSA-44 challenge-response signing + SSE heartbeat).
 *
 * No dependency on `@t3tools/*` monorepo packages — works standalone!
 */
const DEV_PROXIED_PATH_PREFIXES = ["/api", "/oauth", "/.well-known", "/ws", "/mcp"] as const;
const DESKTOP_FRONTEND_HEADER = "x-t3code-desktop-frontend";
const DESKTOP_FRONTEND_KEY = "x-t3code-frontend-key";
const DESKTOP_FRONTEND_PROOF = "x-t3code-frontend-proof";
const DESKTOP_FRONTEND_WATCH_PATH = "/@t3code/desktop-frontend";
const DESKTOP_FRONTEND_HEARTBEAT_MS = 15_000;
const DESKTOP_FRONTEND_MAX_BYTES = 64 * 1024 * 1024;
const DESKTOP_FRONTEND_KEY_TYPE = "ml-dsa-44";

function isDevProxiedPath(pathname: string): boolean {
  return DEV_PROXIED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function frontendFingerprint(publicKeyDigest: string): string {
  return publicKeyDigest.slice(0, 24).replace(/.{4}(?=.)/g, "$& ");
}

function frontendProof(
  challenge: string,
  instance: string,
  url?: string,
  status?: number,
  type?: string,
  digest?: string,
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify(["t3code-frontend-v1", challenge, instance, url, status, type, digest]),
  );
}

function isUnsupportedAlgorithmError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown };
  const msg = typeof e.message === "string" ? e.message : "";
  return (
    e.code === "ERR_CRYPTO_INVALID_KEYTYPE" ||
    e.code === "ERR_INVALID_ARG_VALUE" ||
    e.code === "ERR_CRYPTO_UNKNOWN_CIPHER" ||
    e.code === "ERR_OSSL_EVP_UNSUPPORTED" ||
    /ml-dsa-44|unsupported|invalid key\s*type|unknown.*algorithm|argument 'type'.*invalid/i.test(msg)
  );
}

function worktreeKey(root: string, directory: string) {
  const { dev, ino, birthtimeMs } = NodeFS.statSync(root);
  const id = NodeCrypto.createHash("sha256")
    .update(JSON.stringify([root, dev, ino, birthtimeMs]))
    .digest("hex");
  const file = NodePath.join(directory, `${id}.pem`);
  NodeFS.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!NodeFS.existsSync(file)) {
    const { privateKey } = NodeCrypto.generateKeyPairSync(
      DESKTOP_FRONTEND_KEY_TYPE as never,
    );
    try {
      NodeFS.writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") {
        throw err;
      }
    }
  }
  const key = NodeCrypto.createPrivateKey(NodeFS.readFileSync(file));
  const publicKey = NodeCrypto.createPublicKey(key)
    .export({ format: "der", type: "spki" })
    .toString("base64url");
  const fingerprint = frontendFingerprint(
    NodeCrypto.createHash("sha256").update(publicKey).digest("hex"),
  );
  return { key, publicKey, fingerprint };
}

export function t3DesktopFrontendPlugin(
  keyDirectory = NodePath.join(NodeOS.homedir(), ".t3", "frontend-keys"),
): Plugin {
  return {
    name: "vi3code:t3-desktop-frontend",
    apply: "serve",
    configureServer(server) {
      let identity: ReturnType<typeof worktreeKey> | undefined;
      const instance = NodeCrypto.randomUUID();
      server.middlewares.use((req, res, next) => {
        const challenge = req.headers[DESKTOP_FRONTEND_HEADER];
        if (typeof challenge !== "string" || !/^[a-f0-9]{32}$/.test(challenge)) {
          return next();
        }
        const url = req.url ?? "/";
        const pathname = url.split("?")[0]!;
        if (req.method !== "GET" || isDevProxiedPath(pathname)) {
          res.writeHead(404).end();
          return;
        }
        try {
          identity ??= worktreeKey(server.config.root, keyDirectory);
        } catch (err) {
          // Node < 24 may lack ml-dsa-44; fall back gracefully for plain browser dev.
          if (isUnsupportedAlgorithmError(err)) {
            return next();
          }
          throw err;
        }
        const { key, publicKey, fingerprint } = identity;
        res.setHeader("Cache-Control", "no-store");
        res.setHeader(DESKTOP_FRONTEND_HEADER, instance);
        if (pathname === DESKTOP_FRONTEND_WATCH_PATH) {
          server.config.logger.info(`[vi3code] T3 Code Desktop fingerprint: ${fingerprint}`);
          res.setHeader(DESKTOP_FRONTEND_KEY, publicKey);
          res.setHeader(
            DESKTOP_FRONTEND_PROOF,
            NodeCrypto.sign(null, frontendProof(challenge, instance), key).toString("base64url"),
          );
          res.setHeader("Content-Type", "text/event-stream");
          res.setHeader("Cache-Control", "no-store, no-transform");
          res.write(": connected\n\n");
          let cleaned = false;
          let heartbeat: ReturnType<typeof setInterval> | undefined;
          const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            if (heartbeat !== undefined) {
              clearInterval(heartbeat);
              heartbeat = undefined;
            }
          };
          res.on("close", cleanup);
          res.on("error", cleanup);
          heartbeat = setInterval(() => {
            if (res.destroyed || res.writableEnded) {
              cleanup();
              return;
            }
            try {
              res.write(": ping\n\n");
            } catch {
              cleanup();
            }
          }, DESKTOP_FRONTEND_HEARTBEAT_MS);
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;
        const end = res.end.bind(res);
        const writeHead = res.writeHead;
        const write = res.write;
        res.writeHead = (
          status: number,
          reason?: string | NodeHttp.OutgoingHttpHeaders | NodeHttp.OutgoingHttpHeader[],
          supplied?: NodeHttp.OutgoingHttpHeaders | NodeHttp.OutgoingHttpHeader[],
        ) => {
          res.statusCode = status;
          const headers = typeof reason === "string" ? supplied : reason;
          if (Array.isArray(headers)) {
            for (let i = 0; i < headers.length; i += 2) {
              res.setHeader(String(headers[i]), headers[i + 1]!);
            }
          } else if (headers) {
            for (const [name, value] of Object.entries(headers)) {
              if (value !== undefined) res.setHeader(name, value);
            }
          }
          return res;
        };
        res.write = (
          chunk: string | Uint8Array,
          encoding?: BufferEncoding | ((error?: Error | null) => void),
          callback?: (error?: Error | null) => void,
        ) => {
          const buffer =
            typeof chunk === "string"
              ? Buffer.from(chunk, typeof encoding === "string" ? encoding : undefined)
              : Buffer.from(chunk);
          size += buffer.length;
          if (size <= DESKTOP_FRONTEND_MAX_BYTES) chunks.push(buffer);
          if (typeof encoding === "function") encoding();
          else callback?.();
          return true;
        };
        res.end = (
          chunk?: string | Uint8Array | (() => void),
          encoding?: BufferEncoding | (() => void),
          callback?: () => void,
        ) => {
          if (chunk != null && typeof chunk !== "function") {
            res.write(chunk, typeof encoding === "string" ? encoding : "utf8");
          }
          res.writeHead = writeHead;
          res.write = write;
          if (size > DESKTOP_FRONTEND_MAX_BYTES) {
            chunks.length = 0;
            chunks.push(Buffer.from("Proxied response exceeded 64 MB limit", "utf8"));
            res.statusCode = 502;
            res.removeHeader("Content-Length");
            res.removeHeader("Content-Encoding");
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
          }
          const body = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
          const type = String(res.getHeader("Content-Type") ?? "");
          const digest = NodeCrypto.createHash("sha256").update(body).digest("hex");
          const proof = frontendProof(challenge, instance, url, res.statusCode, type, digest);
          res.setHeader(
            DESKTOP_FRONTEND_PROOF,
            NodeCrypto.sign(null, proof, key).toString("base64url"),
          );
          return end(
            body,
            typeof chunk === "function"
              ? chunk
              : typeof encoding === "function"
                ? encoding
                : callback,
          );
        };
        next();
      });
    },
  };
}
