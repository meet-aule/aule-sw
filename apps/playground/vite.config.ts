// The page's frontend: React and TypeScript in web/, built by Vite into public/,
// the folder src/server.ts serves. The server fingerprints each file itself and
// serves the ones it lists (src/assets.ts, src/server.ts), so the names are fixed
// here, one chunk for each part of the page:
//
// - main.js, the page's entry: the family's screens, then the session's code
//   once LiveKit's client has run (web/src/main.tsx);
// - family.js, the screens a family sees, and what the session's code shares with them;
// - app.js, the session's code, which the entry loads;
// - react.js, React itself, and rolldown-runtime.js, the helper the bundler gives
//   it to load React's CommonJS modules;
// - language.js and teaching-resources.js, which the docs and the activity library
//   (docs.js, resources.js) share with the page.
//
// No chunk names another that names it back: the server's fingerprints are worked
// out from the files they name, so a cycle would never settle.
//
// The files served as they are (fonts, images, the family guides) are in
// web/public/, which the build copies into public/ beside what it writes. It
// writes the pages last (web/pages.ts): each of web/ as it is written, with the
// screens React draws rendered into it by a second build for Node, the
// prerender (web/src/prerender.tsx), which the browser then hydrates.

import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { type Plugin, type UserConfig, build, defineConfig } from "vite";

import { writePages } from "./web/pages.ts";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The oldest browsers the page keeps working in (README.md, «Browsers»).
const BROWSERS = ["safari15", "chrome100", "edge100", "firefox115"];

// A module of web/src/, by its path there.
const source = (pattern: string) => new RegExp(`[\\\\/]web[\\\\/]src[\\\\/]${pattern}`);
// The entries' own modules, and what only the docs and the activity library use.
const ENTRIES = source("(main\\.tsx|docs-page\\.ts|resources-page\\.ts|docs\\.js|resources\\.js)$");

const page: UserConfig["build"] = {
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
          { name: "language", test: source("(i18n\\.js|language\\.js|react-roots\\.ts|words[\\\\/].*)$"), priority: 2 },
          { name: "teaching-resources", test: source("teaching-resources\\.js$"), priority: 2 },
          // What the entry loads before the session: every module it reaches without waiting.
          { name: "family", test: (id) => source(".*\\.(js|ts|tsx)$").test(id) && !ENTRIES.test(id), tags: ["$initial"], priority: 1 },
        ],
      },
    },
  },
};

// The screens React draws, for Node: beside public/, never in it.
const prerender: UserConfig["build"] = {
  outDir: at(".prerender"),
  emptyOutDir: true,
  target: "node24",
  minify: false,
  rolldownOptions: { input: { prerender: at("web/src/prerender.tsx") }, output: { entryFileNames: "[name].js" } },
};

// What the prerender has in place of the page's scripts that draw or listen as
// they load: there is no page in Node, so none is shown and nothing is heard.
const STAND_INS: Record<string, string> = {
  [at("web/src/screens.js")]: at("web/src/ssr/screens.ts"),
  [at("web/src/language.js")]: at("web/src/ssr/language.ts"),
  [at("web/src/signin-page.ts")]: at("web/src/ssr/signin-page.ts"),
};

const standIns: Plugin = {
  name: "aule-prerender-stand-ins",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!options.ssr) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return found && STAND_INS[found.id] ? STAND_INS[found.id] : null;
  },
};

// Once the page's scripts are in public/: the prerender, then the pages with its markup.
let logLevel: UserConfig["logLevel"];
const pages: Plugin = {
  name: "aule-pages",
  apply: (_, { command, isSsrBuild }) => command === "build" && !isSsrBuild,
  configResolved(config) {
    logLevel = config.logLevel;
  },
  async closeBundle() {
    await build({ configFile: at("vite.config.ts"), logLevel, build: { ssr: true } });
    const drawn = (await import(new URL(".prerender/prerender.js", import.meta.url).href)) as { screens(): Record<string, string> };
    await writePages(new URL("web/", import.meta.url), new URL("public/", import.meta.url), ["index.html", "docs.html", "resources.html"], drawn.screens());
  },
};

export default defineConfig(({ isSsrBuild }) => ({
  root: at("web"),
  base: "./",
  plugins: [react(), standIns, pages],
  build: isSsrBuild ? prerender : page,
}));
