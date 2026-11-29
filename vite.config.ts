import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The classic (React) editor is served under /classic/; the Compose app owns the site root.
// It only ever writes into dist/classic, so emptying that folder never touches the Compose output.
// In development the Worker (wrangler dev on :8787) serves /api/*, and Vite proxies to it.
export default defineConfig({
  base: "/classic/",
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist/classic", emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 900 },
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:8787", changeOrigin: true } },
  },
});
