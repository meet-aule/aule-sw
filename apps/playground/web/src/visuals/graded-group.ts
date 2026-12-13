// A few questions checked together, with a hint behind a tap, as Khan
// Academy's Perseus graded-group widget checks the widgets inside it as one
// (packages/perseus/src/widgets/graded-group). Here each question is answered
// with one of its options, lettered so it can be said aloud («la 1 es la B»);
// the hint is the one Aule reads aloud when the student opens it.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitLines, H, INK, inlineMath, lineBox, mathWidth, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import { caret, named, reach, revealable } from "./reveal.ts";
import type { Frame } from "./types.ts";

export const LETTERS = "ABCD";
const ROOM = W - 2 * SPACE.edge;
// Between two options of a row, and between two rows of a question.
export const GAP = 12;

/**
 * The hint's button and its text beside it, at the foot of the board, and how
 * tall they are: the text at most `largest`, which comes down with the
 * questions' options when they need the room.
 */
function hint(v: Visual<"graded_group">, largest: number, language?: string) {
  if (!v.hint) return { body: "", height: 0 };
  const label = wordsIn(language, "session.board_hint_open");
  const size = TYPE.label;
  const width = textWidth(label, size) + 64 + 24;
  const pill = Math.round(size * 1.6);
  const room = ROOM - width - SPACE.gap;
  const words = fitLines(v.hint, { size: largest, room, most: 3, least: TYPE.floor });
  const step = words.size * SPACE.leading;
  const height = Math.max(pill, words.lines.length * step);
  const y = H - SPACE.edge - height;
  const middle = y + height / 2;
  const button = reach({ x: SPACE.edge, y: middle - pill / 2, width, height: pill }) +
    `<rect x="${SPACE.edge}" y="${middle - pill / 2}" width="${width}" height="${pill}" rx="${pill / 2}" fill="#fff" stroke="${INK}" stroke-width="${STROKE.regular}"/>` +
    caret(SPACE.edge + 28, middle, size * 0.5) + text(SPACE.edge + 64, middle + 0.35 * size, label, { size, anchor: "start", weight: 700, room: width - 64 });
  const left = SPACE.edge + width + SPACE.gap;
  const lines = words.lines.map((line, i) =>
    text(left, Math.round((middle + (i - (words.lines.length - 1) / 2) * step + 0.35 * words.size) * 10) / 10, line,
      { size: words.size, anchor: "start", room: room + 1, least: TYPE.floor })).join("");
  return { body: revealable("hint", wordsIn(language, "session.board_ask_hint"), button, lines), height: height + SPACE.gap };
}

type Box = { x: number; y: number; width: number; height: number };

/** How wide an option's box is at `size`: its letter, its words and the air round them. */
const boxWidth = (option: string, size: number) => textWidth("D", size) + mathWidth(option, size) + 1.2 * size;
/** How tall a question's boxes are at `size`: as its tallest option, a stacked fraction taller than words. */
const boxHeight = (options: readonly string[], size: number) =>
  Math.round(Math.max(1.6 * size, ...options.map((o) => { const box = lineBox(o, size); return box.up + box.down + 0.6 * size; })));

/**
 * Where a question's options are at `size`, from `y` down: boxes of one width
 * in `rows` rows, the rows centred, or null when they do not fit the board's
 * width. The answer widget outlines the chosen box over them.
 */
export function optionBoxes(options: readonly string[], size: number, rows: number, y: number): Box[] | null {
  const columns = Math.ceil(options.length / rows);
  const width = Math.max(...options.map((o) => boxWidth(o, size)));
  if (columns * width + (columns - 1) * GAP > ROOM) return null;
  const height = boxHeight(options, size);
  return options.map((_, i) => {
    const row = Math.floor(i / columns), inRow = Math.min(columns, options.length - row * columns);
    const left = (W - inRow * width - (inRow - 1) * GAP) / 2;
    return { x: left + (i % columns) * (width + GAP), y: y + row * (height + GAP), width, height };
  });
}

/** A question's line at the size it fits on, a little larger than its options', up to the body size. */
const questionSize = (line: string, size: number) =>
  Math.max(TYPE.floor, Math.min(TYPE.body, size + 7, Math.floor((ROOM / mathWidth(line, 1)) * 10) / 10));

/**
 * The largest size, from the label size down to the floor, at which every
 * question's options fit the board, in one row each or else in two, and all
 * of them fit the room above the hint, written no larger.
 */
function layout(v: Visual<"graded_group">, top: number, language?: string) {
  const lines = v.questions.map((q, k) => `${k + 1}. ${q.text}`);
  let foot = hint(v, TYPE.floor, language);
  for (let size = TYPE.label; size >= TYPE.floor; size--) {
    foot = hint(v, size, language);
    const room = H - SPACE.edge - foot.height - top;
    const heights = lines.map((line) => { const box = lineBox(line, questionSize(line, size)); return box.up + box.down; });
    for (const rows of [1, 2]) {
      const placed = v.questions.map((q) => optionBoxes(q.options, size, Math.min(rows, q.options.length), 0));
      if (placed.some((boxes) => !boxes)) continue;
      const tall = placed.map((boxes) => boxes![boxes!.length - 1].y + boxes![0].height);
      const total = tall.reduce((sum, t, k) => sum + heights[k] + 0.3 * size + t, 0) + (v.questions.length - 1) * SPACE.gap;
      if (total <= room) return { size, rows, lines, total, room, foot };
    }
  }
  return { size: TYPE.floor, rows: 2, lines, total: 0, room: H - SPACE.edge - foot.height - top, foot };
}

export function gradedGroup(v: Visual<"graded_group">, { top, language }: Frame) {
  const { size, rows, lines, total, room, foot } = layout(v, top, language);
  let y = top + Math.max(0, (room - total) / 2);
  let out = "";
  v.questions.forEach((q, k) => {
    const qs = questionSize(lines[k], size);
    const box = lineBox(lines[k], qs);
    out += inlineMath(W / 2, Math.round((y + box.up) * 10) / 10, lines[k], qs);
    y += box.up + box.down + 0.3 * size;
    const boxes = optionBoxes(q.options, size, Math.min(rows, q.options.length), y) ??
      optionBoxes(q.options, TYPE.floor, Math.min(2, q.options.length), y) ?? [];
    boxes.forEach((box, i) => {
      const option = q.options[i];
      const letter = textWidth("D", size) + 0.7 * size;
      const space = box.width - letter - 0.5 * size;
      // Where the contract allows more than fits, the words shrink inside their box.
      const words = mathWidth(option, size) <= space + 0.5 ? size : Math.max(TYPE.floor, Math.floor((space / mathWidth(option, 1)) * 10) / 10);
      out += `<g data-question="${k}" data-option="${i}">` +
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="10" fill="#fff" stroke="${INK}" stroke-width="${STROKE.thin}"/>` +
        text(box.x + 0.4 * size + textWidth("D", size) / 2, box.y + box.height / 2 + 0.35 * size, LETTERS[i], { size, weight: 700, room: Infinity }) +
        inlineMath(box.x + letter + space / 2, Math.round((box.y + box.height / 2 + (lineBox(option, words).up - lineBox(option, words).down) / 2) * 10) / 10, option, words) +
        "</g>";
    });
    y = boxes.length ? boxes[boxes.length - 1].y + boxes[0].height + SPACE.gap : y;
  });
  const said = v.questions.map((q, k) => wordsIn(language, "session.board_question", {
    number: k + 1, text: q.text, options: q.options.map((o, i) => `${LETTERS[i]}, ${o}`).join("; "),
  }));
  return { body: out + foot.body, description: named(v, language, [...said, ...(v.hint ? [`${wordsIn(language, "session.board_hint_open")}: ${v.hint}`] : [])]) };
}
