// The language comes first: it is settled, and the markup written in it, before
// any other script draws a word. Register the Preact screens before onboarding
// or the family home can navigate to them.
import "./language.ts";
import "./hydrate.tsx";
import "./onboarding.ts";
import "./home.ts";
import "./family-navigation.ts";
import "./billing.ts";

// The face's engine is the wobnimo package's own bundle, which the server serves
// beside this one (src/server.ts); it is not built in.
const ENGINE = "./wobnimo.js";

// The session's script reads LiveKit's client as it starts, and index.html runs
// that client after this script: the session's comes at DOMContentLoaded, once
// every deferred script has run (this one runs before, while the page is still
// "interactive"). Then the face's engine, after the session has asked whether
// this browser can draw a face (canDrawFaces in pixels.js).
function startSession() {
  void import("./app.ts").then(() => import(/* @vite-ignore */ ENGINE));
}

if (document.readyState === "complete") startSession();
else document.addEventListener("DOMContentLoaded", startSession, { once: true });
