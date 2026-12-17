// The page's own answer sounds, run with node:vm against a stand-in for the
// browser's audio that records what would sound: each oscillator with its
// pitch, wave and times and where its note goes (the echo's mix, or past it),
// and each note's level and how long it takes to rise. The tutor's messages
// reach them through hearRightAnswers and hearNotYet, as join() wires them, and
// the session's steps through showStep. For right-answer.test.ts and
// answer-sounds.test.ts.
import { runInNewContext } from "node:vm";

import { notYet, rightSound } from "../../web/src/answer-sounds.ts";
import { TOPIC as NOT_YET, hearNotYet } from "../../web/src/not-yet.ts";
import { TOPIC as RIGHT, hearRightAnswers } from "../../web/src/right-answer.ts";
import { functionsSource, pageScript, statementSource } from "./page-code.ts";

const app = await pageScript("app.ts");

export type Tone = { wave: string; hz: number; at: number; until: number; out: string };

type Handler = (reader: { readAll(): Promise<string> }, participant?: { identity: string }) => Promise<void>;

/** A stand-in for the browser's audio: every oscillator that was started, with its pitch and when, and each note's level. */
export function audio(state = "running") {
  const started: Tone[] = [];
  // Every level a note's gain rises or falls to: its loudest is the note's peak.
  const levels: number[] = [];
  // How long each note takes to rise to its peak, in seconds.
  const rises: number[] = [];
  // Where the note being made goes: what its panner was connected to.
  let out = "";
  const param = () => ({ value: 0, setValueAtTime(_value: number, _at: number) {}, exponentialRampToValueAtTime(_value: number, _at: number) {} });
  const node = () => ({ connect: (next: unknown) => next, frequency: param(), Q: param(), gain: param(), pan: param() });
  return {
    started,
    levels,
    rises,
    // Asked to resume, the context stays as it is until the browser lets it run (a promise, later).
    resume: async () => undefined,
    state,
    currentTime: 10,
    createBiquadFilter: node,
    createGain() {
      const level = node();
      let from = 0;
      let risen = false;
      level.gain.setValueAtTime = (_value: number, at: number) => {
        from = at;
        risen = false;
      };
      level.gain.exponentialRampToValueAtTime = (value: number, at: number) => {
        levels.push(value);
        if (!risen) rises.push(at - from);
        risen = true;
      };
      return level;
    },
    createStereoPanner() {
      return {
        ...node(),
        connect: (next: { name?: string }) => {
          out = next.name ?? "";
          return next;
        },
      };
    },
    createOscillator() {
      let hz = 0;
      let played: Tone | undefined;
      return {
        type: "",
        detune: param(),
        connect() {},
        frequency: { setValueAtTime(value: number) { hz = value; }, exponentialRampToValueAtTime() {} },
        start(at: number) {
          played = { wave: this.type, hz, at, until: at, out };
          started.push(played);
        },
        stop(at: number) { if (played) played.until = at; },
      };
    },
  };
}

export type Audio = ReturnType<typeof audio>;

/**
 * The page's own soundRight, soundNotYet and what they play with (synth,
 * perform, play), and its showStep, with the session open and its sound
 * playing unless `sounds` says otherwise. `tell` is a right answer from the
 * tutor, light with `light`; `notYet` a wrong one; `step` a look at the
 * session's step, at its `stage`.
 */
export function pageWithAudio<T extends Audio | null>(sounds: T) {
  const stage = { dataset: {} as { rightSounds?: string; notYetSounds?: string } };
  const handlers: Record<string, Handler> = {};
  const session: {
    heldBack(held: boolean): void;
    down(lost: boolean): void;
    holding(held: boolean): void;
    letGo(closing: boolean): void;
    over(): void;
    step(stage: string): Promise<void>;
    streak(): number;
  } = runInNewContext(
    `let room = { canPlaybackAudio: true, registerTextStreamHandler: (topic, handler) => { handlers[topic] = handler; } };
    let connectionLost = false, talking = false, closingTurn = false;
    let answerStreak = 0, firstMeeting = false;
    let sessionId = "s1", stepAsked = 0, stepShown = 0;
    ${statementSource(app, "const FIRST_MEETING = ")}
    function showRoute() {}
    function showCard() {}
    function restoreChoices() {}
    ${functionsSource(app, ["synth", "perform", "play", "answerSounds", "countSound", "soundRight", "soundNotYet", "showLandscape", "showStep"])}
    hearRightAnswers(room, (identity) => identity === "tutor", soundRight);
    hearNotYet(room, (identity) => identity === "tutor", soundNotYet);
    ({
      heldBack: (held) => { if (room) room.canPlaybackAudio = !held; },
      down: (lost) => { connectionLost = lost; },
      holding: (held) => { talking = held; },
      letGo: (closing) => { closingTurn = closing; },
      over: () => { room = null; },
      step: (stage) => showStep("s1", { stage, route: [], card: null }),
      streak: () => answerStreak,
    })`,
    {
      $: () => stage, sounds, mix: { name: "mix" }, dry: { name: "dry" },
      hearRightAnswers, hearNotYet, rightSound, notYet, handlers,
    },
  );
  let sent = 0;
  const next = (kind: string) => `${kind}_${String((sent += 1)).padStart(12, "0")}`;
  return {
    ...session,
    sounds,
    /** The tutor says an answer was found right: a new one, or the one with `id` again. */
    tell: (id = next("right"), identity = "tutor", light = false) =>
      handlers[RIGHT]({ readAll: async () => JSON.stringify(light ? { id, light } : { id }) }, { identity }),
    /** The tutor says an answer is not right yet. */
    notYet: (id = next("not_yet"), identity = "tutor") =>
      handlers[NOT_YET]({ readAll: async () => JSON.stringify({ id }) }, { identity }),
    played: () => stage.dataset.rightSounds,
    notYetPlayed: () => stage.dataset.notYetSounds,
  };
}

/** A session whose sound plays. */
export const page = () => pageWithAudio(audio());
