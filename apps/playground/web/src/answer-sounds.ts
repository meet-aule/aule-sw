// The sounds of answers (README, "Sounds"): what plays when the tutor says an
// answer was found right or is not right yet, and how a run of right answers
// climbs. Each sound is a score, notes in time, that app.ts plays with its own
// synth; nothing here touches the browser's audio, so the design is tested as
// data (test/answer-sounds.test.ts).
//
// They are earcons: short motifs of one family, told apart by contour,
// register, rhythm, timbre and loudness rather than learned one by one. Every
// note is on C major's pentatonic scale, which has no semitone and no tritone,
// so no two of its notes clash; C major is the relative major of the joining
// chime's A minor, so the session's sounds share their notes.

/** A synth's wave, as app.ts's synth() takes it. */
type Wave = "sine" | "square" | "sawtooth" | "triangle";

/** One note of a sound: when it starts after the sound does, its pitch and its length, in seconds, and how the synth plays it. */
export type Note = {
  at: number;
  hz: number;
  length: number;
  /** The level the note peaks at, before the page's limiter. */
  loud: number;
  /** How long it takes to rise to that level, in seconds: a softer onset is longer. */
  attack?: number;
  wave?: Wave;
  /** The detune of the synth's second oscillator, in cents: a little chorus. */
  spread?: number;
  /** Where the filter opens to at the note's start and closes back to by its end, in hertz. */
  open?: number;
  close?: number;
  q?: number;
  pan?: number;
  /** Past the echo: a note that must not ring into the next one. */
  dry?: boolean;
};

/** C major's pentatonic scale: its five notes, in semitones above C. */
export const PENTATONIC = [0, 2, 4, 7, 9];

/** The pitch of MIDI note `n`, in hertz (A4, 69, is 440). */
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** The note `degree` steps up the pentatonic scale from C5, in hertz: 0 is C5, 5 is C6, -1 is A4. */
export function pentatonic(degree: number) {
  const octave = Math.floor(degree / PENTATONIC.length);
  return midi(72 + 12 * octave + PENTATONIC[degree - octave * PENTATONIC.length]);
}

/** How many rungs a run of right answers climbs: from the sixth in a row it stays on the top one. */
export const RUNGS = 6;

/** The degree of the rung the `n`th right answer in a row reaches (1 is the first): G5, A5, C6, D6, E6, then G6. */
export const rung = (n: number) => 2 + Math.min(Math.max(1, n), RUNGS);

/** Whether the `n`th right answer in a row is a milestone: the third, the fifth and every fifth after it. */
export const milestone = (n: number) => n === 3 || (n >= 5 && n % 5 === 0);

// The voices. A soft bell for a right answer: a triangle wave whose filter
// opens bright and closes. A game's square for a milestone's run, with a pad, a
// sub bass and glints under its landing, as the joining chime has. A rounded,
// dark pluck for not yet, with no chorus and a slower onset: a "bloop".
const BELL = { wave: "triangle", spread: 4, open: 5000, close: 1500, q: 1 } as const;
const RUN = { wave: "square", spread: 6, open: 4000, close: 900, q: 4 } as const;
const PAD = { wave: "triangle", spread: 12, open: 2500, close: 800, q: 1 } as const;
const SUB = { wave: "sine", spread: 0, open: 600, close: 400, q: 0.7 } as const;
const GLINT = { wave: "square", spread: 0, open: 6000, close: 3000, q: 1 } as const;
const PLUCK = { wave: "triangle", spread: 0, open: 1800, close: 700, q: 0.7, attack: 0.02, dry: true } as const;

/**
 * A right answer, the `n`th in a row: do and mi, then the run's rung, short,
 * short and long, each louder than the last, under half a second. The two
 * first notes are the motif, a major third rising; the rung is one step of
 * the scale higher with each right answer in a row.
 */
export function wellDone(n: number): Note[] {
  return [
    { ...BELL, at: 0, hz: pentatonic(0), length: 0.12, loud: 0.09, pan: -0.25 },
    { ...BELL, at: 0.07, hz: pentatonic(2), length: 0.12, loud: 0.1 },
    { ...BELL, at: 0.14, hz: pentatonic(rung(n)), length: 0.28, loud: 0.12, pan: 0.25 },
  ];
}

/**
 * A question that found the level, answered right: mi and the rung only,
 * shorter and at half the level, so a solved exercise sounds bigger.
 */
export function noted(n: number): Note[] {
  return [
    { ...BELL, at: 0, hz: pentatonic(2), length: 0.08, loud: 0.05, close: 1200 },
    { ...BELL, at: 0.06, hz: pentatonic(rung(n)), length: 0.14, loud: 0.06, close: 1200 },
  ];
}

/**
 * A milestone of a run: the scale rushed up to the rung, bouncing left and
 * right, then a landing on it over the C major chord and a sub bass, with two
 * glints; under a second. From the fifth in a row the rush is longer and the
 * chord fuller.
 */
export function flourish(n: number): Note[] {
  const top = rung(n);
  const notes: Note[] = [];
  for (let degree = 0; degree < top; degree += 1) {
    notes.push({ ...RUN, at: degree * 0.04, hz: pentatonic(degree), length: 0.08, loud: 0.05, pan: degree % 2 ? 0.3 : -0.3 });
  }
  const land = top * 0.04 + 0.02;
  notes.push({ ...BELL, at: land, hz: pentatonic(top), length: 0.5, loud: 0.11 });
  for (const degree of n >= 5 ? [0, 2, 3, 5] : [0, 2, 3]) {
    notes.push({ ...PAD, at: land, hz: pentatonic(degree), length: 0.55, loud: 0.035 });
  }
  notes.push({ ...SUB, at: land, hz: pentatonic(-10), length: 0.45, loud: 0.12 });
  notes.push({ ...GLINT, at: land + 0.08, hz: pentatonic(8), length: 0.03, loud: 0.025, pan: 0.5 });
  notes.push({ ...GLINT, at: land + 0.15, hz: pentatonic(10), length: 0.03, loud: 0.025, pan: -0.5 });
  return notes;
}

/**
 * Not yet: la falling a whole step to sol, below a right answer's motif, and
 * softer, darker, dry and shorter than any right answer. It ends on sol, the
 * open note a half cadence rests on, so it sounds unfinished: there is more to
 * come. No buzzer, no clash, no minor key and no drooping slide.
 */
export function notYet(): Note[] {
  return [
    { ...PLUCK, at: 0, hz: pentatonic(-1), length: 0.08, loud: 0.05 },
    { ...PLUCK, at: 0.075, hz: pentatonic(-2), length: 0.12, loud: 0.045 },
  ];
}

/** What the `n`th right answer in a row plays: a light one is always noted; a milestone, its flourish. */
export function rightSound(n: number, light: boolean): Note[] {
  if (light) return noted(n);
  return milestone(n) ? flourish(n) : wellDone(n);
}
