// The page's frontend: React and TypeScript in web/, built by Vite into public/,
// the folder src/server.ts serves. The server fingerprints each file itself and
// serves the ones it lists (src/assets.ts, src/server.ts), so the names are fixed
// here, one chunk for each part of the page:
//
// - main.js, the page's entry: the family's screens, then the session's code
//   once LiveKit's client has run (web/src/main.tsx);
// - family.js, the screens a family sees, and what the session's code shares with them;
// - app.js, the session's code, which the entry loads;
// - language.js and teaching-resources.js, which the docs and the activity library
//   (docs.js, resources.js) share with the page.
//
// No chunk names another that names it back: the server's fingerprints are worked
// out from the files they name, so a cycle would never settle.
//
// The files served as they are (fonts, images, the family guides) are in
// web/public/, which the build copies into public/ beside what it writes; it
// writes the pages last, from web/ (`pages` below).

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The oldest browsers the page keeps working in (README.md, «Browsers»).
const BROWSERS = ["safari15", "chrome100", "edge100", "firefox115"];

// A module of web/src/, by its path there.
const source = (pattern: string) => new RegExp(`[\\\\/]web[\\\\/]src[\\\\/]${pattern}`);
// The entries' own modules, and what only the docs and the activity library use.
const ENTRIES = source("(main\\.tsx|docs-page\\.ts|resources-page\\.ts|docs\\.js|resources\\.js)$");

// The pages, each of web/ as it is written, once the scripts they load are in public/.
const pages: Plugin = {
  name: "aule-pages",
  apply: "build",
  async closeBundle() {
    for (const page of ["index.html", "docs.html", "resources.html"]) {
      await writeFile(at(`public/${page}`), await readFile(at(`web/${page}`), "utf8"));
    }
  },
};

export default defineConfig({
  root: at("web"),
  base: "./",
  plugins: [react(), pages],
  build: {
    outDir: at("public"),
    emptyOutDir: true,
    // Nothing becomes a data: address: the page's policy loads only its own files.
    assetsInlineLimit: 0,
    target: BROWSERS,
    // The style sheet as written, comments and all: its Figma citations are its map (FIGMA.md).
    cssMinify: false,
    // The entry loads the session's code itself (main.tsx), and index.html preloads it.
    modulePreload: false,
    rolldownOptions: {
      input: {
        main: at("web/src/main.tsx"),
        docs: at("web/src/docs-page.ts"),
        resources: at("web/src/resources-page.ts"),
      },
      // Written by the server for each installation (src/server.ts); the face's
      // engine, which it serves from the wobnimo package; and the typefaces and
      // the pictures the stylesheet names as they are, which public/ serves.
      external: [/(^|[\\/])teaching-content\.js$/, /(^|[\\/])wobnimo\.js$/, /^fonts\//, /^[\w-]+\.(svg|png)$/],
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "[name].js",
        // The entry's styles are the page's style sheet, which the docs and the guides link too.
        assetFileNames: (asset) => (asset.names.includes("main.css") ? "style.css" : "[name][extname]"),
        // A licence line marked as one (//!) goes with the code that carries it.
        comments: { legal: true, annotation: false, jsdoc: false },
        codeSplitting: {
          groups: [
            { name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 3 },
            { name: "language", test: source("(i18n\\.js|language\\.js|words[\\\\/].*)$"), priority: 2 },
            { name: "teaching-resources", test: source("teaching-resources\\.js$"), priority: 2 },
            // What the entry loads before the session: every module it reaches without waiting.
            { name: "family", test: (id) => source(".*\\.(js|ts|tsx)$").test(id) && !ENTRIES.test(id), tags: ["$initial"], priority: 1 },
          ],
        },
      },
    },
  },
});
