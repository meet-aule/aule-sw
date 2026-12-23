// A phone may reload the registration tab while the parent reads their mail.
// Only a draft begun before sign-in can use this tab's sessionStorage (D34).
// A signed-in family's answers and the optional memory choice stay in memory.

import { GRADES } from "./contracts/student.ts";
import { LANGUAGES, localeOf } from "./i18n.ts";
import type { Store } from "./store.ts";
import { NICKNAME_MAX } from "./typed.ts";

// Its one key in the tab's storage.
const KEY = "aule.new-child";
// The locales a consent is read in: one of the page's languages'.
const LOCALES: readonly string[] = Object.keys(LANGUAGES).map((language) => localeOf(language));

/** A child being added, as the page holds it until the name is saved. */
export type Draft = {
  /** P04's box: ticked or not, and «accepted» once «Autorizo» sent it. Only an accepted one makes a profile. */
  permission: "unchecked" | "checked" | "accepted";
  /** p04-keep's answer on what is kept; null while it has not been asked. */
  keep: boolean | null;
  /** p04-keep's box on keeping what is said 30 days to improve Aule; unticked unless the parent ticks it. */
  improve: boolean;
  /** The locale of the language the consent was read in, kept as it is accepted. */
  locale: string | null;
  /** p10-name's field, as typed. */
  name: string;
  /** A school grade code, or "" until the family picks one. */
  grade: string;
  /** Set when consent is submitted signed out. Cleared on sign-in or withdrawal. */
  begunSignedOut: boolean;
};

/** No child being added: how the page starts, and what it comes back to once the child is made or dropped. */
export const NO_DRAFT: Draft = { permission: "unchecked", keep: null, improve: false, locale: null, name: "", grade: "", begunSignedOut: false };

/** What the draft needs of the browser: the tab's storage, which may be missing or refuse. */
export type Tab = { readonly sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> };

/** A tick alone grants nothing. Withdrawing permission removes the whole stored copy. */
export function kept(draft: Draft): string | null {
  if (!draft.begunSignedOut || draft.permission !== "accepted" || !draft.locale || !LOCALES.includes(draft.locale)) return null;
  return JSON.stringify({
    accepted: true,
    begunSignedOut: true,
    locale: draft.locale,
    name: draft.name,
    grade: draft.grade,
  });
}

/** Reject old signed-in drafts and never restore a memory choice from browser storage. */
export function draftFrom(text: string | null): Draft | null {
  if (!text) return null;
  let found: unknown;
  try {
    found = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof found !== "object" || found === null || Array.isArray(found)) return null;
  const { accepted, locale, name, grade, begunSignedOut } = found as Record<string, unknown>;
  if (accepted !== true || begunSignedOut !== true || typeof locale !== "string" || !LOCALES.includes(locale)) return null;
  return {
    permission: "accepted",
    keep: null,
    improve: false,
    locale,
    name: typeof name === "string" && name.length <= NICKNAME_MAX ? name : "",
    grade: GRADES.find((code) => code === grade) ?? "",
    begunSignedOut: true,
  };
}

/** Called once the first account response tells us whether this load is signed out. */
export function keepInTab(draft: Store<Draft>, tab: Tab, signedIn: boolean) {
  let text: string | null = null;
  if (!signedIn) {
    try {
      text = tab.sessionStorage.getItem(KEY);
    } catch {
      // Storage can be unavailable even for a read.
    }
    const found = draftFrom(text);
    if (found) draft.set(found);
  }
  function save(next: string | null) {
    if (next !== null) {
      try {
        tab.sessionStorage.setItem(KEY, next);
        return;
      } catch {
        // A failed update must not bring back an older permission or name on reload.
      }
    }
    try {
      tab.sessionStorage.removeItem(KEY);
    } catch {
      // The browser can also refuse removal.
    }
  }
  // Erase any previous account's copy and strip unexpected fields from old drafts.
  const initial = kept(draft.get());
  if (signedIn || initial !== text) save(initial);
  draft.subscribe(() => save(kept(draft.get())));
}
