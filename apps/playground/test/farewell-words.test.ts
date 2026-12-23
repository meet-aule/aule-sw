// What Aule says when a session ends well (FIGMA.md D23). Every session here is invented.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SessionFacts } from "../web/src/contracts/student.ts";
import { farewellLines, farewellTitle } from "../web/src/farewell-words.ts";

const NOW = Date.parse("2026-12-23T16:00:00Z");
const facts = (more: Partial<SessionFacts> = {}): SessionFacts => ({
  day: "2026-12-23T15:40:00Z", minutes: 18, kind: null, subject: null, skills: ["Comparar fracciones"], tried: 6, breaks: 0, ending: "child_ended", ...more,
});

test("the farewell counts what they did and names the skills, in the session's language", () => {
  assert.deepEqual(farewellLines([facts()], "es", 0, NOW), { line: "Fueron 6 ejercicios y yo sigo pensando en el último.", practised: "Practicamos: Comparar fracciones." });
  assert.equal(farewellLines([facts({ tried: 1 })], "es", 1, NOW).line, "Hicimos 1 ejercicio, así que toca descanso.");
  // The names of the skills are in Spanish: an English farewell leaves them out.
  assert.deepEqual(farewellLines([facts()], "en", 2, NOW), { line: "That was 6 exercises and there is smoke coming out of my head.", practised: "" });
});

test("with no exercises, no facts or another day's session, it claims nothing", () => {
  const plain = { line: "Se nos pasó volando, ¿no?", practised: "" };
  assert.deepEqual(farewellLines([], "es", 0, NOW), plain);
  assert.deepEqual(farewellLines([facts({ day: "2026-12-22T15:40:00Z" })], "es", 0, NOW), plain);
  assert.deepEqual(farewellLines([facts({ tried: 0, skills: [] })], "es", 0, NOW), plain);
});

test("every farewell is one calm sentence, and none says how many were right", () => {
  for (const language of ["es", "en"]) {
    for (let pick = 0; pick < 3; pick++) {
      for (const tried of [0, 1, 7]) {
        for (const text of [farewellTitle(language, pick), farewellLines([facts({ tried })], language, pick, NOW).line]) {
          assert.match(text, /^[^!¡.{}]+[.?]$/, text);
          assert.doesNotMatch(text, /correct|acert|bien|right|wrong/i, text);
        }
      }
    }
  }
});
