// The console's pages: React, built by Vite from web/ into public/, which the
// server serves as it is (src/server.ts). One page for every address, one
// script and one stylesheet, under fixed names: the server fingerprints every
// file itself (src/assets.ts), so no name carries a hash of its own.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  // References relative to the page ("./main.js"), as the server's fingerprinting finds and rewrites them.
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../public",
    emptyOutDir: true,
    // Nothing becomes a data: address: the pages' policy loads only the console's own files.
    assetsInlineLimit: 0,
    // One script, so there is nothing to preload.
    modulePreload: false,
    rolldownOptions: {
      // The two typefaces are the server's own files (src/server.ts), which the stylesheet names as they are.
      external: [/^fonts\//],
      output: {
        codeSplitting: false,
        entryFileNames: "main.js",
        assetFileNames: ({ names }) => (names.some((name) => name.endsWith(".css")) ? "style.css" : "[name][extname]"),
      },
    },
  },
});
