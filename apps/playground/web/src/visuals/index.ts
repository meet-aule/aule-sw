// Draws a visual (contracts/visuals/visual.v1.schema.json) as SVG. It is a
// plain function from the description to a string, with no network, no image
// model and no state, so a drawing appears the moment the tutor asks for it.
// Black on white only: the same descriptions go to an e-ink screen. The page
// paints the ink in its own colours (screens/LiveSession/Notebook.module.css).
//
// Each kind is drawn by its own module, listed in ./kinds.ts; what they share
// (sizes, inks, text, tap targets) is in ./design.ts.

import type { RenderOptions, Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, fitLines, FONT, H, INK, numericLabel, SPACE, text, TYPE, W } from "./design.ts";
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

// The title takes one line, or two when it is long, at the title's size or down
// to the smallest; the drawing starts under it.
function titled(heading: string | undefined) {
  if (!heading) return { title: "", top: SPACE.edge };
  const { size, lines } = fitLines(heading, { size: TYPE.title, room: W - 2 * SPACE.edge, most: 2, least: TYPE.floor });
  const first = SPACE.edge + 0.75 * size;
  const step = size * SPACE.leading;
  const title = lines.map((words, i) => text(W / 2, Math.round((first + i * step) * 10) / 10, words, { size, weight: 600, room: W - 2 * SPACE.edge, role: "board-title" })).join("");
  return { title, top: Math.ceil(first + (lines.length - 1) * step + 0.25 * size + SPACE.gap / 2) };
}

// A number line's free-text heading can repeat a decimal from the axis.
const headingOf = (visual: Visual, language?: string) => visual.kind === "number_line" && language !== "en"
  ? visual.title?.replace(/(^|[^\p{L}\p{N}_.])(\d+\.\d+)(?![\p{L}\p{N}_]|\.\d)/gu,
    (_, before: string, value: string) => before + numericLabel(value, language))
  : visual.title;

/** Where a drawing starts under its title, as renderVisual lays it out: what a control over the drawing places itself from. */
export const boardTop = (visual: Visual, language?: string) => titled(headingOf(visual, language)).top;

/** The visual as an SVG document. Throws on a kind it does not know. */
export function renderVisual(visual: Visual, board?: RenderOptions, language = board?.language) {
  if (!visual) throw new Error("unknown kind of visual: undefined");
  const heading = headingOf(visual, language);
  const { title, top } = titled(heading);
  const boardTitle = board && wordsIn(board.language, "first.board_title");
  const content = measured(visual, { top, board, language }, draw(visual, { top, board, language }));
  const body = typeof content === "string" ? content : content.body;
  // With no title, a drawing is named by what it is, in the session's language.
  const description = typeof content === "string" ? heading ?? boardTitle ?? wordsIn(language, `session.board_kind_${visual.kind}`)
    : [heading, content.description].filter(Boolean).join(". ");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="${board && typeof content === "string" ? "group" : "img"}" aria-label="${escape(description)}" lang="${language === "en" ? "en" : "es"}" font-family="${FONT}" fill="${INK}"${body.includes(' data-tone="') ? ' data-tones="true"' : ""}>` +
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${INK}"/></marker></defs>` +
    `<rect class="board-paper" width="${W}" height="${H}" fill="#fff"/>` +
    title +
    body +
    "</svg>"
  );
}
