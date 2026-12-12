// Draws a visual (contracts/visuals/visual.v1.schema.json) as SVG. It is a
// plain function from the description to a string, with no network, no image
// model and no state, so a drawing appears the moment the tutor asks for it.
// Black on white only: the same descriptions go to an e-ink screen.
//
// Each kind is drawn by its own module, listed in ./kinds.ts; what they share
// (sizes, inks, text, tap targets) is in ./design.ts.

import type { RenderOptions, Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, FONT, H, INK, numericLabel, text, W } from "./design.ts";
import * as kinds from "./kinds.ts";
import { measured } from "./measurer.ts";
import type { Drawing, Frame, Kind, Renderer } from "./types.ts";

export const TOPIC = "aule.visual";

// Every kind of board-types.ts has its renderer: a kind left out of kinds.ts
// does not compile.
const renderers: { readonly [K in Kind]: Renderer<K> } = kinds;

function draw(visual: Visual, frame: Frame): Drawing {
  const kind = visual.kind;
  // Not Object.hasOwn, which Safari 15.0 lacks.
  if (!Object.prototype.hasOwnProperty.call(renderers, kind)) throw new Error(`unknown kind of visual: ${kind}`);
  return (renderers[kind] as Renderer)(visual, frame);
}

/** A rendered part accepts a mouse click or keyboard activation. */
export function selectVisualPart(event: Event, board: { selectPart: (part: string) => boolean } | null) {
  if (event.type === "keydown" && (!("key" in event) || event.key !== "Enter" && event.key !== " ")) return;
  const part = (event.target as Element | null)?.closest?.<SVGElement>("[data-part]");
  const element = event.currentTarget as Element | null;
  if (!part?.dataset.part || !element?.contains(part) || !board?.selectPart(part.dataset.part)) return;
  event.preventDefault();
  // Space on a drawing must not also start push-to-talk.
  if (event.type === "keydown") event.stopPropagation();
  element.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
  part.setAttribute("aria-pressed", "true");
}

/** The visual as an SVG document. Throws on a kind it does not know. */
export function renderVisual(visual: Visual, board?: RenderOptions, language = board?.language) {
  if (!visual) throw new Error("unknown kind of visual: undefined");
  // A number line's free-text heading can repeat a decimal from the axis.
  const heading = visual.kind === "number_line" && language !== "en"
    ? visual.title?.replace(/(^|[^\p{L}\p{N}_.])(\d+\.\d+)(?![\p{L}\p{N}_]|\.\d)/gu,
      (_, before: string, value: string) => before + numericLabel(value, language))
    : visual.title;
  const top = heading ? 58 : 20;
  const title = heading ? text(W / 2, 38, heading, { size: 30, weight: 600 }) : "";
  const boardTitle = board && wordsIn(board.language, "first.board_title");
  const content = measured(visual, { top, board, language }, draw(visual, { top, board, language }));
  const description = typeof content === "string" ? heading ?? boardTitle ?? visual.kind
    : [heading, content.description].filter(Boolean).join(". ");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="${board && typeof content === "string" ? "group" : "img"}" aria-label="${escape(description)}" lang="${language === "en" ? "en" : "es"}" font-family="${FONT}" fill="${INK}">` +
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${INK}"/></marker></defs>` +
    `<rect class="board-paper" width="${W}" height="${H}" fill="#fff"/>` +
    title +
    (typeof content === "string" ? content : content.body) +
    "</svg>"
  );
}
