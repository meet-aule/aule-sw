// Per-tab answers for adding one child. Only submitting the checked permission
// authorizes the name screen to create the profile.
import { store } from "./store.ts";

type Consent = {
  permission: "unchecked" | "checked" | "accepted";
  keep: boolean;
  expanded: boolean;
};

export const consent = store<Consent>({ permission: "unchecked", keep: false, expanded: true });
