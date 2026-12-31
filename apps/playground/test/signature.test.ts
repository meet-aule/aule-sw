// A student's signature (FIGMA.md D95): its lines, and the copy this browser alone keeps. The strokes are invented.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { PAD, boundsOf, extended, forgetSignatures, isSigned, keepSignature, pathOf, pointIn, signatureOf, type Stroke } from "../web/src/signature.ts";

const LINE: Stroke[] = [[[10, 40], [60, 42], [110, 40]], [[70, 20], [76, 12]]];
const kept = new Map<string, string>();
let refuses = false;
const refusing = <T>(act: () => T) => {
  if (refuses) throw new Error("this browser keeps nothing");
  return act();
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => refusing(() => kept.get(key) ?? null),
  setItem: (key: string, value: string) => refusing(() => kept.set(key, value)),
  removeItem: (key: string) => refusing(() => kept.delete(key)),
} });
beforeEach(() => {
  kept.clear();
  refuses = false;
});

test("a finger is where it touches, at any size of the pad, and stays at the edge when it leaves", () => {
  const whole = { left: 20, top: 100, ...PAD };
  assert.deepEqual(pointIn(whole, 20, 100), [0, 0]);
  assert.deepEqual(pointIn(whole, 170.4, 175.2), [150, 75]);
  assert.deepEqual(pointIn(whole, 900, 0), [PAD.width, 0]);
  // On a phone held upright and on its side, the middle is the middle.
  for (const width of [216, 276, 600]) assert.deepEqual(pointIn({ left: 0, top: 0, width, height: 150 }, width / 2, 75), [150, 75], String(width));
});

test("a stroke grows by what can be seen, up to a limit", () => {
  const one = [[[10, 10]]] as Stroke[];
  assert.equal(extended(one, [10, 11]), one, "a point beside the last one is not kept");
  assert.deepEqual(extended(one, [14, 10]), [[[10, 10], [14, 10]]]);
  assert.deepEqual(extended([], [1, 1]), [], "a move with no finger down draws nothing");
  const full = [Array.from({ length: 3000 }, (_, x) => [x, 0] as const)];
  assert.equal(extended(full, [9000, 0]), full);
});

test("a tap is not a signature; lines and a written name are", () => {
  assert.equal(isSigned({ strokes: [] }), false);
  assert.equal(isSigned({ strokes: [[[5, 5]], [[9, 9], [12, 9]]] }), false);
  assert.equal(isSigned({ strokes: LINE }), true);
  assert.equal(isSigned({ typed: true }), true);
});

test("the lines are curves through the middle of each step, and a dot is drawn", () => {
  assert.equal(pathOf(LINE), "M10 40Q60 42 85 41L110 40M70 20L76 12");
  assert.equal(pathOf([[[3, 4]]]), "M3 4h.01");
  assert.equal(boundsOf(LINE), "6 8 108 38");
});

test("the copy has the points and the date, and is read back for that signing alone", () => {
  keepSignature("ana", { strokes: LINE }, "2026-12-30");
  assert.deepEqual([...kept.values()].map((text) => JSON.parse(text)), [{ ana: { on: "2026-12-30", strokes: LINE } }]);
  assert.deepEqual(signatureOf("ana", "2026-12-30"), { on: "2026-12-30", strokes: LINE });
  // Signed again on another device, or not signed since the days changed: this drawing is not of it.
  for (const on of ["2027-01-02", null, undefined]) assert.equal(signatureOf("ana", on), null);
  assert.equal(signatureOf("leo", "2026-12-30"), null);
  // A written name is not copied: only that it was written.
  keepSignature("leo", { typed: true }, "2026-12-30");
  assert.deepEqual(JSON.parse([...kept.values()][0]).leo, { on: "2026-12-30", typed: true });
});

test("a signature goes with its plan or its student, and all go with the family", () => {
  for (const id of ["ana", "leo"]) keepSignature(id, { strokes: LINE }, "2026-12-30");
  forgetSignatures((id) => id === "leo");
  assert.equal(signatureOf("ana", "2026-12-30"), null);
  assert.ok(signatureOf("leo", "2026-12-30"));
  forgetSignatures();
  assert.equal(kept.size, 0, "nothing is left, not even an empty list");
});

test("a browser that keeps nothing, or holds something else there, has no drawing and no error", () => {
  refuses = true;
  keepSignature("ana", { strokes: LINE }, "2026-12-30");
  forgetSignatures();
  assert.equal(signatureOf("ana", "2026-12-30"), null);
  refuses = false;
  for (const text of ["{", "null", "[]", '{"ana":{"on":"2026-12-30","strokes":[[["x",1]]]}}', '{"ana":{"on":"2026-12-30","strokes":[[]]}}', '{"ana":3}']) {
    kept.set("aule.signatures", text);
    assert.equal(signatureOf("ana", "2026-12-30"), null, text);
  }
});
