// What the build writes into the page for the screens React draws (roots.tsx):
// their markup as the browser hydrates it, signed out and in the markup's
// language, Spanish (web/prerender.ts puts it in its section of index.html).
// Built for Node (vite.config.ts), where the page's own scripts are stood in
// for by ssr/, which draw nothing and listen to nothing.
import { renderToString } from "react-dom/server";

import { writtenIn } from "./hooks.ts";
import { SOURCE } from "./i18n.js";
import { ROOTS } from "./roots.tsx";

/** The markup of each screen React draws, by its id: in Spanish for the page, in another language for a test. */
export function screens(language: string = SOURCE): Record<string, string> {
  return writtenIn(language, () => Object.fromEntries(Object.entries(ROOTS).map(([id, Screen]) => [id, renderToString(<Screen />)])));
}
