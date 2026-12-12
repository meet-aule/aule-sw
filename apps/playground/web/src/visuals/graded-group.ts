// A few questions checked together, with a hint behind a tap, as Khan
// Academy's Perseus graded-group widget checks the widgets inside it as one
// (packages/perseus/src/widgets/graded-group). Here each question is answered
// with one of its options, lettered so it can be said aloud («la 1 es la B»);
// the hint is the one Aule reads aloud when the student opens it.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { GLYPH, H, INK, inlineMath, runWidth, runs, text, W } from "./design.ts";
import { caret, revealable } from "./reveal.ts";
import type { Frame } from "./types.ts";

export const LETTERS = "ABCD";
const OPTION_HEIGHT = 54;
const HINT_SIZE = 20;

/** Words in lines no wider than `room` at `size`, as many as it takes. */
export function wrap(words: string, size: number, room: number) {
  const out: string[] = [];
  for (const word of words.split(/\s+/).filter(Boolean)) {
    const last = out.length - 1;
    if (last >= 0 && (out[last].length + 1 + word.length) * size * GLYPH <= room) out[last] += ` ${word}`;
    else out.push(word);
  }
  return out;
}

/** The hint's button and its text beside it, at the foot of the board; how tall they are. */
function hint(v: Visual<"graded_group">, language?: string) {
  if (!v.hint) return { body: "", height: 0 };
  const label = wordsIn(language, "session.board_hint_open");
  const width = label.length * 22 * GLYPH + 60;
  const room = W - 48 - width - 20;
  // Two lines at most: shrunk until the hint fits them.
  let size = HINT_SIZE;
  while (size > 12 && wrap(v.hint, size, room).length > 2) size -= 1;
  const lines = wrap(v.hint, size, room);
  const height = Math.max(48, lines.length * size * 1.35 + 12);
  const y = H - 14 - height;
  const button = `<rect x="24" y="${y + (height - 48) / 2}" width="${width}" height="48" rx="24" fill="#fff" stroke="${INK}" stroke-width="3"/>` +
    caret(42, y + height / 2, 14) + text(24 + width / 2 + 10, y + height / 2 + 22 * 0.35, label, { size: 22, weight: 700 });
  const words = lines.map((line, i) =>
    text(24 + width + 20, y + height / 2 + (i - (lines.length - 1) / 2) * size * 1.35 + size * 0.35, line, { size, anchor: "start", room })).join("");
  return { body: revealable("hint", wordsIn(language, "session.board_ask_hint"), button, words), height: height + 14 };
}

const widthOf = (raw: string, size: number) => runs(raw).reduce((sum, run) => sum + runWidth(run, size), 0);
// An option's text is written at this size or larger, or its row is split in two.
const READABLE = 18;

/**
 * Where a question's options are: boxes of one width, in one row, or in two
 * when one row would shrink an option under READABLE and `twoRows` has the
 * room. A box is as wide as the widest option needs, up to its share of the
 * row; the rows are centred. The answer widget marks the chosen box.
 */
export function optionBoxes(options: readonly string[], y: number, twoRows = false) {
  const gap = 16;
  const box = (columns: number) => (W - 48 - gap * (columns - 1)) / columns;
  const needed = Math.max(...options.map((o) => widthOf(o, 24))) + 64;
  const rows = twoRows && options.length > 2 && optionSize(Math.min(box(options.length), needed), options) < READABLE ? 2 : 1;
  const columns = Math.ceil(options.length / rows);
  const width = Math.min(box(columns), Math.max(needed, 120));
  return options.map((_, i) => {
    const row = Math.floor(i / columns), inRow = Math.min(columns, options.length - row * columns);
    const left = (W - inRow * width - gap * (inRow - 1)) / 2;
    return { x: left + (i % columns) * (width + gap), y: y + row * (OPTION_HEIGHT + 8), width, height: OPTION_HEIGHT };
  });
}

/** The size the options of a row are written at in boxes `width` wide: one size, the widest one's. */
function optionSize(width: number, options: readonly string[]) {
  return Math.min(24, ...options.map((o) => ((width - 56) * 24) / Math.max(1, widthOf(o, 24))));
}

export function gradedGroup(v: Visual<"graded_group">, { top, language }: Frame) {
  const foot = hint(v, language);
  const room = H - foot.height - 12 - top;
  const each = room / v.questions.length;
  let out = "";
  v.questions.forEach((q, k) => {
    const twoRows = each >= 44 + 2 * OPTION_HEIGHT + 8 + 12;
    const boxes = optionBoxes(q.options, 0, twoRows);
    const tall = boxes[boxes.length - 1].y + OPTION_HEIGHT;
    const y = top + k * each + Math.max(0, (each - 44 - tall - 12) / 2);
    const line = `${k + 1}. ${q.text}`;
    const size = Math.min(26, (26 * (W - 48)) / Math.max(1, widthOf(line, 26)));
    out += inlineMath(W / 2, y + 30, line, Math.round(size * 10) / 10);
    const written = Math.round(optionSize(boxes[0].width, q.options) * 10) / 10;
    boxes.forEach((box, i) => {
      const at = { ...box, y: box.y + y + 44 };
      out += `<g data-question="${k}" data-option="${i}">` +
        `<rect x="${at.x}" y="${at.y}" width="${at.width}" height="${at.height}" rx="10" fill="#fff" stroke="${INK}" stroke-width="2"/>` +
        text(at.x + 20, at.y + at.height / 2 + 7, LETTERS[i], { size: 20, weight: 700 }) +
        inlineMath(at.x + 36 + (at.width - 36) / 2, at.y + at.height / 2 + written * 0.35, q.options[i], written) +
        "</g>";
    });
  });
  const said = v.questions.map((q, k) => wordsIn(language, "session.board_question", {
    number: k + 1, text: q.text, options: q.options.map((o, i) => `${LETTERS[i]}, ${o}`).join("; "),
  }));
  return { body: out + foot.body, description: [...said, ...(v.hint ? [`${wordsIn(language, "session.board_hint_open")}: ${v.hint}`] : [])].join(". ") };
}
