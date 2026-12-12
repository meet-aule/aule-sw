// A free diagram: texts and strokes the tutor places on a 100×100 grid.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, GREY, H, INK, inlineMath, runWidth, runs, target, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function diagram(v: Visual<"diagram">, { top, board }: Frame) {
  if (!Array.isArray(v.items) || v.items.length > 8) throw new Error("Invalid diagram");
  const seen = new Set();
  return v.items.map(({ part, shape, points, label }) => {
    if (!/^d[1-8]$/.test(part) || seen.has(part) || !Array.isArray(points) || points.length > 12 ||
        !points.every(p => Array.isArray(p) && p.length === 2 &&
          p.every(n => Number.isInteger(n) && n >= 0 && n <= 100))) throw new Error("Invalid diagram item");
    seen.add(part);
    const locations = points.map(([x, y]) => [32 + x * (W - 64) / 100, top + 20 + y * (H - top - 52) / 100]);
    const animated = board?.drawParts?.includes(part);
    let body, hit;
    if (shape === "text" && points.length === 1 && typeof label === "string" && label.length <= 96) {
      const [x, y] = locations[0];
      const size = fitted(label, 28, W - 80);
      const width = Math.min(W - 60, runs(label).reduce((sum, run) => sum + runWidth(run, size), 0));
      const centre = Math.max(24 + width / 2, Math.min(W - 24 - width / 2, x));
      body = `<g${animated ? ' data-board-draw="text"' : ""}>${inlineMath(centre, y, label, size)}</g>`;
      hit = `rect x="${centre - width / 2 - 5}" y="${y - size - 8}" width="${width + 10}" height="${size * 1.7}"`;
    } else {
      if (shape === "stroke" && points.length >= 2) {
        hit = `polyline points="${locations.map(p => p.join(",")).join(" ")}"`;
      } else if (["line", "arrow", "box", "ellipse"].includes(shape) && points.length === 2) {
        const [[x1, y1], [x2, y2]] = locations;
        if (shape === "ellipse") hit = `ellipse cx="${(x1 + x2) / 2}" cy="${(y1 + y2) / 2}" rx="${Math.abs(x2 - x1) / 2}" ry="${Math.abs(y2 - y1) / 2}"`;
        else if (shape === "box") hit = `rect x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}"`;
        else hit = `line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`;
      } else throw new Error("Invalid diagram geometry");
      body = `<${hit} fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"${shape === "arrow" ? ' marker-end="url(#arrow)"' : ""}${animated ? ' pathLength="1" data-board-draw="stroke"' : ""}/>`;
    }
    const description = shape === "text" ? label : wordsIn(board?.language, `first.board_${shape}`);
    if (!board) {
      const marker = v.mark === part ? `<${hit} fill="none" stroke="${GREY}" stroke-width="9" stroke-dasharray="6 5"/>` : "";
      return marker + body;
    }
    return body + target(part, `${part}. ${description}`, hit, board);
  }).join("");
}
