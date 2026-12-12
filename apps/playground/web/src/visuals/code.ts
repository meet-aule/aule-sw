// A few lines of source code, as written.
import type { Visual } from "../board-types.ts";
import { escape, H, W } from "./design.ts";
import type { Frame } from "./types.ts";

// Source lines share an origin and a fixed character width so indentation and
// operators remain literal, even in an example with a deliberate mistake.
export function code(v: Visual<"code">, { top }: Frame) {
  const lines = v.lines.map(raw => raw.replace(/\t/g, "    "));
  const size = Math.min(36, (W - 64) / (Math.max(1, ...lines.map(raw => raw.length)) * 0.62));
  const gap = size * 1.55;
  const first = top + (H - top - gap * (lines.length - 1)) / 2;
  return lines.map((raw, i) =>
    `<text x="32" y="${first + i * gap}" font-family="monospace" font-size="${size}" xml:space="preserve">${escape(raw)}</text>`
  ).join("");
}
