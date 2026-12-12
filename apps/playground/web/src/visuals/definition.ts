// A word and what it means, the meaning shown with a tap on the word, as Khan
// Academy's Perseus definition widget opens it (packages/perseus/src/widgets/
// definition). The word is underlined with dots, as Perseus marks it.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, INK, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import { block, named, reach, revealable } from "./reveal.ts";
import type { Frame } from "./types.ts";

const ROOM = W - 2 * SPACE.edge;

export function definition(v: Visual<"definition">, { top, language }: Frame) {
  const size = fitted(v.prompt, TYPE.display, ROOM, TYPE.floor);
  const baseline = top + 0.75 * size;
  const half = textWidth(v.prompt, size) / 2;
  const under = baseline + 0.2 * size + 4;
  const word = reach({ x: W / 2 - half, y: top, width: 2 * half, height: under - top + 4 }, top - SPACE.gap) +
    text(W / 2, baseline, v.prompt, { size, weight: 700, room: ROOM, least: TYPE.floor }) +
    `<line x1="${W / 2 - half}" y1="${under}" x2="${W / 2 + half}" y2="${under}" stroke="${INK}" stroke-width="${STROKE.regular}" stroke-dasharray="2 7" stroke-linecap="round"/>`;
  return {
    body: revealable("meaning", wordsIn(language, "session.board_ask_meaning", { word: v.prompt }), word, block(v.lines, under + 1.5 * SPACE.gap)),
    description: named(v, language, [wordsIn(language, "session.board_meaning", { word: v.prompt, meaning: v.lines.join(" ") })]),
  };
}
