import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { join, dirname } from "node:path";
import type { Plugin } from "vite";

interface Entry {
  files?: Record<string, Entry>;
  offset?: string;
  size?: number;
  unpacked?: boolean;
}

// Use the matching desktop installation, never download or publish a T3 build.
// Only static client files are copied to the local, gitignored output.
export function installedSettings(): Plugin {
  const skip =
    process.env.VI3_PUBLISH === "1" ||
    process.env.VI3_NO_INSTALLED_SETTINGS === "1" ||
    process.env.T3CODE_ASAR === "none";
  const archive = skip
    ? undefined
    : [
    process.env.T3CODE_ASAR,
    "/opt/t3code-nightly-bin/resources/app.asar",
    "/opt/t3code-bin/resources/app.asar",
    "/opt/T3 Code/resources/app.asar",
    "/Applications/T3 Code.app/Contents/Resources/app.asar",
    "/Applications/T3 Code Nightly.app/Contents/Resources/app.asar",
    ...(process.env.LOCALAPPDATA ? ["T3 Code", "T3 Code Nightly"] : []).map(
      (name) =>
        join(
          process.env.LOCALAPPDATA ?? "",
          "Programs",
          name,
          "resources/app.asar",
        ),
    ),
  ].find((path): path is string => !!path && existsSync(path));
  return {
    name: "vi3-installed-settings",
    apply: "build",
    config: () => ({
      define: { "import.meta.env.VI3_SETTINGS": JSON.stringify(!!archive) },
    }),
    writeBundle(options) {
      if (!archive || !options.dir) return;
      const out = options.dir;
      const fd = openSync(archive, "r");
      const fileSize = fstatSync(fd).size;
      function read(offset: number, length: number) {
        if (
          !Number.isSafeInteger(offset) ||
          !Number.isSafeInteger(length) ||
          offset < 0 ||
          length < 0 ||
          offset + length > fileSize
        ) {
          throw Error("Incomplete T3 desktop archive");
        }
        const data = Buffer.alloc(length);
        if (length > 0 && readSync(fd, data, 0, length, offset) !== length)
          throw Error("Incomplete T3 desktop archive");
        return data;
      }
      try {
        const prefix = read(0, 16);
        const headerSize = prefix.readUInt32LE(4);
        const jsonLength = prefix.readUInt32LE(12);
        const start = 8 + headerSize;
        if (
          headerSize < 8 ||
          jsonLength === 0 ||
          16 + jsonLength > start ||
          start > fileSize
        ) {
          throw Error("Invalid T3 desktop archive header in " + archive);
        }
        let header: Entry;
        try {
          header = JSON.parse(read(16, jsonLength).toString()) as Entry;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          throw Error(
            `Invalid T3 desktop archive header JSON in ${archive}: ${message}`,
          );
        }
        const client =
          header.files?.apps?.files?.server?.files?.dist?.files?.client;
        if (!client?.files?.["index.html"])
          throw Error("No installed T3 settings client in " + archive);
        function copy(entry: Entry, path: string) {
          if (entry.files) {
            for (const [name, child] of Object.entries(entry.files)) {
              if (
                /^[\w.@+-]+$/.test(name) &&
                !name.startsWith(".") &&
                !name.endsWith(".map")
              )
                copy(child, join(path, name));
            }
          } else if (entry.unpacked) {
            throw Error(
              `Unpacked T3 settings asset is not supported in ${archive}: ${path}`,
            );
          } else if (
            entry.offset !== undefined &&
            entry.size !== undefined &&
            entry.size >= 0
          ) {
            const data = read(start + Number(entry.offset), entry.size);
            if (path === join(out, "index.html")) {
              // The iframe shares the desktop origin, settings storage and authenticated bridge.
              const setup =
                "<script>" +
                readFileSync(
                  new URL("./settingsBridge.js", import.meta.url),
                  "utf8",
                ) +
                "</script>";
              let injected = false;
              const html = data.toString().replace(/<head\b[^>]*>/i, (match) => {
                injected = true;
                return match + setup;
              });
              if (!injected) {
                throw Error(
                  "Missing <head> tag in installed T3 settings client " + archive,
                );
              }
              mkdirSync(out, { recursive: true });
              writeFileSync(join(out, "t3-settings.html"), html);
            } else {
              mkdirSync(dirname(path), { recursive: true });
              writeFileSync(path, data);
            }
          }
        }
        copy(client, out);
      } finally {
        closeSync(fd);
      }
    },
  };
}
