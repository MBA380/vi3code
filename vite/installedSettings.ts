import {
  closeSync,
  existsSync,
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
}

// Use the matching desktop installation, never download or publish a T3 build.
// Only static client files are copied to the local, gitignored output.
export function installedSettings(): Plugin {
  const archive = [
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
      function read(offset: number, length: number) {
        const data = Buffer.alloc(length);
        if (readSync(fd, data, 0, length, offset) !== length)
          throw Error("Incomplete T3 desktop archive");
        return data;
      }
      try {
        const prefix = read(0, 16);
        const start = 8 + prefix.readUInt32LE(4);
        const header: Entry = JSON.parse(
          read(16, prefix.readUInt32LE(12)).toString(),
        );
        const client =
          header.files?.apps.files?.server.files?.dist.files?.client;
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
          } else if (entry.offset !== undefined && entry.size) {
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
              writeFileSync(
                join(out, "t3-settings.html"),
                data.toString().replace("<head>", "<head>" + setup),
              );
            } else {
              mkdirSync(dirname(path), { recursive: true });
              if (!existsSync(path)) writeFileSync(path, data);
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
