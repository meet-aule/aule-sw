// The page's frontend: Preact and TypeScript in web/, built by Vite into public/,
// the folder src/server.ts serves. The server fingerprints each file itself and
// serves the ones it lists (src/assets.ts, src/server.ts), so the names are fixed
// here, one chunk for each part of the page:
//
// - main.js, the page's entry: the family's screens, then the session's code
//   once LiveKit's client has run (web/src/main.tsx);
// - family.js, the screens a family sees, and what the session's code shares with them;
// - app.js, the session's code, which the entry loads;
// - language.js and teaching-resources.js, which the docs and the activity library
//   (docs.js, resources.js) share with the page;
// - foto.js, the page a phone opens from a session's QR (web/src/phone-photo-page.ts),
//   which loads the language and capture.js, the photo's contract
//   (web/src/contracts/capture.ts), and none of the family's screens.
//
// No chunk names another that names it back: the server's fingerprints are worked
// out from the files they name, so a cycle would never settle.
//
// Vite copies fonts and images from web/public/. The server build then renders
// the page components to documents, ready to serve before any browser script runs.

import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { type Plugin, type UserConfig, build, defineConfig } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The oldest browsers the page keeps working in (README.md, «Browsers»).
const BROWSERS = ["safari15", "chrome100", "edge100", "firefox115"];

// A module of web/src/, by its path there.
const source = (pattern: string) => new RegExp(`[\\\\/]web[\\\\/]src[\\\\/]${pattern}`);
// The entries' own modules, and what only the docs, the activity library and the phone's page use.
const ENTRIES = source("(main\\.tsx|docs-page\\.ts|resources-page\\.ts|docs\\.ts|resources\\.ts|phone-photo-page\\.ts|phone-photo\\.ts)$");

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
      foto: at("web/src/phone-photo-page.ts"),
    },
    // Written by the server for each installation (src/server.ts); the face's
    // engine, which it serves from the wobnimo package; and the typefaces and
    // the pictures the stylesheet names as they are, which public/ serves.
    external: [/(^|[\\/])teaching-content\.js$/, /(^|[\\/])wobnimo\.js$/, /^fonts\//, /^[\w-]+\.(svg|png)$/],
    output: {
      entryFileNames: "[name].js",
      chunkFileNames: "[name].js",
      // The entry's styles are the page's style sheet, which the docs and the guides link too.
      assetFileNames: (asset) => asset.names.includes("family.css") ? "style.css" : "[name][extname]",
      // A licence line marked as one (//!) goes with the code that carries it.
      comments: { legal: true, annotation: false, jsdoc: false },
      codeSplitting: {
        groups: [
          { name: "language", test: source("(i18n\\.ts|language\\.ts|preact-roots\\.ts|words[\\\\/].*)$"), priority: 2 },
          { name: "teaching-resources", test: source("teaching-resources\\.ts$"), priority: 2 },
          // The phone's page and the session's screen both say the photo's shapes.
          { name: "capture", test: source("contracts[\\\\/]capture\\.ts$"), priority: 2 },
          // What the entry loads before the session: every module it reaches without waiting.
          { name: "family", test: (id) => source(".*\\.(js|ts|tsx)$").test(id) && !ENTRIES.test(id), tags: ["$initial"], priority: 1 },
        ],
      },
    },
  },
};

// The same LiveKit client as the full UMD served by the server, with unused exports
// removed. Keep it standalone so the page can fetch it alongside the family code.
const sessionClient: UserConfig = {
  publicDir: false,
  build: {
    outDir: at("public"), emptyOutDir: false, target: BROWSERS,
    lib: { entry: at("web/src/session-client.ts"), name: "LivekitClient", formats: ["iife"], fileName: () => "session-client.js" },
    license: { fileName: "session-client-licenses.txt" },
    rolldownOptions: { output: { banner: "/*! LiveKit JS client and dependencies. See session-client-licenses.txt. */" } },
  },
};

// The screens Preact draws, for Node: beside public/, never in it.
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
  [at("web/src/screens/ChildName/save.ts")]: at("web/src/ssr/child-name.ts"),
  [at("web/src/students.ts")]: at("web/src/ssr/students.ts"),
  [at("web/src/home.ts")]: at("web/src/ssr/home.ts"),
  [at("web/src/screens.ts")]: at("web/src/ssr/screens.ts"),
  [at("web/src/language.ts")]: at("web/src/ssr/language.ts"),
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
    await build({ ...sessionClient, configFile: false, logLevel });
    await build({ configFile: at("vite.config.ts"), logLevel, build: { ssr: true } });
    const { documents } = await import(new URL(".prerender/prerender.js", import.meta.url).href) as { documents(): Record<string, string> };
    for (const [file, html] of Object.entries(documents())) {
      await writeFile(new URL(`public/${file}`, import.meta.url), html);
    }
  },
};

export default defineConfig(({ isSsrBuild }) => ({
  root: at("web"),
  base: "./",
  // Existing class and ID hooks are shared with the controller scripts and accessibility tests.
  // Components opt their own classes into local scope with :local(.name).
  css: { modules: { scopeBehaviour: "global", generateScopedName: "[local]_[hash:base64:5]" } },
  plugins: [standIns, pages],
  build: isSsrBuild ? prerender : page,
}));
