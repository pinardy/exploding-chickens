import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

/** When this build was made. The page carries it, and version.json beside it says the latest one. */
const BUILD_ID = Date.now();

/** Writes dist/version.json, which an open copy of the game checks to see whether a newer one is out. */
const versionFile = (): Plugin => ({
  name: "version-file",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: BUILD_ID }) });
  },
});

// Single-file output so the game can be hosted as one self-contained HTML page.
export default defineConfig({
  plugins: [react(), viteSingleFile(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  build: { outDir: "dist", target: "es2020" },
});
