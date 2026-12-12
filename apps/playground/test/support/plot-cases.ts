// Invented plots (contracts/visuals, kind plot) from the seeded generator of
// board-cases.ts, inside what the contract and the agent accept: a value per
// category (one fewer in a histogram), none above the scale, at most 20 lines,
// and whole pictures or dots, at most 10 to a column. The words are made up.
// Only types come from the page: the browser specs load this file in Node,
// where the page's modules do not load (test/browser/board-layout.spec.ts).
import type { Visual } from "../../web/src/board-types.ts";
import type { Random } from "./board-cases.ts";

const CHARTS = ["bar", "line", "pic", "histogram", "dotplot"] as const;

/** A step of 1, 2 or 5 times a power of ten that reaches `top` in `lines` lines at most. */
function roundStep(top: number, lines: number) {
  for (let exponent = Math.floor(Math.log10(top / lines || 1)) - 1; ; exponent++) {
    for (const times of [1, 2, 5]) {
      const step = exponent < 0 ? times / 10 ** -exponent : times * 10 ** exponent;
      if (step * lines >= top) return step;
    }
  }
}
const PICTURES = ["🦕", "⚽", "✏️", "⭐", "🃏", "🍎", "🍬", "🎈", "🪙", "🪁"];
const NAMES = ["Lun", "Mar", "Mié", "Jue", "Vie", "Ana", "Beto", "rojas", "azules", "Ñandú", "Árbol", "grupo", "12", "7.5", "3/4"];

/** A made-up name of 1 to `most` characters with no space at either end. */
function name(r: Random, most: number) {
  let out = r.pick(NAMES);
  const length = r.int(1, most);
  while (out.length < length) out += " " + r.pick(NAMES);
  return out.slice(0, length).trim() || "?";
}

export function plotCase(r: Random, chart: Visual<"plot">["chart"] = r.pick(CHARTS)): Visual<"plot"> {
  const most = chart === "histogram" ? 9 : chart === "dotplot" ? 21 : 8;
  const count = r.int(chart === "histogram" ? 2 : 1, most);
  const wanted = chart === "histogram" ? count - 1 : count;
  // A dot plot or a histogram is often over numbers, as their editor's "set from scale" makes them.
  const numbered = (chart === "dotplot" || chart === "histogram") && r.chance(0.6);
  const start = r.pick([0, 1, 10, 120, 1990]);
  const by = r.pick([1, 2, 5, 0.5]);
  const categories = Array.from({ length: count }, (_, i) => (numbered ? String(start + i * by) : name(r, 16)));
  const visual: Visual<"plot"> = { kind: "plot", chart, categories, values: [] };
  if (chart === "pic" || chart === "dotplot") {
    const step = r.chance(0.7) ? r.pick([1, 2, 5, 10, 0.5, 0.25, 1000]) : 1;
    if (step !== 1 || r.chance(0.5)) visual.scaleY = step;
    const tiles = r.int(1, 10);
    visual.values = Array.from({ length: wanted }, () => r.int(0, tiles) * step);
    if (r.chance(0.5)) visual.maxY = tiles * step;
  } else {
    // Values share a few sizes, so neighbours stand level, as in a lesson.
    const sizes = Array.from({ length: r.int(1, 3) }, () => r.pick([
      r.int(0, 20), r.int(0, 1000), r.int(0, 1_000_000), r.int(0, 1000) / 4, r.int(0, 10 ** 6) / 10 ** 4, r.int(1, 9) / 3,
    ]));
    visual.values = Array.from({ length: wanted }, () => r.pick(sizes));
    let top = Math.max(...visual.values);
    if (r.chance(0.5)) visual.maxY = top = Math.min(1_000_000, top * r.pick([1, 1.25, 2])) || r.int(1, 10);
    // A round scale of 10 or 20 lines at most.
    if (r.chance(0.5)) visual.scaleY = roundStep(top, r.pick([10, 20]));
  }
  if (r.chance(0.3)) visual.labelInterval = r.int(1, 20);
  if (r.chance(0.5)) visual.xLabel = name(r, 32);
  if (r.chance(0.5)) visual.yLabel = name(r, 32);
  if (chart === "pic") visual.picture = r.pick(PICTURES);
  if (r.chance(0.4)) visual.title = name(r, 80);
  return visual;
}

const SHORT_NAMES = ["Lun", "Mar", "Ana", "Beto", "rojas", "azul", "día 3", "12", "x", "total", "Sol", "río"];
const AXES = ["Día", "Libros", "Mes", "Puntos", "Litros", "Estudiantes", "Votos", "cm"];

/**
 * A plot with no more text than the board holds at the design system's
 * smallest size (TYPE.min): short names, a short title and axes' names, and
 * an axis of numbers of a few digits. Every text of these is drawn that large.
 */
export function readablePlot(r: Random): Visual<"plot"> {
  const visual = plotCase(r);
  const count = visual.categories.length;
  const numbered = /^\d/.test(visual.categories[0] ?? "") && visual.chart !== "bar" && visual.chart !== "line" && visual.chart !== "pic";
  const start = r.pick([0, 1, 10, 120]);
  const by = r.pick([1, 2, 5]);
  visual.categories = Array.from({ length: count }, (_, i) => (numbered ? String(start + i * by) : r.pick(SHORT_NAMES)));
  for (const field of ["xLabel", "yLabel"] as const) if (visual[field]) visual[field] = r.pick(AXES);
  if (visual.title) visual.title = name(r, 36);
  return visual;
}
