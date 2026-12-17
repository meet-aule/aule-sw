import assert from "node:assert/strict";
import { test } from "node:test";
import { homeHeading } from "../web/src/screens/FamilyHome/heading.ts";
import { wordsIn } from "../web/src/i18n.ts";

test("the family greeting uses the device clock, including midnight, and can avoid the previous line", () => {
  for (const [hour, mark, key] of [
    [4, "moon", "owl"], [5, "dawn", "morning"], [12, "sun", "afternoon"], [19, "moon", "evening"], [23, "moon", "owl"],
  ] as const) {
    const now = new Date(2026, 0, 7, hour);
    const first = homeHeading(now, () => 0);
    assert.deepEqual(first, { key: "home." + key, mark });
    assert.notEqual(homeHeading(now, () => 0, first.key).key, first.key);
  }
});

test("weekday lines, a rare visitor and little calendar surprises have words in both languages", () => {
  for (const [now, key, roll] of [
    [new Date(2026, 0, 5, 8), "monday", 0.8],
    [new Date(2026, 0, 9, 14), "friday", 0.8],
    [new Date(2026, 0, 10, 9), "weekend", 0.8],
    [new Date(2026, 0, 10, 10), "cuy", 0.999],
    [new Date(2026, 0, 10, 11, 11), "wish", 0],
    [new Date(2026, 2, 14, 8), "pi", 0],
  ] as const) {
    const heading = homeHeading(now, () => roll);
    assert.equal(heading.key, "home." + key);
    assert.match(wordsIn("es", heading.key), /¿.+\?$/);
    assert.match(wordsIn("en", heading.key), /^.+\?$/);
  }
});
