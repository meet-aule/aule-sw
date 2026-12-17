// The sounds of answers (README, "Sounds"; web/src/answer-sounds.ts): first as
// data, the notes each sound is made of, against the rules the README gives
// them; then as the page plays them (support/sound-page.ts), for the tutor's
// right answers and answers not right yet: a run that climbs and starts again,
// the guards a right answer's sound has, and silence in a first meeting.
import assert from "node:assert/strict";
import { test } from "node:test";

import { PENTATONIC, RUNGS, flourish, milestone, notYet, noted, pentatonic, rightSound, rung, wellDone, type Note } from "../web/src/answer-sounds.ts";
import { pageScript } from "./support/page-code.ts";
import { audio, page, pageWithAudio, type Tone } from "./support/sound-page.ts";

const app = await pageScript("app.ts");

/** The MIDI number of a pitch, and whether the pitch is exactly that note's. */
const midiOf = (hz: number) => Math.round(69 + 12 * Math.log2(hz / 440));
const inTune = (hz: number) => Math.abs(hz / (440 * 2 ** ((midiOf(hz) - 69) / 12)) - 1) < 1e-9;

/** From the first note's start to the last one's end, in seconds. */
const span = (notes: Note[]) => Math.max(...notes.map((note) => note.at + note.length)) - Math.min(...notes.map((note) => note.at));
const peak = (notes: Note[]) => Math.max(...notes.map((note) => note.loud));
/** The highest pitch of a sound: a run's rung. */
const top = (notes: { hz: number }[]) => Math.max(...notes.map((note) => note.hz));

// Every sound a right answer can make, up to twenty in a row, light or not.
const RUNS = Array.from({ length: 20 }, (_, i) => i + 1);
const RIGHTS = RUNS.flatMap((n) => [rightSound(n, false), rightSound(n, true)]);

// --- the design, as data -------------------------------------------------------------------

test("every note is on C major's pentatonic scale, in tune: no two of them clash", () => {
  assert.deepEqual(PENTATONIC, [0, 2, 4, 7, 9]);
  // No two notes of the scale a semitone or a tritone apart, in any octave.
  for (const a of PENTATONIC) for (const b of PENTATONIC) assert.ok(![1, 6, 11].includes((((a - b) % 12) + 12) % 12), `${a} ${b}`);
  for (const notes of [...RIGHTS, notYet()]) {
    for (const note of notes) {
      assert.ok(inTune(note.hz), String(note.hz));
      assert.ok(PENTATONIC.includes(((midiOf(note.hz) % 12) + 12) % 12), String(note.hz));
    }
  }
  assert.equal(midiOf(pentatonic(0)), 72, "C5");
  assert.equal(midiOf(pentatonic(5)), 84, "C6");
  assert.equal(midiOf(pentatonic(-1)), 69, "A4");
});

test("a run of right answers climbs the scale one step at a time to its top rung, light ones too", () => {
  const rungs = RUNS.map((n) => midiOf(pentatonic(rung(n))));
  // G5, A5, C6, D6, E6, G6: each the next note of the scale, then the top one stays.
  assert.deepEqual(rungs.slice(0, RUNGS), [79, 81, 84, 86, 88, 91]);
  assert.ok(rungs.slice(RUNGS).every((midi) => midi === 91), "capped");
  for (const n of RUNS) {
    // A right answer and a light one reach the same rung, as their highest note.
    assert.equal(top(wellDone(n)), pentatonic(rung(n)));
    assert.equal(top(noted(n)), pentatonic(rung(n)));
  }
});

test("a right answer is a motif that rises to its loudest, longest note, in under half a second", () => {
  for (const n of RUNS) {
    const notes = wellDone(n);
    assert.equal(notes.length, 3);
    // Do and mi, a major third rising: the motif every right answer starts with.
    assert.deepEqual(notes.slice(0, 2).map((note) => midiOf(note.hz)), [72, 76]);
    const pitches = notes.map((note) => note.hz);
    assert.deepEqual(pitches, [...pitches].sort((a, b) => a - b), "rising");
    const last = notes[notes.length - 1];
    assert.ok(notes.every((note) => note.length <= last.length && note.loud <= last.loud), "the arrival is the accent");
    assert.ok(span(notes) < 0.5, "short");
    assert.ok(notes.every((note) => note.wave === "triangle" && !note.dry), "a soft bell, in the echo");
  }
});

test("the third, the fifth and every fifth right answer in a row is a milestone, with a bigger flourish", () => {
  assert.deepEqual(RUNS.filter(milestone), [3, 5, 10, 15, 20]);
  for (const n of RUNS) {
    const sound = rightSound(n, false);
    assert.deepEqual(sound, milestone(n) ? flourish(n) : wellDone(n), String(n));
    // A light one, a question that found the level, never flourishes.
    assert.deepEqual(rightSound(n, true), noted(n), String(n));
  }
  for (const n of [3, 5, 10]) {
    const notes = flourish(n);
    // Rushed up the scale, then landed on the rung, the loudest note but the sub bass, over C major.
    const landing = notes.find((note) => note.wave === "triangle" && note.hz === pentatonic(rung(n)));
    assert.ok(landing, String(n));
    assert.equal(landing.loud, peak(notes.filter((note) => note.wave !== "sine")), String(n));
    const chord = new Set(notes.filter((note) => note.wave === "triangle").map((note) => midiOf(note.hz) % 12));
    for (const tone of [0, 4, 7]) assert.ok(chord.has(tone), `${n}: C, E and G`);
    const run = notes.filter((note) => note.wave === "square" && note.length > 0.05).map((note) => note.hz);
    assert.deepEqual(run, [...run].sort((a, b) => a - b), "the rush goes up");
    assert.ok(span(notes) > span(wellDone(n)) && span(notes) < 1.2, "bigger, and still short");
  }
  assert.ok(span(flourish(5)) > span(flourish(3)) && flourish(5).length > flourish(3).length, "the fifth is bigger");
});

test("a light right answer sounds smaller than a solved exercise at the same step", () => {
  for (const n of RUNS) {
    const solved = wellDone(n);
    const light = noted(n);
    assert.ok(new Set(light.map((note) => note.hz)).size < new Set(solved.map((note) => note.hz)).size);
    assert.ok(span(light) < span(solved) && peak(light) < peak(solved));
  }
});

test("not yet is a whole step falling to sol: lower, softer, shorter and duller than any right answer, and never harsh", () => {
  const notes = notYet();
  const [first, second] = notes;
  assert.equal(notes.length, 2);
  // La to sol: a falling major second, both on the scale; no minor third, no semitone, no tritone.
  assert.deepEqual([midiOf(first.hz), midiOf(second.hz)], [69, 67]);
  assert.ok(second.at > first.at);
  for (const right of RUNS.flatMap((n) => [wellDone(n), noted(n)])) {
    // Below a right answer's motif, quieter and shorter than even a light one.
    assert.ok(top(notes) < Math.min(...right.map((note) => note.hz)));
    assert.ok(peak(notes) < peak(right));
    assert.ok(span(notes) < span(right));
  }
  for (const right of RIGHTS) assert.ok(peak(notes) < peak(right) && span(notes) < span(right));
  for (const note of notes) {
    // A rounded pluck: no buzzer's square or saw, no chorus, a dark filter, a softer onset, no
    // drooping slide, and past the echo so the two notes never ring together.
    assert.equal(note.wave, "triangle");
    assert.equal(note.spread, 0);
    assert.ok((note.open ?? 3000) <= 2000);
    assert.ok((note.attack ?? 0.008) >= 0.02);
    assert.equal((note as { slide?: number }).slide, undefined);
    assert.equal(note.dry, true);
  }
});

test("no sound is louder than a right answer's peak as it was measured, and only a milestone is longer than 0.6 s", () => {
  for (const notes of [...RIGHTS, notYet()]) assert.ok(peak(notes) <= 0.12);
  for (const n of RUNS) {
    assert.ok(span(noted(n)) < 0.6 && span(wellDone(n)) < 0.6);
    if (milestone(n)) assert.ok(span(flourish(n)) < 1.2);
  }
  assert.ok(span(notYet()) < 0.6);
});

// --- the page, playing them -----------------------------------------------------------------

/** The tutor tells of an answer (right, light or not yet): the oscillators that started for it. */
async function told(session: ReturnType<typeof page>, kind: "right" | "light" | "not yet") {
  const from = session.sounds.started.length;
  if (kind === "not yet") await session.notYet();
  else await session.tell(undefined, "tutor", kind === "light");
  return session.sounds.started.slice(from);
}
/** The rung a right answer reached: its highest bell, above a milestone's pad and under its glints. */
const rungOf = (tones: Tone[]) => top(tones.filter((tone) => tone.wave === "triangle"));
/** The distinct pitches of notes or tones, low to high. */
const hzOf = (items: { hz: number }[]) => [...new Set(items.map((item) => item.hz))].sort((a, b) => a - b);

test("each right answer in a row climbs a step, a milestone flourishes, and an answer not right yet starts the run again", async () => {
  const session = page();
  const tops: number[] = [];
  for (let n = 1; n <= 5; n += 1) {
    const tones = await told(session, "right");
    tops.push(rungOf(tones));
    // Played as the design has it: the same pitches, each note two oscillators.
    assert.deepEqual(hzOf(tones), hzOf(rightSound(n, false)));
    assert.equal(tones.length, 2 * rightSound(n, false).length);
    assert.equal(session.streak(), n);
  }
  assert.deepEqual(tops.map(midiOf), [79, 81, 84, 86, 88], "G5, A5, C6, D6, E6");
  assert.equal(session.played(), "5");
  // Not yet: its own sound, and the run starts again at the first rung.
  const wrong = await told(session, "not yet");
  assert.deepEqual(wrong.map((tone) => midiOf(tone.hz)), [69, 69, 67, 67]);
  assert.equal(session.streak(), 0);
  assert.equal(session.notYetPlayed(), "1");
  assert.equal(midiOf(rungOf(await told(session, "right"))), 79, "back to G5");
  assert.equal(session.streak(), 1);
  // A light one climbs the same ladder, softly, and never flourishes.
  assert.equal(midiOf(rungOf(await told(session, "light"))), 81);
  const third = await told(session, "light");
  assert.equal(midiOf(rungOf(third)), 84);
  assert.equal(third.length, 2 * noted(3).length, "no flourish for a question that found the level");
  assert.equal(session.played(), "8");
});

test("not yet plays at once, dry, below and softer than a right answer, and is counted on its own", async () => {
  const session = page();
  const right = await told(session, "right");
  const rightLevels = session.sounds.levels.length;
  const wrong = await told(session, "not yet");
  // Within 100 ms of the tutor's message, both of them (the stand-in's clock is at 10 s).
  for (const tones of [right, wrong]) assert.ok(Math.min(...tones.map((tone) => tone.at)) - 10 <= 0.1);
  assert.ok(right.every((tone) => tone.out === "mix"), "a right answer rings in the echo");
  assert.ok(wrong.every((tone) => tone.out === "dry"), "not yet goes past it");
  assert.ok(top(wrong) < Math.min(...right.map((tone) => tone.hz)));
  assert.ok(Math.max(...session.sounds.levels.slice(rightLevels)) < Math.max(...session.sounds.levels.slice(0, rightLevels)));
  // A slower, softer onset than a right answer's.
  const [solved, wrongly] = [session.sounds.rises.slice(0, 3), session.sounds.rises.slice(3)];
  assert.equal(wrongly.length, 2);
  assert.ok(wrongly.every((rise) => rise > 0.015) && solved.every((rise) => rise < 0.01));
  assert.equal(session.played(), "1");
  assert.equal(session.notYetPlayed(), "1");
  // The same answer told again: not again; the next one has its own.
  await session.notYet("not_yet_000000000099");
  await session.notYet("not_yet_000000000099");
  assert.equal(session.notYetPlayed(), "2");
});

test("not yet is left out where a right answer's sound would be, and is never played late; the run still starts again", async () => {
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
    await session.tell("right_000000000001");
    await session.tell("right_000000000002");
    const before = session.sounds?.started.length ?? 0;
    set(session);
    await session.notYet("not_yet_000000000001");
    assert.equal(session.sounds?.started.length ?? 0, before, why);
    assert.equal(session.notYetPlayed(), undefined, why);
    session.heldBack(false);
    session.down(false);
    session.holding(false);
    session.letGo(false);
    if (session.sounds) session.sounds.state = "running";
    await session.notYet("not_yet_000000000001");
    assert.equal(session.sounds?.started.length ?? 0, before, `${why}: not late`);
    // Unheard, the answer was still wrong (a session that is over has no run to keep).
    if (why !== "the session is over") assert.equal(session.streak(), 0, why);
  }
});

test("a first meeting plays no answer sound, right or not yet, once its steps say it is one", async () => {
  for (const stage of ["rapport", "t1", "ready", "t2", "finished", "declined"]) {
    const session = page();
    await session.step(stage);
    await session.tell();
    await session.tell(undefined, "tutor", true);
    await session.notYet();
    assert.equal(session.sounds.started.length, 0, stage);
    assert.equal(session.played(), undefined, stage);
    assert.equal(session.notYetPlayed(), undefined, stage);
    assert.equal(session.streak(), 0, `${stage}: no run either`);
  }
  // A lesson's stages are not a meeting's: there they sound.
  for (const stage of ["etapa2:3:1", "tarea", ""]) {
    const session = page();
    await session.step(stage);
    await session.tell();
    await session.notYet();
    assert.equal(session.played(), "1", stage);
    assert.equal(session.notYetPlayed(), "1", stage);
  }
  // And a meeting stays one for the rest of its session, whatever a later step says.
  const meeting = page();
  await meeting.step("t2");
  await meeting.step("");
  await meeting.tell();
  assert.equal(meeting.played(), undefined);
});

test("not yet follows the tutor's message alone: never its words, a card or a board step", () => {
  // Source check kept, as for a right answer (right-answer.test.ts): a child hears not yet only for
  // an answer code checked (the tutor's message, through hearNotYet), never from words, a card or a
  // board step; a caller that is not there cannot be run, so only the source shows there is none.
  assert.equal((app.match(/\bsoundNotYet\b/g) ?? []).length, 2, "its definition and the handler it is given to");
  assert.match(app, /hearNotYet\([^)]*\bsoundNotYet\)/);
});
