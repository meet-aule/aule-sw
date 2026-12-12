// The drawings a student writes an answer into, as Khan Academy's Perseus
// numeric input, expression and matrix widgets: the question, laid out as an
// exercise's statement, then a line with the text before the answer, the
// empty box (or a matrix of boxes) and the text after it. Every screen draws
// this, the device's e-ink panel too, where the child answers by voice; on the
// live board the box is filled by the widget that takes the answer
// (widgets/), found by its `data-input` mark.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, H, INK, inlineMath, lineBox, mathWidth, round2, SPACE, STROKE, TYPE, W } from "./design.ts";
import { stack, statement } from "./exercise.ts";
import type { Frame } from "./types.ts";

const ROOM = W - 2 * SPACE.edge;
// The box for a number Perseus calls normal or small, and the wider one an
// expression needs, as tall as a line of the largest text around it.
const BOX = { normal: 240, small: 150, expression: 380 } as const;
const BOX_HEIGHT = 64;
const GAP = 14;

/** The size of the text around the box: body size when the line fits the board,
 * down to the smallest readable, and under it only for text as long as the
 * contract allows, never under the floor. */
function sideSize(width: (size: number) => number, room = ROOM) {
  for (let size = TYPE.body; size > TYPE.floor; size -= 1) if (width(size) <= room) return size;
  return TYPE.floor;
}

/** The question over the answer, as large as fits the room it leaves, and
 * where it ends: as long as the contract allows, it may need more. */
function question(lines: readonly string[] | undefined, top: number, bottom: number) {
  if (!lines?.length) return { body: "", bottom: top };
  const room = bottom - top;
  const { size, rows } = statement([...lines], room);
  const height = rows.reduce((sum, row, i) => {
    const box = lineBox(row.raw, size);
    return sum + box.up + box.down + (i ? (row.first ? 0.45 : 0.2) * size : 0);
  }, 0);
  return stack(rows, size, top + Math.max(0, (room - height) / 2));
}

/** The answer's line: what comes before the box, the box, what comes after,
 * centred together, with its middle at `middle`. */
function answerLine(middle: number, width: number, mark: string, prefix = "", suffix = "") {
  const around = (size: number) => (prefix ? mathWidth(prefix, size) + GAP : 0) + (suffix ? GAP + mathWidth(suffix, size) : 0);
  const size = sideSize((s) => around(s) + width);
  // A box shorter than the line only when the text around it is as long as can be.
  const box = Math.max(BOX.small, Math.min(width, ROOM - around(size)));
  let left = (W - around(size) - box) / 2;
  let out = "";
  const baseline = round2(middle + size * 0.35);
  if (prefix) {
    out += inlineMath(round2(left), baseline, prefix, size, { anchor: "start" });
    left += mathWidth(prefix, size) + GAP;
  }
  out += `<rect x="${round2(left)}" y="${round2(middle - BOX_HEIGHT / 2)}" width="${round2(box)}" height="${BOX_HEIGHT}" rx="10" fill="#fff" stroke="${INK}" stroke-width="${STROKE.regular}" ${mark}/>`;
  left += box + GAP;
  if (suffix) out += inlineMath(round2(left), baseline, suffix, size, { anchor: "start" });
  return out;
}

/** The box, said: «A = (casilla para escribir el área) km²». */
function described(prefix: string | undefined, suffix: string | undefined, box: string) {
  return [prefix, `(${box})`, suffix].filter(Boolean).join(" ");
}

function typed(v: Visual<"numeric_input"> | Visual<"expression">, { top, language }: Frame, width: number, align: string) {
  const middle = H - SPACE.edge - BOX_HEIGHT / 2;
  const mark = `data-input="box" data-align="${escape(align)}"`;
  const box = v.labelText
    ? wordsIn(language, "session.board_input_named", { label: v.labelText })
    : wordsIn(language, "session.board_input");
  return {
    body: question(v.lines, top, middle - BOX_HEIGHT / 2 - SPACE.gap).body + answerLine(middle, width, mark, v.prefix, v.suffix),
    description: described(v.prefix, v.suffix, box),
  };
}

export function numericInput(v: Visual<"numeric_input">, frame: Frame) {
  return typed(v, frame, BOX[v.size === "small" ? "small" : "normal"], v.textAlign ?? "left");
}

export function expression(v: Visual<"expression">, frame: Frame) {
  return typed(v, frame, BOX.expression, "left");
}

/** A matrix's boxes between its brackets, as large as the room lets them be. */
export function matrix(v: Visual<"matrix">, { top, language }: Frame) {
  const [rows, columns] = v.matrixBoardSize;
  const gap = 10;
  const bracket = 12;
  // The question takes what its lines need, up to half the room, and leaves
  // the matrix boxes of 36 at least: a long question shrinks first.
  const least = rows * 36 + (rows - 1) * gap + 2 * bracket + SPACE.gap;
  const asked = question(v.lines, top, v.lines?.length
    ? top + Math.max(0, Math.min((H - top) / 2, v.lines.length * TYPE.body * 1.7, H - SPACE.edge - top - least))
    : top);
  const below = asked.bottom;
  // The text beside the matrix leaves the boxes three fifths of the board at least.
  const besides = (size: number) =>
    (v.prefix ? mathWidth(v.prefix, size) + 2 * GAP : 0) + (v.suffix ? mathWidth(v.suffix, size) + 2 * GAP : 0);
  const side = sideSize(besides, 0.4 * ROOM);
  const sides = besides(side);
  const cell = Math.floor(Math.min(
    84,
    (H - SPACE.edge - below - SPACE.gap - 2 * bracket - gap * (rows - 1)) / rows,
    (ROOM - sides - 2 * bracket - gap * (columns - 1)) / columns,
  ));
  const width = columns * cell + (columns - 1) * gap;
  const height = rows * cell + (rows - 1) * gap;
  const left = (W - width - sides) / 2 + (v.prefix ? mathWidth(v.prefix, side) + 2 * GAP : 0);
  const y = below + SPACE.gap + (H - SPACE.edge - below - SPACE.gap - height) / 2;
  let out = asked.body;
  const baseline = round2(y + height / 2 + side * 0.35);
  if (v.prefix) out += inlineMath(round2(left - GAP - bracket - mathWidth(v.prefix, side)), baseline, v.prefix, side, { anchor: "start" });
  // The brackets stand a little outside the boxes, as a matrix is written.
  const drawn = (x: number, turn: number) =>
    `<path d="M ${round2(x + turn * 10)} ${round2(y - 8)} H ${round2(x)} V ${round2(y + height + 8)} H ${round2(x + turn * 10)}" fill="none" stroke="${INK}" stroke-width="${STROKE.regular}"/>`;
  out += drawn(left - bracket, 1) + drawn(left + width + bracket, -1);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      out += `<rect x="${left + c * (cell + gap)}" y="${round2(y + r * (cell + gap))}" width="${cell}" height="${cell}" rx="8" fill="#fff" stroke="${INK}" stroke-width="${STROKE.thin}" data-input="cell" data-row="${r}" data-column="${c}"/>`;
    }
  }
  if (v.suffix) out += inlineMath(round2(left + width + bracket + GAP), baseline, v.suffix, side, { anchor: "start" });
  return {
    body: out,
    description: described(v.prefix, v.suffix, wordsIn(language, "session.board_input_matrix", { rows, columns })),
  };
}
