// The child a family is adding, as a tab keeps it through a reload (web/src/child-draft.ts, FIGMA.md D34):
// written, read back by the tab's next load, erased once the draft is done, and held in memory alone where
// the browser refuses storage. The names are invented.
import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_DRAFT, draftFrom, keepInTab, kept, type Draft, type Tab } from "../web/src/child-draft.ts";
import { store } from "../web/src/store.ts";

/** A tab whose storage is a map, as a browser's sessionStorage is for one tab. */
function tab() {
  const entries = new Map<string, string>();
  const page: Tab = {
    sessionStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => void entries.set(key, value),
      removeItem: (key) => void entries.delete(key),
    },
  };
  return { page, entries };
}

/** The page's draft as a load of the tab starts it: what the tab kept, then each change kept. */
function load(page: Tab) {
  const draft = store<Draft>(NO_DRAFT);
  keepInTab(draft, page);
  return draft;
}

test("a draft is written as it changes and read back by the tab's next load, the consent once it was sent", () => {
  const { page, entries } = tab();
  const draft = load(page);
  assert.equal(entries.size, 0, "nothing is kept before anything is answered");
  draft.set({ permission: "accepted", locale: "en-GB", begunSignedOut: true });
  draft.set({ keep: false });
  draft.set({ name: "Mati_Luz", grade: "P3" });
  assert.equal(entries.size, 1, "one key");
  assert.deepEqual(load(page).get(), {
    permission: "accepted", keep: false, locale: "en-GB", name: "Mati_Luz", grade: "P3", begunSignedOut: true,
  });
  // What is kept is not asked yet: it comes back unanswered, not as a no.
  draft.set({ keep: null });
  assert.equal(load(page).get().keep, null);
});

test("a box only ticked, or a consent taken back, is not kept; what was typed is", () => {
  const { page, entries } = tab();
  const draft = load(page);
  draft.set({ permission: "checked" });
  assert.equal(entries.size, 0);
  assert.deepEqual(load(page).get(), NO_DRAFT);
  draft.set({ permission: "accepted", keep: true, locale: "es-PE" });
  draft.set({ name: "Luz", grade: "later" });
  draft.set({ permission: "unchecked" });
  assert.deepEqual(load(page).get(), { ...NO_DRAFT, name: "Luz", grade: "later" }, "the answer on what is kept goes with the consent");
});

test("once the draft is done, the tab keeps nothing of it", () => {
  const { page, entries } = tab();
  const draft = load(page);
  draft.set({ permission: "accepted", keep: true, locale: "es-PE", name: "Ana", grade: "S1" });
  assert.equal(entries.size, 1);
  draft.set(NO_DRAFT);
  assert.equal(entries.size, 0);
  assert.deepEqual(load(page).get(), NO_DRAFT);
});

test("where the browser refuses storage, the draft is this load's memory alone", () => {
  // Reaching the storage throws where the browser blocks it for the site; writing throws when it is full.
  const blocked: Tab = {
    get sessionStorage(): Tab["sessionStorage"] {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  };
  const full: Tab = {
    sessionStorage: {
      getItem: () => null,
      setItem: () => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); },
      removeItem: () => {},
    },
  };
  for (const page of [blocked, full]) {
    const draft = load(page);
    draft.set({ permission: "accepted", keep: false, name: "Luz" });
    assert.deepEqual(draft.get(), { ...NO_DRAFT, permission: "accepted", keep: false, name: "Luz" });
    assert.deepEqual(load(page).get(), NO_DRAFT, "a reload starts it again");
  }
});

test("what a tab holds is read field by field: a value not of its kind is as no draft has it", () => {
  for (const text of [null, "", "not json", "null", "[]", "7", '"Luz"']) assert.equal(draftFrom(text), null, String(text));
  assert.deepEqual(draftFrom(JSON.stringify({
    accepted: "yes", keep: false, locale: "es-PE", name: 7, grade: "P3", begunSignedOut: "true",
  })), { ...NO_DRAFT, grade: "P3" }, "no consent was sent, so no answer goes with one");
  assert.deepEqual(draftFrom(JSON.stringify({
    accepted: true, keep: "no", locale: "fr-FR", name: "x".repeat(41), grade: "P3P3P3P3P3",
  })), { ...NO_DRAFT, permission: "accepted" }, "an answer, a locale, a name or a grade the page never writes");
  // What kept() writes, draftFrom() reads back as it was.
  const draft: Draft = { permission: "accepted", keep: true, locale: "es-PE", name: "Ana Lucía", grade: "S5", begunSignedOut: false };
  assert.deepEqual(draftFrom(kept(draft)), draft);
  assert.equal(kept(NO_DRAFT), null);
});
