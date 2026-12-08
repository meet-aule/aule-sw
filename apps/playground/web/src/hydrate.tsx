// The screens React draws (roots.tsx), each a root of its own in the section
// index.html has for it, over the markup the build wrote there (prerender.tsx).
// They hydrate here, at once, before the page's other scripts run (main.tsx):
// in the markup's language, then in the page's, and before any screen shows.
import { flushSync } from "react-dom";
import { hydrateRoot } from "react-dom/client";

import { ROOTS } from "./roots.tsx";

for (const [id, Screen] of Object.entries(ROOTS)) {
  const section = document.querySelector(`section[data-screen="${id}"]`);
  if (section) flushSync(() => void hydrateRoot(section, <Screen />));
}
