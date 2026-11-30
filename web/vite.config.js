import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Relative base so the built site works from any path (e.g. GitHub Pages'
// /<repo>/ subdirectory). WebUSB needs a secure context: https, or
// http://localhost during development.
export default defineConfig({
  base: "./",
  plugins: [svelte()],
  server: { port: 5174 },
  build: {
    outDir: "dist",
    target: "esnext",
    emptyOutDir: true,
  },
});
