// Regression tests for fix pull requests, run against the page's own functions
// with node:vm (see test/support/page-code.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { functionSource, pageScript } from "./support/page-code.ts";

const app = await pageScript("app.ts");
const showHeldLines = functionSource(app, "showHeldLines");

/** Runs the page's showHeldLines over transcript lines with these texts; returns which are hidden. */
function hiddenAmong(...texts: string[]) {
  const heldLines = texts.map((textContent) => ({ textContent, hidden: false }));
  runInNewContext(`${showHeldLines}\nshowHeldLines();`, { heldLines });
  return heldLines.map((line) => line.hidden);
}

// Regression: #153, one line per hold on the page: words the speech service sends twice are shown once
test("a held turn's words that arrive again are shown once, as the longest line", () => {
  // The same words again, with other case and punctuation: the first stays, the repeat goes.
  assert.deepEqual(hiddenAmong("Ya volví", "ya volví."), [false, true]);
  // A line that only begins another one goes, whichever came first.
  assert.deepEqual(hiddenAmong("ya volví", "Ya volví, profe"), [true, false]);
  assert.deepEqual(hiddenAmong("Ya volví, profe", "ya volví"), [false, true]);
  // Different words are all shown.
  assert.deepEqual(hiddenAmong("tres octavos", "porque son ocho partes"), [false, false]);
});
