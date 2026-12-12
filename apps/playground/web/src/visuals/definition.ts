// A word and what it means, the meaning shown with a tap on the word, as Khan
// Academy's Perseus definition widget opens it (packages/perseus/src/widgets/
// definition). The word is underlined with dots, as Perseus marks it.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, GLYPH, INK, text, W } from "./design.ts";
import { block, revealable } from "./reveal.ts";
import type { Frame } from "./types.ts";

export function definition(v: Visual<"definition">, { top, language }: Frame) {
  const size = fitted(v.prompt, 48, W - 80);
  const y = top + 58;
  const half = (v.prompt.length * size * GLYPH) / 2;
  const word = text(W / 2, y, v.prompt, { size, weight: 700, room: W - 80 }) +
    `<line x1="${W / 2 - half}" y1="${y + 10}" x2="${W / 2 + half}" y2="${y + 10}" stroke="${INK}" stroke-width="3" stroke-dasharray="2 6" stroke-linecap="round"/>`;
  const meaning = block(v.lines, y + 36);
  return {
    body: revealable("meaning", wordsIn(language, "session.board_ask_meaning", { word: v.prompt }), word, meaning),
    description: wordsIn(language, "session.board_meaning", { word: v.prompt, meaning: v.lines.join(" ") }),
  };
}
