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
function load(page: Tab, signedIn = false) {
  const draft = store<Draft>(NO_DRAFT);
  keepInTab(draft, page, signedIn);
  return draft;
}

test("only a signed-out draft with submitted permission survives a signed-out reload", () => {
  const { page, entries } = tab();
  const draft = load(page);
  assert.equal(entries.size, 0, "nothing is kept before anything is answered");
  draft.set({ permission: "accepted", locale: "en-GB", begunSignedOut: true });
  draft.set({ keep: true, improve: true });
  draft.set({ name: "Mati_Luz", grade: "P3" });
  assert.equal(entries.size, 1, "one key");
  assert.deepEqual(load(page).get(), {
    permission: "accepted", keep: null, improve: false, locale: "en-GB", name: "Mati_Luz", grade: "P3", begunSignedOut: true,
  });
  assert.ok(!("keep" in JSON.parse([...entries.values()][0])), "optional memory choices never enter storage");
  assert.ok(!("improve" in JSON.parse([...entries.values()][0])), "nor does the one on improving Aule");
  assert.deepEqual(load(page, true).get(), NO_DRAFT, "a signed-in load cannot inherit the answers");
  assert.equal(entries.size, 0);
});

test("a signed-in family leaves no draft for another account in this tab", () => {
  const { page, entries } = tab();
  const draft = load(page, true);
  draft.set({ permission: "accepted", locale: "es-PE", name: "Luz", grade: "P3", keep: true });
  assert.equal(entries.size, 0);
  assert.deepEqual(load(page, true).get(), NO_DRAFT);
  assert.deepEqual(load(page).get(), NO_DRAFT);
});

test("a box only ticked saves nothing and withdrawing permission erases the stored answers", () => {
  const { page, entries } = tab();
  const draft = load(page);
  draft.set({ permission: "checked" });
  assert.equal(entries.size, 0);
  assert.deepEqual(load(page).get(), NO_DRAFT);
  draft.set({ permission: "accepted", locale: "es-PE", begunSignedOut: true });
  draft.set({ name: "Luz", grade: "P2" });
  assert.equal(entries.size, 1);
  draft.set({ permission: "unchecked" });
  assert.equal(entries.size, 0);
  assert.deepEqual(load(page).get(), NO_DRAFT);
});

test("once the draft is done, the tab keeps nothing of it", () => {
  const { page, entries } = tab();
  const draft = load(page);
  draft.set({ permission: "accepted", begunSignedOut: true, locale: "es-PE", name: "Ana", grade: "S1" });
  assert.equal(entries.size, 1);
  draft.set(NO_DRAFT);
  assert.equal(entries.size, 0);
  assert.deepEqual(load(page).get(), NO_DRAFT);
});

test("a quota error on an update cannot restore an earlier permission or name", () => {
  const { page, entries } = tab();
  const draft = load(page);
  draft.set({ permission: "accepted", begunSignedOut: true, locale: "es-PE", name: "Ana" });
  assert.equal(entries.size, 1);
  page.sessionStorage.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); };
  draft.set({ name: "Ana Luz" });
  assert.equal(draft.get().name, "Ana Luz");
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
    const answers = { ...NO_DRAFT, permission: "accepted" as const, begunSignedOut: true, locale: "en-GB", name: "Luz" };
    draft.set(answers);
    assert.deepEqual(draft.get(), answers);
    assert.deepEqual(load(page).get(), NO_DRAFT, "a reload starts it again");
  }
});

test("only an explicit signed-out permission and a known locale can restore any fields", () => {
  for (const text of [null, "", "not json", "null", "[]", "7", '"Luz"']) assert.equal(draftFrom(text), null, String(text));
  const saved = { accepted: true, begunSignedOut: true, locale: "es-PE", name: "Luz", grade: "P3" };
  for (const grade of ["later", "P7", "S6", null, 3]) {
    const draft = draftFrom(JSON.stringify({ ...saved, grade }));
    assert.equal(draft?.grade, "");
    assert.equal(draft?.name, "Luz");
  }
  for (const invalid of [{ accepted: "yes" }, { begunSignedOut: false }, { begunSignedOut: "true" }, { locale: "fr-FR" }]) {
    assert.equal(draftFrom(JSON.stringify({ ...saved, ...invalid })), null);
  }
  assert.deepEqual(draftFrom(JSON.stringify({
    ...saved, keep: true, improve: true, name: "x".repeat(41), grade: "P3P3P3P3P3",
  })), { ...NO_DRAFT, permission: "accepted", locale: "es-PE", begunSignedOut: true });
  // What kept() writes, draftFrom() reads back as it was.
  const draft: Draft = { permission: "accepted", keep: null, improve: false, locale: "es-PE", name: "Ana Lucía", grade: "S5", begunSignedOut: true };
  assert.deepEqual(draftFrom(kept(draft)), draft);
  assert.equal(kept(NO_DRAFT), null);
});
