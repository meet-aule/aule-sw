// The console's pages. The server answers each of the console's addresses
// with this same page (src/server.ts), and this draws the screen the address
// names: one of a fixed list, never anything the address could ask for.

import { type ComponentType, StrictMode } from "react";
import { createRoot } from "react-dom/client";

// The design tokens, then what every page has before its screen.
import { english } from "./language.ts";
import theme from "./Theme.module.css";
import { Families } from "./screens/Families/Families.tsx";
import { Family } from "./screens/Family/Family.tsx";
import { Live } from "./screens/Live/Live.tsx";
import { Orders } from "./screens/Orders/Orders.tsx";
import { Overview } from "./screens/Overview/Overview.tsx";
import { Passkeys } from "./screens/Passkeys/Passkeys.tsx";
import { Plans } from "./screens/Plans/Plans.tsx";
import { SignIn } from "./screens/SignIn/SignIn.tsx";
import { Tutoring } from "./screens/Tutoring/Tutoring.tsx";

const SCREENS: ReadonlyMap<string, ComponentType> = new Map([
  ["/", Overview],
  ["/signin", SignIn],
  ["/live", Live],
  ["/tutoring", Tutoring],
  ["/families", Families],
  ["/family", Family],
  ["/plans", Plans],
  ["/orders", Orders],
  ["/passkeys", Passkeys],
]);

// Doubled slashes are folded, as the server folds them.
const Screen = SCREENS.get(location.pathname.replace(/\/{2,}/g, "/"));
const root = document.getElementById("root");
if (Screen && root) {
  document.documentElement.lang = english ? "en" : "es";
  document.body.classList.add(theme.console);
  createRoot(root).render(
    <StrictMode>
      <Screen />
    </StrictMode>,
  );
}
