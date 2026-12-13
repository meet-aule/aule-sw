// A few lines of source code, as written.
import type { Visual } from "../board-types.ts";
import { escape, H, SPACE, W } from "./design.ts";
import type { Frame } from "./types.ts";

// A monospace character is about 0.62 of its size wide in the fonts the page
// and the device fall back to.
const MONO = 0.62;

// Source lines share an origin and a fixed character width so indentation and
// operators remain literal, even in an example with a deliberate mistake. Code
// is never wrapped: a line of sixty characters is written smaller instead.
export function code(v: Visual<"code">, { top }: Frame) {
  const lines = v.lines.map(raw => raw.replace(/\t/g, "    "));
  const left = SPACE.edge + 8;
  const size = Math.round(Math.min(40, (W - 2 * left) / (Math.max(1, ...lines.map(raw => raw.length)) * MONO),
    (H - top - SPACE.edge) / (lines.length * 1.4)) * 10) / 10;
  const gap = size * 1.4;
  const first = top + (H - top - gap * (lines.length - 1)) / 2 + size * 0.3;
  // The block in the middle of the board, as everything else on it is; its lines start together.
  const x = Math.round(Math.max(left, (W - Math.max(...lines.map(raw => raw.length)) * MONO * size) / 2) * 10) / 10;
  return lines.map((raw, i) =>
    `<text x="${x}" y="${Math.round((first + i * gap) * 10) / 10}" font-family="monospace" font-size="${size}" xml:space="preserve">${escape(raw)}</text>`
  ).join("");
}
