// A «¿Por qué?» and its explanation, shown with a tap, as Khan Academy's
// Perseus explanation widget opens its own (packages/perseus/src/widgets/
// explanation). Perseus writes another prompt to close it (hidePrompt); here
// the same button closes it, and says it is open by its caret and to a screen
// reader, in either language.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, GLYPH, INK, text, W } from "./design.ts";
import { block, caret, revealable } from "./reveal.ts";
import type { Frame } from "./types.ts";

export function explanation(v: Visual<"explanation">, { top, language }: Frame) {
  const prompt = v.prompt ?? wordsIn(language, "session.board_why");
  const size = fitted(prompt, 30, W - 140);
  const width = prompt.length * size * GLYPH + 72;
  const y = top + 12;
  const button = `<rect x="${(W - width) / 2}" y="${y}" width="${width}" height="54" rx="27" fill="#fff" stroke="${INK}" stroke-width="3"/>` +
    caret((W - width) / 2 + 22, y + 27, 16) +
    text(W / 2 + 14, y + 27 + size * 0.35, prompt, { size, weight: 700, room: W - 140 });
  return {
    body: revealable("why", prompt, button, block(v.lines, y + 70)),
    description: `${prompt} ${v.lines.join(" ")}`,
  };
}
