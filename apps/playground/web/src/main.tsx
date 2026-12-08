// The page's own script, built by Vite into public/main.js (vite.config.ts).
// Its style sheet is built into public/style.css, the parts in the order the
// cascade reads them: the page's fonts, the design tokens, the base rules and
// then the rest of the page, which the screens take into their own as they move.
import "./fonts.css";
import "./tokens.css";
import "./base.css";
import "./page.css";

// The language comes first: it is settled, and the markup written in it, before
// any other script draws a word. Then signing in, the onboarding and the home.
import "./language.js";
import "./signin.js";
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
