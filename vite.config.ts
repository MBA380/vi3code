import { installedSettings } from "./vite/installedSettings";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { t3DesktopFrontendPlugin } from "./vite/t3DesktopFrontendPlugin";

export default defineConfig({
  // Keep asset URLs origin-relative (`/assets/...`) so T3 Code Desktop serves
  // `dist/` cleanly at `t3code://app` per docs/user/custom-frontends.md.
  base: "/",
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
