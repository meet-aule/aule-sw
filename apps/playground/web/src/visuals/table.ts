// A table with a row of headers.
import type { Visual } from "../board-types.ts";
import { H, numericLabel, rect, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function table(v: Visual<"table">, { top, language }: Frame) {
  const columns = v.headers.length;
  const rows = [v.headers, ...v.cells.map((row) => Array.from({ length: columns }, (_, i) => row[i] ?? ""))];
  const width = Math.min(W - 60, columns * 170);
  const cell = width / columns;
  const height = Math.min(46, (H - top - 16) / rows.length);
  const left = (W - width) / 2;
  return rows
    .map((row, r) =>
      row
        .map(
          (value, c) =>
            rect(left + c * cell, top + 6 + r * height, cell, height) +
            text(left + c * cell + cell / 2, top + 6 + r * height + height / 2 + 6, numericLabel(value, language), {
              size: 18,
              weight: r === 0 ? 700 : 400,
              room: cell - 12,
            }),
        )
        .join(""),
    )
    .join("");
}
