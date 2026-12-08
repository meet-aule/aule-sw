// The page's own script, built by Vite into public/main.js (vite.config.ts).
// Its style sheet is built into public/style.css from these parts, imported
// here once and in the order the cascade reads them: the design tokens, the
// page's fonts and base rules, the paper screens' frame and controls, each
// screen's own beside it, and the rest of the page, which the screens take
// into their own as they move. They keep their class names, which the tests,
// FIGMA.md and the session's scripts select by: plain stylesheets, not CSS
// Modules, until those scripts are Preact too.
import "./tokens.css";
import "./base.css";
import "./components/Paper/Paper.css";
import "./screens/Entry/Entry.css";
import "./page.css";

// The language comes first: it is settled, and the markup written in it, before
// any other script draws a word. Then the screens Preact draws, signing in among
// them (hydrate.tsx), then the onboarding and the home.
import "./language.js";
import "./hydrate.tsx";
import "./onboarding.js";
import "./home.js";

// The face's engine is the wobnimo package's own bundle, which the server serves
// beside this one (src/server.ts); it is not built in.
const ENGINE = "./wobnimo.js";

// The session's script reads LiveKit's client as it starts, and index.html runs
// that client after this script: the session's comes at DOMContentLoaded, once
// every deferred script has run (this one runs before, while the page is still
// "interactive"). Then the face's engine, after the session has asked whether
// this browser can draw a face (canDrawFaces in pixels.js).
function startSession() {
  void import("./app.js").then(() => import(/* @vite-ignore */ ENGINE));
}

if (document.readyState === "complete") startSession();
else document.addEventListener("DOMContentLoaded", startSession, { once: true });
