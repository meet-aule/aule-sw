// What tells the page that an answer was checked and found right (right-answer.js).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { RightAnswers, practiceOf } from "../public/right-answer.js";

// --- the engine's steps, as the platform sends them (apps/platform engine/mod.rs step()) ---

const stops = (current) => [
  { name: "Tamizaje", detail: "5 preguntas", state: "done" },
  { name: current[0], detail: current[1], state: "current" },
  { name: "Tarea", detail: "5 ejercicios", state: "pending" },
];
const step = (mode, title, stop) => ({
  stage: stop[0],
  progress: "",
  route: stops(stop),
  card: { mode, title, statement: `${title}: ¿cuánto es 1/4 + 2/4?`, asks_answer: true },
  closed: false,
});
/** «Refuerzo», the engine's Etapa 2: exercise `number` of `of`, at `level`. */
const refuerzo = (number, of = 5, level = 2) =>
  step("etapa2", `Etapa 2: Refuerzo · Ejercicio ${number} de ${of}`, ["Refuerzo", `Nivel ${level}`]);
const teoria = (level = 2) => step("teoria", "Etapa 1: Descubrimiento · Fracciones equivalentes", ["Descubrimiento", `Nivel ${level}`]);
// The cards that move on whatever the answer was, or once the engine has shown the way.
const UNTOLD = {
  tamizaje: (number) => step("tamizaje", `Tamizaje · Pregunta ${number} de 5`, ["Tamizaje", "5 preguntas"]),
  simulacion: (number) => step("simulacion", `Simulación · Pregunta ${number} de 5`, ["Simulación", "como un examen"]),
  tarea: (number) => step("tarea", `Tarea · Ejercicio ${number} de 5`, ["Tarea", "5 ejercicios"]),
  correccion: (number) => step("correccion", `Corrección · Pregunta ${number} de 5`, ["Corrección", "lo que salió mal"]),
  ejemplo_asistido: (number) => step("ejemplo_asistido", `Etapa 1 · Ejemplo guiado 1 de 2 · Paso ${number} de 5`, ["Descubrimiento", "Nivel 2"]),
};

/** What each look of a session tells, in order. */
function looks(...steps) {
  const answers = new RightAnswers();
  return steps.map((each) => answers.look(each));
}

test("a right answer in «Refuerzo» is told: the exercise's number went up at the same stop", () => {
  assert.deepEqual(practiceOf(refuerzo(3)), { stop: "Refuerzo|Nivel 2", number: 3, of: 5 });
  assert.deepEqual(looks(refuerzo(1), refuerzo(2), refuerzo(3)), [false, true, true]);
  // Two right answers between two looks are one moment for the page: told once.
  assert.deepEqual(looks(refuerzo(1), refuerzo(3)), [false, true]);
});

test("a wrong answer, a hint or a step passed over tell nothing: the exercise stays, or the engine goes back to the explanation", () => {
  // Wrong, then a hint: the same exercise at every look.
  assert.deepEqual(looks(refuerzo(2), refuerzo(2), refuerzo(2)), [false, false, false]);
  // The engine gave up on the exercise: the explanation again, then «Refuerzo» from its first exercise.
  assert.deepEqual(looks(refuerzo(3), teoria(), refuerzo(1)), [false, false, false]);
  // And with the explanation never seen between two looks, the number went down, not up.
  assert.deepEqual(looks(refuerzo(3), refuerzo(1)), [false, false]);
  // A break, a card that is not an exercise, a session that closed: nothing.
  assert.deepEqual(looks(refuerzo(2), { ...refuerzo(2), card: null }, { route: [], card: null, closed: true }), [false, false, false]);
});

test("the questions that find the child's level never tell whether an answer was right, nor does the practice exam", () => {
  for (const [mode, card] of Object.entries(UNTOLD)) {
    assert.equal(practiceOf(card(2)), null, mode);
    assert.deepEqual(looks(card(1), card(2), card(3)), [false, false, false], mode);
  }
  // Going from one of them into «Refuerzo» tells nothing either, whatever their numbers.
  assert.deepEqual(looks(UNTOLD.tamizaje(1), refuerzo(2)), [false, false]);
  assert.deepEqual(looks(UNTOLD.tarea(1), refuerzo(2)), [false, false]);
});

test("an answer is told once: not at the same step seen again, not by a look that arrives late, not after a reload", () => {
  const answers = new RightAnswers();
  assert.equal(answers.look(refuerzo(1)), false);
  assert.equal(answers.look(refuerzo(2)), true);
  // The page keeps asking every few seconds, and through a reconnection.
  assert.equal(answers.look(refuerzo(2)), false);
  // A look asked for before the answer and answered after it.
  assert.equal(answers.look(refuerzo(1)), false);
  assert.equal(answers.look(refuerzo(2)), false);
  // A session carried on after a reload starts from where it stands: what was answered before is not told late.
  answers.forget();
  assert.equal(answers.look(refuerzo(2)), false);
  assert.equal(answers.look(refuerzo(3)), true);
});

test("the answer that ends a «Refuerzo», and another level's, are not told from a card that only changed", () => {
  // After the last exercise the step shows another stage, as it does when the engine goes back to the explanation.
  assert.deepEqual(looks(refuerzo(5), teoria(3)), [false, false]);
  assert.deepEqual(looks(refuerzo(5), UNTOLD.tarea(1)), [false, false]);
  // The next level's «Refuerzo» is another stop: its first look tells nothing, its own answers do.
  assert.deepEqual(looks(refuerzo(1, 5, 2), refuerzo(2, 5, 3), refuerzo(3, 5, 3)), [false, false, true]);
  // Another practice of the same level, with another count, starts again too.
  assert.deepEqual(looks(refuerzo(2, 5), refuerzo(3, 4)), [false, false]);
});

test("a card whose title counts nothing tells nothing, and no step breaks the reading", () => {
  for (const title of ["Etapa 2: Refuerzo", "", undefined, "Ejercicio 6 de 5", "Ejercicio 0 de 5"]) {
    assert.equal(practiceOf({ route: [], card: { mode: "etapa2", title } }), null, String(title));
  }
  for (const nothing of [null, undefined, {}, { card: null }, { card: "etapa2" }, { card: { mode: "etapa2", title: "Ejercicio 1 de 2" }, route: "x" }]) {
    assert.doesNotThrow(() => new RightAnswers().look(nothing));
  }
  // Without a route the stop is the same nowhere, and the numbers still tell.
  assert.deepEqual(practiceOf({ card: { mode: "etapa2", title: "Exercise 2 of 5" } }), { stop: "|", number: 2, of: 5 });
});

test("what the page reads is what the engine does: only an answer its check found right moves «Refuerzo» on", async () => {
  // The page tells a right answer from the exercise's number alone. If the engine came to move
  // «Refuerzo» on any other way (a skip, a give-up), right-answer.js must stop reading it.
  const motor = await readFile(new URL("../../../engine/crates/aule-core/src/motor.rs", import.meta.url), "utf8");
  assert.equal(motor.match(/\be2\.idx \+= 1;/g)?.length, 1, "one place moves «Refuerzo» to its next exercise");
  assert.match(
    motor,
    /let ok = c\.respuesta_correcta && [^;]*;\s*if ok \{[^{}]*\be2\.idx \+= 1;/,
    "and it is the branch of an answer checked right",
  );
  // The number is the one its card's title counts, under the mode the platform passes on.
  assert.match(motor, /Modo::Etapa2,\s*format!\(\s*"Etapa 2: Refuerzo · Ejercicio \{\} de \{\}",\s*e\.idx \+ 1,\s*e\.lista\.len\(\)/);
  const platform = await readFile(new URL("../../platform/src/engine/mod.rs", import.meta.url), "utf8");
  assert.match(platform, /"mode": card\.modo,\s*"title": card\.titulo,/);
});
