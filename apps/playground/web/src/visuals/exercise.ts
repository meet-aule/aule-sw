// A statement to read: lines of text with stacked fractions, and the choices
// to answer it with when the tutor offers them.
import { exerciseChoices } from "../choices.ts";
import type { Visual } from "../board-types.ts";
import { blanks } from "./blanks.ts";
import { balance, digitSize, GREY, H, INK, inlineMath, lineBox, mathWidth, SPACE, STROKE, TYPE, W } from "./design.ts";
import { named } from "./reveal.ts";
import type { Frame } from "./types.ts";

const ROOM = W - 2 * SPACE.edge;
// The statement starts large and comes down to the smallest size that fits.
const LARGEST = 48;
// Choices are lettered as Khan Academy's Perseus letters a radio widget's: A, B,
// C, D, each in a circle, so a child can answer "la B" by voice.
const LETTERS = "ABCD";
// Between the statement and its choices, and between two rows of choices.
const APART = 0.9;
const BETWEEN = 0.35;

type Row = { raw: string; first: boolean };
type Choice = { letter: string; raw: string };
// How a size is drawn: fractions stacked, or as written when the board is too
// full for lines two numbers tall.
type Style = { size: number; stacked: boolean };

// Between two lines of the statement, and between the rows one long line wraps into.
const gapBefore = (row: Row, size: number) => (row.first ? 0.45 : 0.2) * size;

function height(rows: Row[], { size, stacked }: Style) {
  return rows.reduce((sum, row, i) => {
    const box = lineBox(row.raw, size, stacked);
    return sum + box.up + box.down + (i ? gapBefore(row, size) : 0);
  }, 0);
}

// The statement's lines wrapped at their spaces into balanced rows.
const wrapped = (lines: string[], { size, stacked }: Style) =>
  lines.flatMap((raw) => balance(raw, size, ROOM, (value, at) => mathWidth(value, at, stacked)).map((part, i) => ({ raw: part, first: i === 0 })));

/** Draws rows from `top`, each centred, and says where the last one ends. */
function stack(rows: Row[], { size, stacked }: Style, top: number) {
  let y = top;
  let out = "";
  rows.forEach((row, i) => {
    const box = lineBox(row.raw, size, stacked);
    y += (i ? gapBefore(row, size) : 0) + box.up;
    out += inlineMath(W / 2, Math.round(y * 10) / 10, row.raw, size, { stacked });
    y += box.down;
  });
  return { body: out, bottom: y };
}

/** How the choices sit: in one row, two columns or one column, the fewest rows that fit. */
function choiceGrid(choices: Choice[], { size, stacked }: Style) {
  const letter = digitSize(size);
  const radius = letter * 0.72;
  const lead = 2 * radius + 0.4 * size;
  const widest = Math.max(...choices.map((choice) => lead + mathWidth(choice.raw, size, stacked)));
  const columns = [choices.length, 2, 1].find((n) => n <= choices.length && n * widest + (n - 1) * size <= ROOM) ?? 1;
  const rows = Math.ceil(choices.length / columns);
  const row = Math.max(2 * radius, ...choices.map((choice) => {
    const box = lineBox(choice.raw, size, stacked);
    return box.up + box.down;
  }));
  return { letter, radius, lead, widest, columns, rows, row, fits: widest <= ROOM, height: rows * row + (rows - 1) * BETWEEN * size };
}

/** The choices from `top`, centred as a block, each its letter in a circle and its words after it. */
function drawChoices(choices: Choice[], style: Style, top: number) {
  const { size, stacked } = style;
  const grid = choiceGrid(choices, style);
  const gap = size;
  const cell = Math.min(grid.widest, (ROOM - (grid.columns - 1) * gap) / grid.columns);
  const left = (W - grid.columns * cell - (grid.columns - 1) * gap) / 2;
  // A grey rule sets the choices apart from the question.
  const rule = Math.round((top - (APART * size) / 2) * 10) / 10;
  let out = `<line x1="${Math.round(left)}" y1="${rule}" x2="${Math.round(W - left)}" y2="${rule}" stroke="${GREY}" stroke-width="${STROKE.thin}"/>`;
  choices.forEach((choice, i) => {
    const x = left + (i % grid.columns) * (cell + gap);
    const middle = top + Math.floor(i / grid.columns) * (grid.row + BETWEEN * size) + grid.row / 2;
    const cx = Math.round((x + grid.radius) * 10) / 10;
    const box = lineBox(choice.raw, size, stacked);
    out += `<circle cx="${cx}" cy="${Math.round(middle * 10) / 10}" r="${Math.round(grid.radius * 10) / 10}" fill="none" stroke="${INK}" stroke-width="${STROKE.thin}"/>` +
      `<text x="${cx}" y="${Math.round((middle + 0.35 * grid.letter) * 10) / 10}" font-size="${grid.letter}" font-weight="700" text-anchor="middle">${choice.letter}</text>` +
      inlineMath(x + grid.lead, Math.round((middle + (box.up - box.down) / 2) * 10) / 10, choice.raw, size, { anchor: "start", stacked });
  });
  return out;
}

/**
 * The statement and its choices at one size, the largest at which they fit the
 * board: fractions stacked from the largest size down to the floor, and if
 * even that is too full, written as they come.
 */
function fitting(lines: string[], choices: Choice[], room: number) {
  let last: Style = { size: TYPE.floor, stacked: false };
  for (const stacked of [true, false]) {
    for (let size = LARGEST; size >= TYPE.floor; size -= 1) {
      const style = { size, stacked };
      const rows = wrapped(lines, style);
      const grid = choices.length ? choiceGrid(choices, style) : null;
      const total = height(rows, style) + (grid ? APART * size + grid.height : 0);
      if ((!grid || grid.fits) && rows.every((row) => mathWidth(row.raw, size, stacked) <= ROOM) && total <= room) return style;
      last = style;
    }
  }
  return last;
}

/** On paper a plain question can lose the blank rows above and below it.
 * Use the same wrapping, fraction metrics and margins as the live drawing. */
export function printedHeight(v: Visual<"exercise">) {
  if (v.title || v.options || v.blanks) return H;
  const style = fitting(v.lines, [], H - 2 * SPACE.edge);
  return Math.min(H, Math.ceil(height(wrapped(v.lines, style), style)) + 2 * SPACE.edge);
}

export function exercise(v: Visual<"exercise">, frame: Frame) {
  if (v.blanks) return blanks(v, frame);
  const { top, language } = frame;
  // Printed and historical boards keep the choices on the board, as a block of
  // lettered choices apart from the question; «None of the above» last.
  const question = v.options && exerciseChoices(v, language);
  const lines = question ? question.lines : v.lines;
  const choices = question ? question.choices.options.map((raw, i) => ({ letter: LETTERS[i], raw })) : [];
  const room = H - SPACE.edge - top;
  const style = fitting(lines, choices, room);
  const rows = wrapped(lines, style);
  const grid = choices.length ? choiceGrid(choices, style) : null;
  const total = height(rows, style) + (grid ? APART * style.size + grid.height : 0);
  const drawn = stack(rows, style, top + Math.max(0, (room - total) / 2));
  // A plain exercise can be the only copy of the question on screen.
  if (!grid) return { body: drawn.body, description: named(v, language, [lines.join(" ")]) };
  return drawn.body + drawChoices(choices, style, drawn.bottom + APART * style.size);
}
