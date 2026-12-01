// The sound of a right answer: the tutor's message that an answer was checked
// and found right (contracts/right-answer, public/right-answer.js), and the
// page's own functions that play its sound, run against a stand-in for the
// browser's audio that counts what sounds.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { TOPIC, hearRightAnswers, rightAnswerOf } from "../public/right-answer.js";

const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const contract = new URL("../../../contracts/right-answer/", import.meta.url);
const schema = JSON.parse(readFileSync(new URL("right-answer.v1.schema.json", contract), "utf8"));
const examples = readdirSync(new URL("examples/", contract)).map((file) =>
  JSON.parse(readFileSync(new URL(`examples/${file}`, contract), "utf8")),
);
const RIGHT = examples[0];

/** A function of app.js, as written there. */
function source(name) {
  const found = app.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0];
  assert.ok(found, name);
  return found;
}

// --- the message --------------------------------------------------------------------------

test("the page reads the contract's message: an id and nothing else", () => {
  assert.ok(examples.length > 0);
  for (const example of examples) assert.equal(rightAnswerOf(example), example.id);
  // The page's own reading is the contract's: the same fields, the same id.
  assert.deepEqual(schema.required, ["id"]);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties), ["id", "light"]);
  assert.equal(rightAnswerOf({ id: "right_4f1c0b9a7d2e", light: true }), "right_4f1c0b9a7d2e");
  assert.equal(rightAnswerOf({ id: "right_4f1c0b9a7d2e", light: false }), null);
  const id = new RegExp(schema.properties.id.pattern);
  for (const value of ["right_4f1c0b9a7d2e", "a".repeat(8), "A-b_9".repeat(12), "x".repeat(64)]) {
    assert.ok(id.test(value));
    assert.equal(rightAnswerOf({ id: value }), value);
  }
  for (const value of ["", "short", "tres cuartos", "x".repeat(65), "right.4f1c0b9a", 42, null, ["right_4f1c0b9a7d2e"]]) {
    assert.ok(typeof value !== "string" || !id.test(value));
    assert.equal(rightAnswerOf({ id: value }), null, String(value));
  }
});

test("there is no way to tell the page of a wrong answer, a verdict or what was said", () => {
  // Only "right" exists: anything beside the id makes the message nothing.
  for (const more of [{ right: false }, { right: true }, { verdict: "incorrect" }, { said: "3/4" }, { wrong: true }]) {
    assert.equal(rightAnswerOf({ ...RIGHT, ...more }), null, JSON.stringify(more));
  }
  for (const nothing of [null, undefined, "", "right", 7, true, [], [RIGHT], {}]) {
    assert.equal(rightAnswerOf(nothing), null, JSON.stringify(nothing));
  }
});

test("the topic is the one the tutor sends on, as the contract names it", async () => {
  assert.equal(TOPIC, "aule.right_answer");
  // apps/agent right_answer.py TOPIC, and the contract's own page.
  const agent = await readFile(new URL("../../agent/src/aule_agent/right_answer.py", import.meta.url), "utf8");
  assert.equal(agent.match(/^TOPIC = "([^"]+)"$/m)?.[1], TOPIC);
  const readme = await readFile(new URL("README.md", new URL("../", contract)), "utf8");
  assert.ok(readme.includes(`\`${TOPIC}\``));
});

// --- who is heard, and how often ------------------------------------------------------------

const TUTOR = "agent-AJ_tutor";

/** A room whose one topic handler can be sent messages; `told` counts the answers found right. */
function room({ tutor = (identity) => identity === TUTOR } = {}) {
  const handlers = {};
  const count = { told: 0 };
  hearRightAnswers(
    { registerTextStreamHandler: (topic, handler) => (handlers[topic] = handler) },
    tutor,
    () => (count.told += 1),
  );
  return {
    count,
    topics: Object.keys(handlers),
    /** One message on the topic: `text` as it arrives, from `identity`. */
    send: (text, identity = TUTOR) => handlers[TOPIC]({ readAll: async () => text }, { identity }),
  };
}

test("an answer the tutor says was found right is told once, and each answer on its own", async () => {
  const session = room();
  assert.deepEqual(session.topics, [TOPIC]);
  await session.send(JSON.stringify(RIGHT));
  assert.equal(session.count.told, 1);
  // The same message again (a tutor that sends it twice, or one that comes back): not again.
  await session.send(JSON.stringify(RIGHT));
  await session.send(JSON.stringify(RIGHT));
  assert.equal(session.count.told, 1);
  await session.send(JSON.stringify({ id: "right_000000000002" }));
  assert.equal(session.count.told, 2);
  // Another session is another room: its answers are its own.
  const next = room();
  await next.send(JSON.stringify(RIGHT));
  assert.equal(next.count.told, 1);
});

test("only the tutor is heard: nobody else in the room can make the page praise an answer", async () => {
  const session = room();
  for (const identity of ["child-7", "operator-x", "agent-other", ""]) {
    await session.send(JSON.stringify(RIGHT), identity);
  }
  assert.equal(session.count.told, 0);
  // Nor a message with no sender at all.
  const handlers = {};
  let told = 0;
  hearRightAnswers({ registerTextStreamHandler: (topic, handler) => (handlers[topic] = handler) }, (id) => id === TUTOR, () => (told += 1));
  await handlers[TOPIC]({ readAll: async () => JSON.stringify(RIGHT) }, undefined);
  assert.equal(told, 0);
  // A tutor that left, or a session that ended, while its message was read.
  let here = true;
  const leaving = room({ tutor: (identity) => here && identity === TUTOR });
  const reading = leaving.send(JSON.stringify(RIGHT));
  here = false;
  await reading;
  assert.equal(leaving.count.told, 0);
  // An id the page refused is not kept: the tutor's own message with it still counts.
  await session.send(JSON.stringify(RIGHT));
  assert.equal(session.count.told, 1);
});

test("what the page cannot read is skipped, and a wrong answer cannot be sent at all", async () => {
  const session = room();
  for (const text of ["", "right", "{", "null", "[]", "{}", '{"id":"short"}', '{"right":true}', JSON.stringify({ ...RIGHT, right: false })]) {
    await session.send(text);
  }
  // A stream that breaks while it is read.
  const handlers = {};
  let told = 0;
  hearRightAnswers({ registerTextStreamHandler: (topic, handler) => (handlers[topic] = handler) }, () => true, () => (told += 1));
  await handlers[TOPIC]({ readAll: async () => { throw new Error("cut"); } }, { identity: TUTOR });
  assert.equal(session.count.told + told, 0);
});

test("a long session keeps telling new answers, and keeps only so many ids", async () => {
  const session = room();
  const id = (n) => `right_${String(n).padStart(12, "0")}`;
  for (let n = 0; n < 400; n += 1) await session.send(JSON.stringify({ id: id(n) }));
  assert.equal(session.count.told, 400);
  // A recent one again is still known.
  await session.send(JSON.stringify({ id: id(399) }));
  assert.equal(session.count.told, 400);
});

// --- the page: the one function that plays the sound ---------------------------------------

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
 * The page's own soundRight, play, wellDone and synth, heard through
 * hearRightAnswers as join() wires them, with the session open and its sound
 * playing unless `sounds` says otherwise. `tell` is a message from the tutor.
 */
function page({ sounds = audio() } = {}) {
  const stage = { dataset: {} };
  const handlers = {};
  const session = runInNewContext(
    `let room = { canPlaybackAudio: true, registerTextStreamHandler: (topic, handler) => { handlers[topic] = handler; } };
    let connectionLost = false, talking = false, closingTurn = false;
    ${notes}
    ${["synth", "wellDone", "noted", "play", "soundRight"].map(source).join("\n")}
    hearRightAnswers(room, (identity) => identity === "tutor", soundRight);
    ({
      heldBack: (held) => { if (room) room.canPlaybackAudio = !held; },
      down: (lost) => { connectionLost = lost; },
      holding: (held) => { talking = held; },
      letGo: (closing) => { closingTurn = closing; },
      over: () => { room = null; },
    })`,
    { $: () => stage, sounds, mix: {}, hearRightAnswers, handlers },
  );
  let sent = 0;
  return {
    ...session,
    sounds,
    /** The tutor says an answer was found right: a new one, or the one with `id` again. */
    tell: (id = `right_${String((sent += 1)).padStart(12, "0")}`, identity = "tutor") =>
      handlers[TOPIC]({ readAll: async () => JSON.stringify({ id }) }, { identity }),
    played: () => stage.dataset.rightSounds,
  };
}

test("the sound plays when the tutor says an answer was found right: three notes going up, once", async () => {
  const session = page();
  assert.equal(session.sounds.started.length, 0);
  await session.tell("right_4f1c0b9a7d2e");
  // Each note is two oscillators (synth): six for the sound, and nothing else.
  assert.equal(session.sounds.started.length, 6);
  assert.equal(session.played(), "1");
  const pitches = [...new Set(session.sounds.started.map((tone) => tone.hz))];
  assert.equal(pitches.length, 3);
  assert.deepEqual(pitches, [...pitches].sort((a, b) => a - b), "going up");
  const times = session.sounds.started.map((tone) => tone.at);
  assert.ok(Math.max(...times) - Math.min(...times) < 0.3, "one after the other, at once");
  // The same answer told again: not again.
  await session.tell("right_4f1c0b9a7d2e");
  assert.equal(session.sounds.started.length, 6);
  // The next right answer has its own.
  await session.tell();
  assert.equal(session.sounds.started.length, 12);
  assert.equal(session.played(), "2");
});

test("nothing sounds for anyone but the tutor, nor for a message that is not the contract's", async () => {
  const session = page();
  await session.tell(undefined, "child-7");
  await session.tell("short");
  assert.equal(session.sounds.started.length, 0);
  assert.equal(session.played(), undefined);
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
    set(session);
    await session.tell("right_4f1c0b9a7d2e");
    assert.equal(session.sounds?.started.length ?? 0, 0, why);
    assert.equal(session.played(), undefined, why);
    // Once it can play again, the answer that passed is not praised late, even told again.
    session.heldBack(false);
    session.down(false);
    session.holding(false);
    session.letGo(false);
    if (session.sounds) session.sounds.state = "running";
    await session.tell("right_4f1c0b9a7d2e");
    assert.equal(session.sounds?.started.length ?? 0, 0, why);
  }
});

test("the sound follows the tutor's message alone: never its words, a card that moved on or a replayed board step", () => {
  // One caller, handed to the room's handler for the tutor's messages as the session joins.
  assert.equal(app.match(/\bsoundRight\b/g).length, 2, "its definition and the handler it is given to");
  assert.match(source("join"), /\n {2}hearRightAnswers\(connectedRoom, isTutor, soundRight\);\n/);
  // The same check of who speaks as a drawing gets: the tutor of this room, by its identity.
  assert.match(source("join"), /const isTutor = identity => room === connectedRoom &&\s*connectedRoom\.remoteParticipants\.get\(identity\)\?\.kind === ParticipantKind\.AGENT &&\s*\(!tutorIdentity \|\| identity === tutorIdentity\);/);
  for (const name of ["onTranscription", "displayVisual", "onChoices", "showStep", "showCard", "presentCard", "renderBoardFrame", "updateBoardPlayback", "setTutorState", "watchTutor"]) {
    assert.doesNotMatch(source(name), /soundRight|wellDone|rightAnswer/i, name);
  }
  // Its count goes with the session.
  assert.match(source("teardown"), /delete \$\("stage"\)\.dataset\.rightSounds;/);
});

test("a question that found the level, answered right, sounds smaller than a solved exercise", () => {
  const soft = source("noted");
  // Two of the same three notes, shorter, at half the level.
  assert.match(soft, /\[A5, E6\]\.forEach\(\(hz, i\) =>\s*synth\(t \+ i \* 0\.07, hz, 0\.1, /);
  assert.match(soft, /loud: 0\.06,/);
  assert.match(source("soundRight"), /light \? play\(noted\) : play\(wellDone\)/);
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
  assert.deepEqual([...app.matchAll(/\bplay\((\w+)\)/g)].map(([, name]) => name).sort(), ["goodbye", "hello", "hello", "noted", "tune", "wellDone"]);
  assert.doesNotMatch(app, /function (wrong|buzzer|tryAgain)\(/);
});
