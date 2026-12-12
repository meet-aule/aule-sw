// A table with a row of headers. When the student fills it on the board
// (respond), each ? cell is an empty box the widget writes in
// (widgets/table-cells.ts), marked with its place among them; drawn without
// respond, as on the device, it keeps its ? to be answered by voice.
import type { Visual } from "../board-types.ts";
import { H, INK, numericLabel, rect, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function table(v: Visual<"table">, { top, language }: Frame) {
  let blank = 0;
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
            (v.respond && r > 0 && value.trim() === "?"
              ? `<rect x="${left + c * cell + 6}" y="${top + 6 + r * height + 5}" width="${cell - 12}" height="${height - 10}" rx="6" fill="#fff" stroke="${INK}" stroke-width="2" stroke-dasharray="6 4" data-input="cell" data-blank="${blank++}"/>`
              : text(left + c * cell + cell / 2, top + 6 + r * height + height / 2 + 6, numericLabel(value, language), {
                size: 18,
                weight: r === 0 ? 700 : 400,
                room: cell - 12,
              })),
        )
        .join(""),
    )
    .join("");
}
