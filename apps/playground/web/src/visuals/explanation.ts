// A «¿Por qué?» and its explanation, shown with a tap, as Khan Academy's
// Perseus explanation widget opens its own (packages/perseus/src/widgets/
// explanation). Perseus writes another prompt to close it (hidePrompt); here
// the same button closes it, and says it is open by its caret and to a screen
// reader, in either language.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, INK, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import { block, caret, named, reach, revealable } from "./reveal.ts";
import type { Frame } from "./types.ts";

// Room for the caret before the words, and air after them.
const LEAD = 64, TAIL = 32;

export function explanation(v: Visual<"explanation">, { top, language }: Frame) {
  const prompt = v.prompt ?? wordsIn(language, "session.board_why");
  const size = fitted(prompt, TYPE.label + 3, W - 2 * SPACE.edge - LEAD - TAIL, TYPE.floor);
  const width = textWidth(prompt, size) + LEAD + TAIL;
  const height = Math.round(size * 1.7);
  const left = (W - width) / 2;
  const button = reach({ x: left, y: top, width, height }, top - SPACE.gap) +
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="${height / 2}" fill="#fff" stroke="${INK}" stroke-width="${STROKE.regular}"/>` +
    caret(left + 28, top + height / 2, size * 0.5) +
    text(left + LEAD, top + height / 2 + 0.35 * size, prompt, { size, anchor: "start", weight: 700, room: width - LEAD - TAIL + 1, least: TYPE.floor });
  return {
    body: revealable("why", prompt, button, block(v.lines, top + height + 1.5 * SPACE.gap)),
    description: named(v, language, [`${prompt} ${v.lines.join(" ")}`]),
  };
}
