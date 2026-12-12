// A rectangle with its width and height, and on a live board its sides to tap.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { H, numericLabel, rect, target, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function rectangle(v: Visual<"rectangle">, { top, board, language }: Frame) {
  const room = { w: W - 220, h: H - top - 80 };
  const scale = Math.min(room.w / v.width, room.h / v.height);
  const w = Math.max(v.width * scale, 40);
  const h = Math.max(v.height * scale, 40);
  const x = (W - w) / 2;
  const y = top + (H - top - h) / 2 - 10;
  const unit = v.unit ? ` ${v.unit}` : "";
  const labelSize = board ? 32 : 20;
  const sides: [string, number, number, number, number][] = [
    ["top", x, y, x + w, y],
    ["right", x + w, y, x + w, y + h],
    ["bottom", x, y + h, x + w, y + h],
    ["left", x, y, x, y + h],
  ];
  const targets = board ? sides.map(([id, x1, y1, x2, y2]) =>
    target(id, wordsIn(board.language, `first.board_${id}`), `line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`, board)).join("") : "";
  return (
    rect(x, y, w, h) +
    text(x + w / 2, y + h + (board ? 40 : 30), `${numericLabel(v.width, language)}${unit}`, { size: labelSize, weight: 600 }) +
    text(x + w + 14, y + h / 2 + 7, `${numericLabel(v.height, language)}${unit}`, { size: labelSize, anchor: "start", weight: 600, room: W - x - w - 24 }) + targets
  );
}

// The garden of the first lesson is always the same 8 m by 2 m rectangle.
export const garden = (_visual: Visual<"garden">, { top }: Frame) =>
  rectangle({ kind: "rectangle", width: 8, height: 2, unit: "m" }, { top });
