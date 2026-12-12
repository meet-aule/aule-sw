// A rectangle with its width and height, and on a live board its sides to tap.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { H, numericLabel, rect, SPACE, target, text, textWidth, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function rectangle(v: Visual<"rectangle">, { top, board, language }: Frame) {
  const unit = v.unit ? ` ${v.unit}` : "";
  const labelSize = board ? 40 : TYPE.label + 3;
  const across = `${numericLabel(v.width, language)}${unit}`;
  const down = `${numericLabel(v.height, language)}${unit}`;
  // The rectangle and the label of its height, beside it, are centred together;
  // the label of its width goes under it.
  const beside = textWidth(down, labelSize) + 14;
  const room = { w: W - 2 * SPACE.edge - beside, h: H - top - SPACE.edge - labelSize - 12 };
  const scale = Math.min(room.w / v.width, room.h / v.height);
  const w = Math.max(v.width * scale, 40);
  const h = Math.max(v.height * scale, 40);
  const x = Math.round(((W - w - beside) / 2) * 100) / 100;
  const y = Math.round((top + (room.h - h) / 2) * 100) / 100;
  const middle = x + w / 2;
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
    text(middle, y + h + 12 + 0.75 * labelSize, across, { size: labelSize, weight: 600, room: 2 * Math.min(middle - SPACE.edge, W - SPACE.edge - middle) }) +
    text(x + w + 14, y + h / 2 + 0.35 * labelSize, down, { size: labelSize, anchor: "start", weight: 600, room: W - x - w - 14 - SPACE.edge }) + targets
  );
}

// The garden of the first lesson is always the same 8 m by 2 m rectangle.
export const garden = (_visual: Visual<"garden">, { top }: Frame) =>
  rectangle({ kind: "rectangle", width: 8, height: 2, unit: "m" }, { top });
