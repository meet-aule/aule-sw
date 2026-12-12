// Two rectangles with the same perimeter, the first and the one the child made.
import { validPerimeter } from "../board-scene.ts";
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, H, line, rect, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function perimeter(v: Visual<"perimeter">, { top, language }: Frame) {
  const { startWidth, startHeight, width, height, unit } = v;
  if (!validPerimeter(v)) throw new Error("Invalid equal-perimeter comparison");
  const bottom = H - 100;
  const sideRoom = 130;
  const scale = Math.min((W / 2 - 40 - sideRoom) / Math.max(startWidth, width), (bottom - top - 84) / Math.max(startHeight, height));
  function drawing(columns: number, rows: number, centre: number, key: string) {
    const caption = wordsIn(language, `session.board_${key}_rectangle`);
    const w = scale * columns, h = scale * rows;
    const x = centre - sideRoom / 2 - w / 2, y = bottom - h;
    let grid = "";
    if (scale >= 14) {
      for (let col = 1; col < columns; col++) grid += line(x + scale * col, y, x + scale * col, bottom, 1);
      for (let row = 1; row < rows; row++) grid += line(x, y + scale * row, x + w, y + scale * row, 1);
    }
    return `<g role="img" aria-label="${escape(caption)}: ${columns} × ${rows} ${unit}">` +
      rect(x, y, w, h) + `<g opacity=".3">${grid}</g>` +
      text(x + w / 2, bottom + 39, `${columns} ${unit}`, { size: 34, weight: 600 }) +
      text(x + w + 10, y + h / 2 + 10, `${rows} ${unit}`, { size: 34, anchor: "start", room: sideRoom - 10 }) +
      text(centre, H - 13, caption, { size: 34, weight: 600, room: W / 2 - 38 }) + "</g>";
  }
  return text(W / 2, top + 35, `P = ${2 * (startWidth + startHeight)} ${unit}`, { size: 34, weight: 600 }) +
    drawing(startWidth, startHeight, W / 4, "original") + drawing(width, height, 3 * W / 4, "current");
}
