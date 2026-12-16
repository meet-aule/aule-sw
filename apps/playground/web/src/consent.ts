// Per-tab answers for adding one child. Only submitting the checked permission
// authorizes the name screen to create the profile.
import { store } from "./store.ts";

type Consent = {
  permission: "unchecked" | "checked" | "accepted";
  keep: boolean;
  /** The locale of the language the guardian read the consent in, kept as they accept it: their answers are recorded in it. */
  locale: string | null;
};

export const consent = store<Consent>({ permission: "unchecked", keep: false, locale: null });
