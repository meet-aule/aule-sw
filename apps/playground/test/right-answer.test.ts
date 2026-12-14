// The sound of a right answer: the tutor's message that an answer was checked
// and found right (contracts/right-answer, web/src/right-answer.ts), and the
// page's own functions that play its sound, run against a stand-in for the
// browser's audio that counts what sounds.
import assert from "node:assert/strict";
import { functionSource, pageScript } from "./support/page-code.ts";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { TOPIC, hearRightAnswers, rightAnswerOf } from "../web/src/right-answer.ts";

const app = await pageScript("app.ts");
const contract = new URL("../../../contracts/right-answer/", import.meta.url);
const schema = JSON.parse(readFileSync(new URL("right-answer.v1.schema.json", contract), "utf8"));
const examples = readdirSync(new URL("examples/", contract)).map((file) =>
  JSON.parse(readFileSync(new URL(`examples/${file}`, contract), "utf8")),
);
const RIGHT = examples[0];

const source = (name: string) => functionSource(app, name);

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

type Handler = (reader: { readAll(): Promise<string> }, participant?: { identity: string }) => Promise<void>;

// The synthetic streams supply just readAll and the sender. One case deliberately omits the sender.
function streams() {
  const handlers: Record<string, Handler> = {};
  const room: Parameters<typeof hearRightAnswers>[0] = {
    registerTextStreamHandler(topic, handler) {
      handlers[topic] = handler as Handler;
    },
  };
  return { handlers, room };
}

/** A room whose one topic handler can be sent messages; `told` counts the answers found right. */
function room({ tutor = (identity: string): boolean => identity === TUTOR } = {}) {
  const { handlers, room: receiver } = streams();
  const count = { told: 0 };
  hearRightAnswers(
    receiver,
    tutor,
    () => (count.told += 1),
  );
  return {
    count,
    topics: Object.keys(handlers),
    /** One message on the topic: `text` as it arrives, from `identity`. */
    send: (text: string, identity = TUTOR) => handlers[TOPIC]({ readAll: async () => text }, { identity }),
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
  const { handlers, room: receiver } = streams();
  let told = 0;
  hearRightAnswers(receiver, (id) => id === TUTOR, () => (told += 1));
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
  const { handlers, room: receiver } = streams();
  let told = 0;
  hearRightAnswers(receiver, () => true, () => (told += 1));
  await handlers[TOPIC]({ readAll: async () => { throw new Error("cut"); } }, { identity: TUTOR });
  assert.equal(session.count.told + told, 0);
});

test("a long session keeps telling new answers, and keeps only so many ids", async () => {
  const session = room();
  const id = (n: number) => `right_${String(n).padStart(12, "0")}`;
  for (let n = 0; n < 400; n += 1) await session.send(JSON.stringify({ id: id(n) }));
  assert.equal(session.count.told, 400);
  // A recent one again is still known.
  await session.send(JSON.stringify({ id: id(399) }));
  assert.equal(session.count.told, 400);
});

// --- the page: the one function that plays the sound ---------------------------------------

type Tone = { wave: string; hz: number; at: number; until: number };

/** A stand-in for the browser's audio: every oscillator that was started, with its pitch and when. */
function audio(state = "running") {
  const started: Tone[] = [];
  // Every level a note's gain rises or falls to: its loudest is the note's peak.
  const levels: number[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime(_value: number) {} });
  const node = () => ({ connect: (next: unknown) => next, frequency: param(), Q: param(), gain: param(), pan: param() });
  return {
    started,
    levels,
    // Asked to resume, the context stays as it is until the browser lets it run (a promise, later).
    resume: async () => undefined,
    state,
    currentTime: 10,
    createBiquadFilter: node,
    createGain() {
      const level = node();
      level.gain.exponentialRampToValueAtTime = (value) => levels.push(value);
      return level;
    },
    createStereoPanner: node,
    createOscillator() {
      let hz = 0;
      let played: Tone | undefined;
      return {
        type: "",
        detune: param(),
        connect() {},
        frequency: { setValueAtTime(value: number) { hz = value; }, exponentialRampToValueAtTime() {} },
        start(at: number) {
          played = { wave: this.type, hz, at, until: at };
          started.push(played);
        },
        stop(at: number) { if (played) played.until = at; },
      };
    },
  };
}

const page = () => pageWithAudio(audio());

const notes = app.match(/\nconst A2 = [^\n]*;/)?.[0];
assert.ok(notes, "the notes");

/**
 * The page's own soundRight, play, wellDone and synth, heard through
 * hearRightAnswers as join() wires them, with the session open and its sound
 * playing unless `sounds` says otherwise. `tell` is a message from the tutor.
 */
function pageWithAudio<T extends ReturnType<typeof audio> | null>(sounds: T) {
  const stage = { dataset: {} as { rightSounds?: string } };
  const handlers: Record<string, Handler> = {};
  const session: {
    heldBack(held: boolean): void;
    down(lost: boolean): void;
    holding(held: boolean): void;
    letGo(closing: boolean): void;
    over(): void;
  } = runInNewContext(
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
    tell: (id = `right_${String((sent += 1)).padStart(12, "0")}`, identity = "tutor", light = false) =>
      handlers[TOPIC]({ readAll: async () => JSON.stringify(light ? { id, light } : { id }) }, { identity }),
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
  type Session = ReturnType<typeof pageWithAudio>;
  const silent: [string, () => Session, (session: Session) => void][] = [
    ["no audio in this browser", () => pageWithAudio(null), () => {}],
    ["an audio context that is not running", () => pageWithAudio(audio("suspended")), () => {}],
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
  // Source check kept: a child hears praise only for an answer the platform checked (the tutor's
  // message, through hearRightAnswers), never from words, a card or a board step; a caller that is
  // not there cannot be run, so only the source shows there is none.
  assert.equal((app.match(/\bsoundRight\b/g) ?? []).length, 2, "its definition and the handler it is given to");
  assert.match(app, /hearRightAnswers\([^)]*\bsoundRight\)/);
});

test("the tutor heard is the agent of this room, and only the session's own once it is known", () => {
  const isTutorSource = source("join").match(/\n\s*const isTutor = [^;]*;/)?.[0];
  assert.ok(isTutorSource, "join's isTutor");
  const connectedRoom = { remoteParticipants: new Map([["agent-1", { kind: 4 }], ["agent-2", { kind: 4 }], ["child-7", { kind: 0 }]]) };
  const state = { connectedRoom, room: connectedRoom as typeof connectedRoom | null, tutorIdentity: null as string | null, ParticipantKind: { AGENT: 4 } };
  const isTutor = runInNewContext(`${isTutorSource}\nisTutor`, state);
  assert.equal(isTutor("agent-1"), true);
  assert.equal(isTutor("child-7"), false, "a person in the room is not the tutor");
  assert.equal(isTutor("nobody"), false);
  state.tutorIdentity = "agent-1";
  assert.equal(isTutor("agent-1"), true);
  assert.equal(isTutor("agent-2"), false, "another agent is not this session's tutor");
  state.room = null;
  assert.equal(isTutor("agent-1"), false, "a room the page left is heard no more");
});

test("the count of answers praised, and the meter on the tutor's voice, go with the session", () => {
  const stage = { dataset: { rightSounds: "3" } };
  const released = { voice: 0 };
  const elements = new Map<string, { dataset: Record<string, string>; hidden?: boolean; disabled?: boolean; replaceChildren?(): void }>([["stage", stage]]);
  const state = {
    $: (id: string) => {
      if (!elements.has(id)) elements.set(id, { hidden: false, disabled: false, dataset: {}, replaceChildren() {} });
      return elements.get(id);
    },
    room: { disconnect() {} }, progressiveBoard: null, turnGeneration: 0, connectionLost: false, closingTurn: false,
    play() {}, goodbye() {}, clock: 0, tutorTimer: 0, aimTimer: 0, aimNoteTimer: 0, clearInterval() {}, clearTimeout() {},
    tutorGone: { stop() {} }, stopSteps() {}, stopTalkMeter() {}, stopCoach() {}, writeWords() {}, showTalk() {},
    forgetVoice: () => (released.voice += 1), showStage() {}, forgetWords() {}, releaseMicrophone() {}, homework: { reset() {} }, homeworkReady: false,
    tutorIdentity: "agent-1", tutorCame: true, tutorLate: false, photos: false, uploads: false, showing: false,
    aiming: false, aimTrack: null, sent: null, tutorReady: true, manualTurns: false, talking: false,
    boardShows: null, lastExercise: null, sessionId: "s1", tutorVoiceCame: true, link: null,
  };
  assert.equal(runInNewContext(`${source("teardown")}\nteardown()`, state), true);
  assert.equal(stage.dataset.rightSounds, undefined);
  assert.equal(released.voice, 1, "the face's voice meter stops (face.test.ts)");
  assert.equal(state.room, null);
});

/** The span of what sounded, from the first note's start to the last one's end, in seconds. */
const span = (tones: Tone[]) => Math.max(...tones.map((tone) => tone.until)) - Math.min(...tones.map((tone) => tone.at));

test("a question that found the level, answered right, sounds smaller than a solved exercise", async () => {
  const solved = page();
  await solved.tell("right_000000000001");
  const found = page();
  await found.tell("right_000000000002", "tutor", true);
  // Praised as any right answer, with fewer notes, shorter and softer.
  assert.equal(found.played(), "1");
  const pitches = (session: ReturnType<typeof page>) => new Set(session.sounds.started.map((tone) => tone.hz)).size;
  assert.ok(pitches(found) > 0 && pitches(found) < pitches(solved));
  assert.ok(span(found.sounds.started) < span(solved.sounds.started));
  assert.ok(Math.max(...found.sounds.levels) < Math.max(...solved.sounds.levels));
});

test("the sound is the page's own synth, short and soft, and there is none for a wrong answer", async () => {
  // Played through a stand-in that has oscillators and nothing else: a tune that needed a file, a
  // buffer or a request would not sound at all.
  const session = page();
  await session.tell();
  assert.equal(session.sounds.started.length, 6);
  assert.ok(span(session.sounds.started) < 0.5, "under half a second");
  // Its level as it was measured, rendered through the page's own graph: about 6 dB under the
  // joining chime at its peak. A louder one is measured again before this is raised.
  assert.ok(Math.max(...session.sounds.levels) <= 0.12);
  // A wrong answer has no sound: the tutor's message cannot say one ("there is no way to tell the
  // page of a wrong answer", above), and soundRight is the page's only answer sound (above).
});
