import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare()],
  // One id per build, shared by the Worker and the pages (see shared/build.ts).
  define: { __BUILD_ID__: JSON.stringify(String(Date.now())) },
});
