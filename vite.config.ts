import { readFileSync } from "node:fs";
import { installedSettings } from "./vite/installedSettings";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { t3DesktopFrontendPlugin } from "./vite/t3DesktopFrontendPlugin";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version?: string;
};
const appVersion = (process.env.VI3CODE_VERSION ?? pkg.version ?? "0.1.0").replace(/^v/i, "");

export default defineConfig({
  // Keep asset URLs origin-relative (`/assets/...`) so T3 Code Desktop serves
  // `dist/` cleanly at `t3code://app` per docs/user/custom-frontends.md.
  base: "/",
  define: {
    "import.meta.env.VI3_VERSION": JSON.stringify(appVersion),
    "import.meta.env.VI3_REPO": JSON.stringify("MBA380/vi3code"),
  },
  plugins: [installedSettings(), react(), tailwindcss(), t3DesktopFrontendPlugin()],
  build: {
    outDir: "dist",
    sourcemap: false,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: false,
  },
});
