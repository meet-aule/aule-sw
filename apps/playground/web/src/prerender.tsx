// What the build writes into the page for the screens Preact draws (roots.tsx):
// their markup as the browser hydrates it, signed out and in the markup's
// language, Spanish (web/pages.ts puts it in its section of index.html).
// Built for Node (vite.config.ts), where the page's own scripts are stood in
// for by ssr/, which draw nothing and listen to nothing.
import { renderToString } from "preact-render-to-string";

import { writtenIn } from "./hooks.ts";
import { SOURCE } from "./i18n.js";
import { DeviceLobby } from "./screens/DeviceLobby/DeviceLobby.tsx";
import { LiveSession } from "./screens/LiveSession/LiveSession.tsx";
import { ROOTS } from "./roots.tsx";

/** The markup of each screen Preact draws, by its id: in Spanish for the page, in another language for a test. */
export function screens(language: string = SOURCE): Record<string, string> {
  return writtenIn(language, () => Object.fromEntries(Object.entries({ ...ROOTS, "session": LiveSession, "a05": DeviceLobby }).map(([id, Screen]) => [id, renderToString(<Screen />)])));
}
