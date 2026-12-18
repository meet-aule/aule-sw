// Each screen is a separate page. Keep the choice in console links, never in
// API requests, storage or a family's own language preference.
import { labelsFor } from "./labels.ts";
import en from "./words/en.ts";
import es from "./words/es.ts";

export const english = typeof location !== "undefined" && new URLSearchParams(location.search).get("lang") === "en";
export const ui = english ? en : es;
export const alternative = english ? es.languageName : en.languageName;
export const labels = labelsFor(ui);
export const homePath = english ? "/?lang=en" : "/";
export const signInPath = english ? "/signin?lang=en" : "/signin";
export const familiesPath = english ? "/families?lang=en" : "/families";
