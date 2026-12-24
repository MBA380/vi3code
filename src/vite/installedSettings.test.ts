import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installedSettings } from "../../vite/installedSettings";

function buildAsar(header: unknown, payload: Buffer): Buffer {
  const headerJson = Buffer.from(JSON.stringify(header), "utf8");
  const padding = (4 - (headerJson.length % 4)) % 4;
  const headerPickleSize = 4 + headerJson.length + padding;
  const totalHeaderSize = 4 + headerPickleSize;
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(totalHeaderSize, 4);
  prefix.writeUInt32LE(headerPickleSize, 8);
  prefix.writeUInt32LE(headerJson.length, 12);
  return Buffer.concat([prefix, headerJson, Buffer.alloc(padding), payload]);
}

describe("installedSettings", () => {
  const dirs: string[] = [];
  const origEnv = process.env.T3CODE_ASAR;

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), "vi3-asar-test-"));
    dirs.push(dir);
    return dir;
  }

  afterEach(() => {
    if (origEnv === undefined) delete process.env.T3CODE_ASAR;
    else process.env.T3CODE_ASAR = origEnv;
    while (dirs.length) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  function runWriteBundle(asarPath: string, outDir: string) {
    process.env.T3CODE_ASAR = asarPath;
    const plugin = installedSettings();
    const wb = plugin.writeBundle;
    const fn = typeof wb === "function" ? wb : wb?.handler;
    expect(fn).toBeTypeOf("function");
    (fn as (options: { dir: string }) => void).call({} as never, { dir: outDir });
  }

  it("BUG-P01: throws explicit error when apps/server/dist is missing from ASAR header", () => {
    const dir = makeTempDir();
    const asar = join(dir, "app.asar");
    writeFileSync(asar, buildAsar({ files: {} }, Buffer.alloc(0)));
    expect(() => runWriteBundle(asar, join(dir, "out"))).toThrow(
      /^No installed T3 settings client in /,
    );
  });

  it("BUG-P02 & BUG-P03 & IMP-P01: injects bridge into <head attrs>, overwrites stale assets, and copies 0-byte files", () => {
    const dir = makeTempDir();
    const outDir = join(dir, "out");
    const html = Buffer.from('<!doctype html><html><HEAD lang="en"><title>T3</title></HEAD><body></body></html>');
    const asset = Buffer.from("new-asset-v2");
    const payload = Buffer.concat([html, asset]);

    const asar = join(dir, "app.asar");
    writeFileSync(
      asar,
      buildAsar(
        {
          files: {
            apps: {
              files: {
                server: {
                  files: {
                    dist: {
                      files: {
                        client: {
                          files: {
                            "index.html": { offset: "0", size: html.length },
                            "app.js": { offset: String(html.length), size: asset.length },
                            "empty.txt": { offset: String(payload.length), size: 0 },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        payload,
      ),
    );

    // Pre-create stale asset in outDir
    const stalePath = join(outDir, "app.js");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(stalePath, "stale-v1");

    runWriteBundle(asar, outDir);

    const outHtml = readFileSync(join(outDir, "t3-settings.html"), "utf8");
    expect(outHtml).toContain('<HEAD lang="en"><script>');
    expect(outHtml).toContain("window.desktopBridge");
    expect(outHtml).toContain("</script><title>T3</title>");
    // Ensure replacement patterns like $& inside settingsBridge.js were not expanded into "<HEAD ...>"
    expect(outHtml.match(/<HEAD lang="en">/g)).toHaveLength(1);

    expect(readFileSync(stalePath, "utf8")).toBe("new-asset-v2");
    expect(readFileSync(join(outDir, "empty.txt"), "utf8")).toBe("");
  });

  it("IMP-P01: rejects corrupted header bounds and invalid JSON with archive context", () => {
    const dir = makeTempDir();
    const badBounds = join(dir, "bounds.asar");
    const prefix = Buffer.alloc(16);
    prefix.writeUInt32LE(4, 0);
    prefix.writeUInt32LE(1000, 4);
    prefix.writeUInt32LE(996, 8);
    prefix.writeUInt32LE(992, 12);
    writeFileSync(badBounds, prefix);
    expect(() => runWriteBundle(badBounds, join(dir, "out1"))).toThrow(
      /Invalid T3 desktop archive header/,
    );

    const badJson = join(dir, "json.asar");
    const badJsonBytes = Buffer.from("{not-json");
    const p2 = Buffer.alloc(16);
    p2.writeUInt32LE(4, 0);
    p2.writeUInt32LE(8 + badJsonBytes.length, 4);
    p2.writeUInt32LE(4 + badJsonBytes.length, 8);
    p2.writeUInt32LE(badJsonBytes.length, 12);
    writeFileSync(badJson, Buffer.concat([p2, badJsonBytes]));
    expect(() => runWriteBundle(badJson, join(dir, "out2"))).toThrow(
      /Invalid T3 desktop archive header JSON/,
    );
  });

  it("IMP-P01: throws explicit error for unpacked client assets", () => {
    const dir = makeTempDir();
    const html = Buffer.from("<html><head></head></html>");
    const asar = join(dir, "unpacked.asar");
    writeFileSync(
      asar,
      buildAsar(
        {
          files: {
            apps: {
              files: {
                server: {
                  files: {
                    dist: {
                      files: {
                        client: {
                          files: {
                            "index.html": { offset: "0", size: html.length },
                            "native.bin": { unpacked: true, size: 10 },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        html,
      ),
    );
    expect(() => runWriteBundle(asar, join(dir, "out"))).toThrow(
      /Unpacked T3 settings asset is not supported/,
    );
  });
});
