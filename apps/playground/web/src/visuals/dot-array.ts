// Rows and columns of dots, for multiplication as an array.
import type { Visual } from "../board-types.ts";
import { H, INK, SPACE, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function dotArray(v: Visual<"dot_array">, { top }: Frame) {
  const cell = Math.min((W - 2 * SPACE.edge) / v.columns, (H - top - SPACE.edge) / v.rows, 80);
  const left = (W - cell * v.columns) / 2;
  const first = top + (H - top - SPACE.edge - cell * v.rows) / 2;
  let out = "";
  for (let r = 0; r < v.rows; r += 1) {
    for (let c = 0; c < v.columns; c += 1) {
      out += `<circle cx="${left + c * cell + cell / 2}" cy="${first + r * cell + cell / 2}" r="${cell * 0.32}" fill="${INK}"/>`;
    }
  }
  return out;
}
