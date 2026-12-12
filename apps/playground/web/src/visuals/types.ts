// What every kind's renderer takes and gives back (visuals/kinds.ts lists them).
import type { RenderOptions, Visual } from "../board-types.ts";

export type Kind = Visual["kind"];

/**
 * Where a drawing goes and for whom: `top` is the first free row under the
 * title, `board` is set when the child can tap parts of it (the page's live
 * board), and `language` is the session's ("en", or Spanish otherwise).
 */
export type Frame = { top: number; board?: RenderOptions; language?: string };

/**
 * A drawing is SVG markup to put inside the board's <svg>. A kind whose picture
 * says something a screen reader cannot get from the title alone (where a mark
 * sits, which digits are worked) also says it in words: `description` becomes
 * the board's accessible name after the title.
 */
export type Drawing = string | { body: string; description: string };

export type Renderer<K extends Kind = Kind> = (visual: Visual<K>, frame: Frame) => Drawing;
