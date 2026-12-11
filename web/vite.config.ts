import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// Относительные пути (base: "./"), чтобы сайт работал в любой папке
// GitHub Pages и как превью.
export default defineConfig({
  base: "./",
  plugins: [preact()],
  build: { outDir: "dist", emptyOutDir: true, target: "safari16" },
  server: { fs: { allow: [".."] } },
});
