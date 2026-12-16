// The child a family is adding (p04, p04-keep and p10-name; FIGMA.md D34), as
// this tab keeps it: a copy of the page's draft (consent.ts) in the tab's own
// sessionStorage, so that a reload gives back the consent sent and the name
// and grade typed; a phone may reload the tab while the parent is away reading
// their mail. The tab's alone, and gone when it closes. Nothing here reaches
// the server: the name screen sends the draft once, as it makes the child.
// Where the browser refuses storage, the draft is held in memory only, as it
// was before.

import { LANGUAGES, localeOf } from "./i18n.ts";
import type { Store } from "./store.ts";
import { NICKNAME_MAX } from "./typed.ts";

// Its one key in the tab's storage.
const KEY = "aule.new-child";
// The locales a consent is read in: one of the page's languages'.
const LOCALES: readonly string[] = Object.keys(LANGUAGES).map((language) => localeOf(language));
// A bound on the grade read back: the name screen's list has no longer value, and shows only one it has.
const GRADE_MAX = 8;

/** A child being added, as the page holds it until the name is saved. */
export type Draft = {
  /** P04's box: ticked or not, and «accepted» once «Autorizo» sent it. Only an accepted one makes a profile. */
  permission: "unchecked" | "checked" | "accepted";
  /** p04-keep's answer on what is kept; null while it has not been asked. */
  keep: boolean | null;
  /** The locale of the language the consent was read in, kept as it is accepted. */
  locale: string | null;
  /** p10-name's field, as typed. */
  name: string;
  /** p10-name's grade list: a grade's code, «later», or "" for none chosen. */
  grade: string;
  /** Whether it was begun signed out (flow B): a signed-out load keeps it, and one begun signed in goes with its session. */
  begunSignedOut: boolean;
};

/** No child being added: how the page starts, and what it comes back to once the child is made or dropped. */
export const NO_DRAFT: Draft = { permission: "unchecked", keep: null, locale: null, name: "", grade: "", begunSignedOut: false };

/** What the draft needs of the browser: the tab's storage, which may be missing or refuse. */
export type Tab = { readonly sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> };

/**
 * What the tab keeps of a draft, as JSON, or null when nothing in it is worth keeping. The consent, and the
 * answers that go with it, only once «Autorizo» sent it: a box only ticked is never kept.
 */
export function kept(draft: Draft): string | null {
  const accepted = draft.permission === "accepted";
  if (!accepted && !draft.name && !draft.grade) return null;
  return JSON.stringify({
    ...(accepted ? { accepted, keep: draft.keep, locale: draft.locale } : {}),
    name: draft.name,
    grade: draft.grade,
    begunSignedOut: draft.begunSignedOut,
  });
}

/** The draft a tab's JSON holds, read field by field: one that is missing, or not of its kind, is as no draft has it. */
export function draftFrom(text: string | null): Draft | null {
  if (!text) return null;
  let found: unknown;
  try {
    found = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof found !== "object" || found === null || Array.isArray(found)) return null;
  const { accepted, keep, locale, name, grade, begunSignedOut } = found as Record<string, unknown>;
  const given = accepted === true;
  return {
    permission: given ? "accepted" : "unchecked",
    keep: given && typeof keep === "boolean" ? keep : null,
    locale: given && typeof locale === "string" && LOCALES.includes(locale) ? locale : null,
    name: typeof name === "string" && name.length <= NICKNAME_MAX ? name : "",
    grade: typeof grade === "string" && grade.length <= GRADE_MAX ? grade : "",
    begunSignedOut: begunSignedOut === true,
  };
}

/** Gives `draft` what the tab kept of it, if anything, and keeps each change in the tab from then on. */
export function keepInTab(draft: Store<Draft>, tab: Tab) {
  let text: string | null = null;
  try {
    text = tab.sessionStorage.getItem(KEY);
  } catch {
    // Refused: the draft is this page's memory alone.
  }
  const found = draftFrom(text);
  if (found) draft.set(found);
  draft.subscribe(() => {
    const next = kept(draft.get());
    try {
      if (next === null) tab.sessionStorage.removeItem(KEY);
      else tab.sessionStorage.setItem(KEY, next);
    } catch {
      // Refused, or full: a reload starts the draft again, as it did before.
    }
  });
}
