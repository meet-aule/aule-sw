// A statement to read: lines of text with stacked fractions, and the choices
// to answer it with when the tutor offers them.
import { exerciseChoices } from "../choices.ts";
import type { Visual } from "../board-types.ts";
import { blanks } from "./blanks.ts";
import { balance, H, inlineMath, lineBox, mathWidth, SPACE, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

const ROOM = W - 2 * SPACE.edge;
// The statement starts large and comes down to the smallest size that fits.
const LARGEST = 48;

type Row = { raw: string; first: boolean };

// Between two lines of the statement, and between the rows one long line wraps into.
const gapBefore = (row: Row, size: number) => (row.first ? 0.45 : 0.2) * size;

function height(rows: Row[], size: number) {
  return rows.reduce((sum, row, i) => {
    const box = lineBox(row.raw, size);
    return sum + box.up + box.down + (i ? gapBefore(row, size) : 0);
  }, 0);
}

/**
 * The statement's lines at one size, the largest at which they fit the board,
 * wrapped at their spaces: one size for every line, so the statement reads as
 * one block, and stacked fractions measured with the words around them.
 */
export function statement(lines: string[], room: number) {
  let rows: Row[] = [];
  for (let size = LARGEST; size >= TYPE.floor; size -= 1) {
    rows = lines.flatMap((raw) => balance(raw, size, ROOM, mathWidth).map((part, i) => ({ raw: part, first: i === 0 })));
    if (rows.every((row) => mathWidth(row.raw, size) <= ROOM) && height(rows, size) <= room) return { size, rows };
  }
  return { size: TYPE.floor, rows };
}

/** Draws rows from `top`, each centred, and says where the last one ends. */
export function stack(rows: Row[], size: number, top: number) {
  let y = top;
  let out = "";
  rows.forEach((row, i) => {
    const box = lineBox(row.raw, size);
    y += (i ? gapBefore(row, size) : 0) + box.up;
    out += inlineMath(W / 2, Math.round(y * 10) / 10, row.raw, size);
    y += box.down;
  });
  return { body: out, bottom: y };
}

export function exercise(v: Visual<"exercise">, frame: Frame) {
  if (v.blanks) return blanks(v, frame);
  const { top, language } = frame;
  // Printed and historical boards keep the choices as readable text.
  const question = v.options && exerciseChoices(v, language);
  const lines = question ? [...question.lines, ...question.choices.options] : v.lines;
  const room = H - SPACE.edge - top;
  const { size, rows } = statement(lines, room);
  return stack(rows, size, top + Math.max(0, (room - height(rows, size)) / 2)).body;
}
