// Attach Preact to a screen's prerendered HTML before the router first shows it.
// The editor is filled before navigation, and session teardown writes the farewell
// before navigating. Attach those two before their controllers write to them, and the
// signed promise before the session's script replaces its face where none can be drawn.
import { hydrate } from "preact";

import { ROOTS } from "./roots.tsx";
import { onFirstShow } from "./screens.ts";

for (const [id, Screen] of Object.entries(ROOTS)) {
  const section = document.querySelector(`section[data-screen="${id}"]`);
  if (!section) continue;
  const mount = () => hydrate(<Screen />, section);
  if (id === "editor" || id === "session-end" || id === "days-sign") mount();
  else onFirstShow(id, mount);
}
