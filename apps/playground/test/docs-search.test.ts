import assert from "node:assert/strict";
import { pageScript } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// The page's scripts are read from their sources; the page and its stylesheet as the build writes them.
const read = pageScript;
const markup = await read("docs.html");
const script = (await read("docs.ts")).replace(/^import .*;\n/gm, "");

function fixture(nativeDismiss: boolean) {
  let closes = 0;
  const dialog = Object.assign(new EventTarget(), {
    close() { closes++; },
    getBoundingClientRect: () => ({ left: 20, top: 20, right: 80, bottom: 80 }),
    ...(nativeDismiss ? { closedBy: "any" } : {}),
  });
  const element = Object.assign(new EventTarget(), {
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ bottom: 0 }),
    setAttribute() {},
  });
  const document = Object.assign(new EventTarget(), {
    documentElement: {},
    getElementById: (id: string) => id === "docs-search" ? dialog : element,
    querySelector: () => element,
    querySelectorAll: () => [],
  });
  runInNewContext(script, {
    styles: { contents: "contents" }, document, window: new EventTarget(), navigator: {},
    language: () => "es", onLanguage() {}, matchMedia: () => element,
  });
  function gesture(start: number, end: number, button = 0) {
    for (const [type, x] of [["pointerdown", start], ["pointerup", end], ["click", end]] as const) {
      const event = Object.assign(new Event(type), { clientX: x, clientY: 50, pointerId: 1, isPrimary: true, button });
      dialog.dispatchEvent(event);
    }
  }
  return { gesture, closes: () => closes };
}

test("docs search delegates backdrop dismissal, initial focus and the close button to the browser", () => {
  assert.match(markup, /<dialog\b[^>]*\bclosedby="any"/);
  assert.match(markup, /<input\b[^>]*\bid="docs-query"[^>]*\bautofocus\b/);
  assert.match(markup, /<form method="dialog">\s*<button[^>]*class="docs-search-close"/);
  const dialog = fixture(true);
  dialog.gesture(0, 0);
  assert.equal(dialog.closes(), 0, "script does not close again when the browser handles the backdrop");
});

test("the docs search fallback requires a primary press and release on the backdrop", () => {
  const dialog = fixture(false);
  dialog.gesture(21, 21); // Dialog padding
  dialog.gesture(50, 0); // Text selection ending outside
  dialog.gesture(0, 50); // Drag starting outside
  dialog.gesture(0, 0, 2); // Context menu
  assert.equal(dialog.closes(), 0);
  dialog.gesture(0, 0);
  assert.equal(dialog.closes(), 1);
});
