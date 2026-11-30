// The sound of a right answer: what tells the page that an answer was checked
// and found right (right-answer.js), and the page's own functions that play
// it, run against a stand-in for the browser's audio that counts what sounds.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { RightAnswers, practiceOf } from "../public/right-answer.js";

const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");

/** A function of app.js, as written there. */
function source(name) {
  const found = app.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0];
  assert.ok(found, name);
  return found;
}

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

// --- the page: showStep, and the one function that plays the sound -----------------------

/** A stand-in for the browser's audio: every oscillator that was started, with its pitch and when. */
function audio(state = "running") {
  const started = [];
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect: (next) => next, frequency: param(), Q: param(), gain: param(), pan: param() });
  return {
    started,
    state,
    currentTime: 10,
    createBiquadFilter: node,
    createGain: node,
    createStereoPanner: node,
    createOscillator() {
      const tone = { type: "", hz: 0, detune: param(), connect() {}, stop() {} };
      tone.frequency = { setValueAtTime: (hz) => (tone.hz = hz), exponentialRampToValueAtTime() {} };
      tone.start = (at) => started.push({ wave: tone.type, hz: tone.hz, at });
      return tone;
    },
  };
}

const notes = app.match(/\nconst A2 = [^\n]*;/)?.[0];
assert.ok(notes, "the notes");

/**
 * The page's own showStep, soundRight, play, wellDone and synth, with the
 * session open and its sound playing unless `sounds` says otherwise. `reply`
 * answers api/step; `shown` is every card a look put on the screen.
 */
function page({ sounds = audio() } = {}) {
  const stage = { dataset: {} };
  const shown = [];
  const replies = [];
  const session = runInNewContext(
    `let sessionId = "s1", room = { canPlaybackAudio: true }, connectionLost = false, talking = false, closingTurn = false;
    let stepAsked = 0, stepShown = 0;
    ${notes}
    function showRoute() {}
    function restoreChoices() {}
    function showCard(card) { shown.push(card?.title ?? null); }
    function stopSteps() { rightAnswers.forget(); }
    const engineCall = () => new Promise((resolve) => replies.push(resolve));
    ${["synth", "wellDone", "play", "soundRight", "showStep"].map(source).join("\n")}
    ({
      showStep,
      heldBack: (held) => { if (room) room.canPlaybackAudio = !held; },
      down: (lost) => { connectionLost = lost; },
      holding: (held) => { talking = held; },
      letGo: (closing) => { closingTurn = closing; },
      over: () => { room = null; },
    })`,
    { $: () => stage, sounds, mix: {}, rightAnswers: new RightAnswers(), shown, replies },
  );
  return {
    ...session,
    sounds,
    shown,
    replies,
    /** A look whose answer has arrived, as a poll's or as what api/answer replied. */
    look: (step) => session.showStep("s1", step),
    played: () => stage.dataset.rightSounds,
  };
}

test("the sound plays on an answer checked right and only then: three notes going up, once", async () => {
  const session = page();
  await session.look(refuerzo(1));
  assert.equal(session.sounds.started.length, 0, "the first look of a session tells nothing");
  // What api/answer replied to a right answer typed on the card, or the next poll after a spoken one.
  await session.look(refuerzo(2));
  // Each note is two oscillators (synth): six for the sound, and nothing else.
  assert.equal(session.sounds.started.length, 6);
  assert.equal(session.played(), "1");
  const pitches = [...new Set(session.sounds.started.map((tone) => tone.hz))];
  assert.equal(pitches.length, 3);
  assert.deepEqual(pitches, [...pitches].sort((a, b) => a - b), "going up");
  const times = session.sounds.started.map((tone) => tone.at);
  assert.ok(Math.max(...times) - Math.min(...times) < 0.3, "one after the other, at once");
  // The same step at the following polls: not again.
  await session.look(refuerzo(2));
  await session.look(refuerzo(2));
  assert.equal(session.sounds.started.length, 6);
  // The next right answer has its own.
  await session.look(refuerzo(3));
  assert.equal(session.sounds.started.length, 12);
  assert.equal(session.played(), "2");
});

test("nothing sounds for a wrong answer, a hint, a question that finds the level or the practice exam", async () => {
  const session = page();
  for (const each of [refuerzo(2), refuerzo(2), teoria(), refuerzo(1), ...Object.values(UNTOLD).flatMap((card) => [card(1), card(2), card(3)])]) {
    await session.look(each);
  }
  assert.equal(session.sounds.started.length, 0);
  assert.equal(session.played(), undefined);
  // The card and the strip still follow every look.
  assert.equal(session.shown.length, 19);
});

test("a look that arrives after a later one is not shown, so no answer sounds twice and the card never steps back", async () => {
  const session = page();
  await session.look(refuerzo(1));
  // A poll asked for before the answer, still on its way when api/answer replies.
  const late = session.showStep("s1");
  await session.look(refuerzo(2));
  assert.equal(session.sounds.started.length, 6);
  // It answers late, with the exercise as it stood before the answer.
  session.replies.shift()(refuerzo(1));
  await late;
  assert.deepEqual(session.shown, ["Etapa 2: Refuerzo · Ejercicio 1 de 5", "Etapa 2: Refuerzo · Ejercicio 2 de 5"]);
  const next = session.showStep("s1");
  session.replies.shift()(refuerzo(2));
  await next;
  assert.equal(session.sounds.started.length, 6);
  assert.equal(session.played(), "1");
});

test("the sound is left out, never kept for later, where the session's sound cannot play or the microphone would take it", async () => {
  const silent = [
    ["no audio in this browser", () => page({ sounds: null }), () => {}],
    ["an audio context that is not running", () => page({ sounds: audio("suspended") }), () => {}],
    ["the browser holds the session's sound back", () => page(), (session) => session.heldBack(true)],
    ["the connection is down", () => page(), (session) => session.down(true)],
    ["the talk button is held", () => page(), (session) => session.holding(true)],
    ["the talk button was just let go", () => page(), (session) => session.letGo(true)],
    ["the session is over", () => page(), (session) => session.over()],
  ];
  for (const [why, open, set] of silent) {
    const session = open();
    await session.look(refuerzo(1));
    set(session);
    await session.look(refuerzo(2));
    assert.equal(session.sounds?.started.length ?? 0, 0, why);
    assert.equal(session.played(), undefined, why);
    // Once it can play again, the answer that passed is not praised late.
    session.heldBack(false);
    session.down(false);
    session.holding(false);
    session.letGo(false);
    if (session.sounds) session.sounds.state = "running";
    await session.look(refuerzo(2)).catch(() => undefined);
    assert.equal(session.sounds?.started.length ?? 0, 0, why);
  }
});

test("the sound follows the check alone: never the tutor's words, a drawing or a replayed board step", () => {
  // One caller, the look at the engine's step; the conversation and the board never ask for it.
  assert.equal(app.match(/\bsoundRight\(/g).length, 2, "its definition and showStep");
  assert.match(source("showStep"), /if \(rightAnswers\.look\(step\)\) soundRight\(\);/);
  for (const name of ["onTranscription", "displayVisual", "onChoices", "renderBoardFrame", "updateBoardPlayback", "setTutorState", "watchTutor"]) {
    assert.doesNotMatch(source(name), /soundRight|rightAnswers|wellDone/, name);
  }
  // A new session, or one carried on after a reload, starts from its first look.
  assert.match(source("stopSteps"), /rightAnswers\.forget\(\);/);
  assert.match(source("followSteps"), /^\s*stopSteps\(\);/m);
  // Its count goes with the session.
  assert.match(source("teardown"), /delete \$\("stage"\)\.dataset\.rightSounds;/);
});

test("the sound is the page's own synth, short and soft, and there is none for a wrong answer", () => {
  const tune = source("wellDone");
  // Three notes of the joining chime's own scale, through the same synth: no file, no other source.
  assert.match(tune, /\[E5, A5, E6\]\.forEach\(\(hz, i\) =>\s*synth\(t \+ i \* 0\.08, hz, 0\.16, /);
  assert.doesNotMatch(tune, /sweep|createBuffer|Audio\(|fetch/);
  // The last note starts at 0.16 s and lasts 0.16 s.
  const [gap, length] = [0.08, 0.16];
  assert.ok(2 * gap + length < 0.5);
  // Its level as it was measured, rendered through the page's own graph: about 6 dB under the
  // joining chime at its peak. A louder one is measured again before it is written here.
  assert.match(tune, /\{ wave: "triangle", loud: 0\.12, spread: 4, open: 5000, close: 1500, q: 1 \}/);
  // One sound in all: the page has no tune for a wrong answer. play(tune) is play's own definition.
  assert.deepEqual([...app.matchAll(/\bplay\((\w+)\)/g)].map(([, name]) => name).sort(), ["goodbye", "hello", "hello", "tune", "wellDone"]);
  assert.doesNotMatch(app, /function (wrong|buzzer|tryAgain)\(/);
});
