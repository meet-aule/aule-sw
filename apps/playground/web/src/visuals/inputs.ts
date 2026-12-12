// The drawings a student writes an answer into, as Khan Academy's Perseus
// numeric input, expression and matrix widgets: the question, then a line
// with the text before the answer, the empty box (or a matrix of boxes) and
// the text after it. This is what every screen draws, the device's e-ink
// panel too, where the child answers by voice; on the live board the box is
// filled by the widget that takes the answer (widgets/), found by its
// `data-input` mark.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, H, INK, inlineMath, runWidth, runs, W } from "./design.ts";
import type { Frame } from "./types.ts";

// The box for a number Perseus calls normal or small, and the wider one an
// expression needs; all as tall as a large line of text.
const BOX = { normal: 240, small: 150, expression: 380 } as const;
const BOX_HEIGHT = 64;
// The text around the box, and the question above it at most this size.
const SIDE = 38;
const QUESTION = 40;
const MARGIN = 24;

const widthOf = (raw: string, size: number) => runs(raw).reduce((sum, run) => sum + runWidth(run, size), 0);

/** One size for every line, as an exercise writes them, fitted to the room. */
function question(lines: readonly string[], top: number, bottom: number) {
  if (!lines.length) return "";
  const base = lines.length <= 2 ? QUESTION : lines.length <= 4 ? 32 : 26;
  const widest = Math.max(...lines.map((raw) => widthOf(raw, base)), 1);
  const size = Math.round(Math.min(base, (base * (W - 2 * MARGIN)) / widest, (bottom - top) / (1.6 * lines.length)) * 10) / 10;
  const gap = size * 1.6;
  const first = top + (bottom - top - gap * (lines.length - 1)) / 2 + size * 0.35;
  return lines.map((raw, i) => inlineMath(W / 2, first + i * gap, raw, size)).join("");
}

/** The answer's line: what comes before the box, the box, what comes after,
 * centred together and shrunk as one when they do not fit. */
function answerLine(middle: number, box: { width: number; height: number; mark: string }, prefix = "", suffix = "") {
  const gap = 14;
  const room = W - 2 * MARGIN;
  let size = SIDE;
  const total = (s: number) => (prefix ? widthOf(prefix, s) + gap : 0) + box.width + (suffix ? gap + widthOf(suffix, s) : 0);
  while (total(size) > room && size > 20) size -= 2;
  const scale = Math.min(1, room / total(size));
  const width = box.width * scale;
  let left = (W - total(size) * scale) / 2;
  let out = "";
  const baseline = middle + size * 0.35;
  if (prefix) {
    const w = widthOf(prefix, size) * scale;
    out += inlineMath(left + w / 2, baseline, prefix, size * scale);
    left += w + gap * scale;
  }
  const height = box.height * scale;
  out += `<rect x="${round(left)}" y="${round(middle - height / 2)}" width="${round(width)}" height="${round(height)}" rx="10" fill="#fff" stroke="${INK}" stroke-width="3" ${box.mark}/>`;
  left += width + gap * scale;
  if (suffix) out += inlineMath(left + (widthOf(suffix, size) * scale) / 2, baseline, suffix, size * scale);
  return out;
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The box, said: «A = (casilla para escribir el área) km²». */
function described(prefix: string | undefined, suffix: string | undefined, box: string) {
  return [prefix, `(${box})`, suffix].filter(Boolean).join(" ");
}

export function numericInput(v: Visual<"numeric_input">, { top, language }: Frame) {
  const lines = v.lines ?? [];
  const middle = lines.length ? H - 70 : (top + H) / 2;
  const width = BOX[v.size === "small" ? "small" : "normal"];
  const mark = `data-input="box" data-align="${escape(v.textAlign ?? "left")}"`;
  const box = v.labelText
    ? wordsIn(language, "session.board_input_named", { label: v.labelText })
    : wordsIn(language, "session.board_input");
  return {
    body: question(lines, top, middle - BOX_HEIGHT / 2 - 16) + answerLine(middle, { width, height: BOX_HEIGHT, mark }, v.prefix, v.suffix),
    description: described(v.prefix, v.suffix, box),
  };
}

export function expression(v: Visual<"expression">, { top, language }: Frame) {
  const lines = v.lines ?? [];
  const middle = lines.length ? H - 70 : (top + H) / 2;
  const mark = `data-input="box" data-align="left"`;
  const box = v.labelText
    ? wordsIn(language, "session.board_input_named", { label: v.labelText })
    : wordsIn(language, "session.board_input");
  return {
    body: question(lines, top, middle - BOX_HEIGHT / 2 - 16) + answerLine(middle, { width: BOX.expression, height: BOX_HEIGHT, mark }, v.prefix, v.suffix),
    description: described(v.prefix, v.suffix, box),
  };
}

/** A matrix's boxes between its brackets, as large as the room lets them be. */
export function matrix(v: Visual<"matrix">, { top, language }: Frame) {
  const [rows, columns] = v.matrixBoardSize;
  const lines = v.lines ?? [];
  // The question takes what its lines need at a readable size, up to half the room.
  const below = lines.length ? top + Math.min(35.2 * lines.length + 10, (H - top) / 2) : top;
  const gap = 10;
  // The text beside the matrix shrinks before the boxes do, to 16 at the least.
  const besides = (size: number) => (v.prefix ? widthOf(v.prefix, size) + 30 : 0) + (v.suffix ? widthOf(v.suffix, size) + 30 : 0);
  let side = SIDE;
  while (besides(side) > 0.4 * (W - 2 * MARGIN) && side > 16) side -= 2;
  const sides = besides(side);
  const cell = Math.floor(Math.min(84, (H - below - 24 - gap * (rows - 1)) / rows, (W - 2 * MARGIN - 40 - sides - gap * (columns - 1)) / columns));
  const width = columns * cell + (columns - 1) * gap;
  const height = rows * cell + (rows - 1) * gap;
  const left = (W - width - sides) / 2 + (v.prefix ? widthOf(v.prefix, side) + 30 : 0);
  const y = below + (H - below - 12 - height) / 2;
  let out = question(lines, top, below - 8);
  if (v.prefix) out += inlineMath(left - 30 - widthOf(v.prefix, side) / 2, y + height / 2 + side * 0.35, v.prefix, side);
  // The brackets stand a little outside the boxes, as a matrix is written.
  const bracket = (x: number, turn: number) =>
    `<path d="M ${x + turn * 10} ${y - 8} H ${x} V ${y + height + 8} H ${x + turn * 10}" fill="none" stroke="${INK}" stroke-width="3"/>`;
  out += bracket(left - 12, 1) + bracket(left + width + 12, -1);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      out += `<rect x="${left + c * (cell + gap)}" y="${round(y + r * (cell + gap))}" width="${cell}" height="${cell}" rx="8" fill="#fff" stroke="${INK}" stroke-width="2" data-input="cell" data-row="${r}" data-column="${c}"/>`;
    }
  }
  if (v.suffix) out += inlineMath(left + width + 30 + widthOf(v.suffix, side) / 2, y + height / 2 + side * 0.35, v.suffix, side);
  return {
    body: out,
    description: described(v.prefix, v.suffix, wordsIn(language, "session.board_input_matrix", { rows, columns })),
  };
}
