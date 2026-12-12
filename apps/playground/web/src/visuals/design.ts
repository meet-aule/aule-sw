// What every kind of drawing is built from, in one place so that every kind
// looks the same and a change of look is made once: the board's size and inks,
// text that fits its room (board-svg.ts), a line of text with stacked
// fractions, and the tap targets of a live board.
import { escape, GLYPH, line } from "../board-svg.ts";
import type { RenderOptions } from "../board-types.ts";

export * from "../board-svg.ts";

// Limit the precision of SVG path coordinates.
export const rounded = (n: number) => String(Math.round(n * 100) / 100);

// How many decimals a number is written with: 0.25 has 2 and 1e-7 has 7.
export function places(n: number) {
  const [digits, exponent = "0"] = String(n).split("e");
  return Math.max(0, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
}

// A tight a/b token like 3/4 is a fraction to stack. A division written with
// spaces ("12 / 4") keeps its slash and stays plain text, so the two read apart.
const FRACTION = /(\d+)\/(\d+)/g;

// A line split into runs: plain text, and {num, den} fractions, left to right.
export type Run = { text: string } | { num: string; den: string };
export function runs(raw: string): Run[] {
  const parts = [];
  let last = 0;
  for (const match of raw.matchAll(FRACTION)) {
    if (match.index > last) parts.push({ text: raw.slice(last, match.index) });
    parts.push({ num: match[1], den: match[2] });
    last = match.index + match[0].length;
  }
  if (last < raw.length) parts.push({ text: raw.slice(last) });
  return parts.length ? parts : [{ text: raw }];
}

// Numerator and denominator are a little smaller than the surrounding text.
const DIGIT = 0.78;

// How wide a run is at a given size. A stacked fraction is as wide as its taller
// column of digits plus a little air; it is also taller than a line of text,
// which the caller leaves vertical room for.
export function runWidth(run: Run, size: number) {
  if ("text" in run) return run.text.length * size * GLYPH;
  return Math.max(run.num.length, run.den.length) * size * DIGIT * GLYPH + size * 0.5;
}

// Draws a line of text with any a/b written as a stacked fraction, the whole
// line centred on x with its text baseline at y.
export function inlineMath(x: number, y: number, raw: string, size: number) {
  const parts = runs(raw);
  let left = x - parts.reduce((sum, run) => sum + runWidth(run, size), 0) / 2;
  let out = "";
  for (const run of parts) {
    const w = runWidth(run, size);
    if ("text" in run) {
      out += `<text x="${left}" y="${y}" font-size="${size}" font-weight="600" text-anchor="start">${escape(run.text)}</text>`;
    } else {
      const cx = left + w / 2;
      const small = Math.round(size * DIGIT * 10) / 10;
      const bar = y - size * 0.3;
      const half = (w - size * 0.5) / 2;
      out +=
        `<text x="${cx}" y="${bar - size * 0.12}" font-size="${small}" font-weight="600" text-anchor="middle">${escape(run.num)}</text>` +
        line(cx - half, bar, cx + half, bar, 2) +
        `<text x="${cx}" y="${bar + small * 0.95}" font-size="${small}" font-weight="600" text-anchor="middle">${escape(run.den)}</text>`;
    }
    left += w;
  }
  return out;
}

// Transparent hit areas share the exact geometry of the ink underneath them.
// The light and dark outlines remain legible over either a filled or an empty cell.
export function target(id: string, label: string, shape: string, board: RenderOptions) {
  return `<g role="button" tabindex="0" data-part="${id}" aria-label="${escape(label)}" aria-pressed="${board.point === id}" data-marked="${board.mark === id}">` +
    `<${shape} class="board-hit"/><${shape} class="board-outline"/><${shape} class="board-trace"/></g>`;
}
