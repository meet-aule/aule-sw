// Invented coordinate planes (contracts/visuals, kind coordinate_plane) from a
// seeded generator, inside what the contract and the agent accept: ranges a
// school graph uses, figures on the grid inside the range, a few names each.
import type { Visual } from "../../web/src/board-types.ts";
import type { Coordinates, Plane, PlaneFigure } from "../../web/src/visuals/plane.ts";
import type { Random } from "./board-cases.ts";

type Range = [Coordinates, Coordinates];

const NAMES = ["A", "B", "C", "P", "Q", "A'", "B'", "P1", "eje", "M", "3,5", "r"];
const AXIS_NAMES = ["x", "y", "t", "días", "metros", "tiempo (s)", "", "litros"];
// Functions a lesson draws; some show nowhere in a small range, which the
// agent refuses and the page draws as nothing.
export const EQUATIONS = ["x", "2x + 1", "x^2", "-x + 3", "sqrt(x)", "|x - 2|", "1/x", "sin(x)", "0.5x^2 - 2", "2^x", "ln(x)", "tan(x)"];

/** A range for one axis, and a step that gives it at most 20 ticks. */
function axis(r: Random): { range: Coordinates; step: number } {
  const step = r.pick([1, 1, 1, 2, 5, 0.5, 10]);
  const kind = r.int(0, 3);
  const n = r.int(2, 20) * step;
  if (kind === 0) return { range: [0, n], step };
  if (kind === 1) return { range: [-n, n], step: n / step > 10 ? step * 2 : step };
  if (kind === 2) return { range: [-r.int(1, 6) * step, n], step };
  const start = r.int(1, 10) * step;
  return { range: [start, start + n], step };
}

/** A number on the plane's grid, or between two lines of it. */
function on(r: Random, [lo, hi]: Coordinates, step: number) {
  const half = step / 2;
  const k = r.int(Math.ceil(lo / half), Math.floor(hi / half));
  return Number((k * half).toFixed(6));
}

function point(r: Random, range: Range, steps: Coordinates): Coordinates {
  return [on(r, range[0], steps[0]), on(r, range[1], steps[1])];
}

function distinct(r: Random, range: Range, steps: Coordinates, count: number) {
  const seen = new Set<string>();
  const out: Coordinates[] = [];
  for (let tries = 0; out.length < count && tries < 200; tries++) {
    const p = point(r, range, steps);
    if (seen.has(String(p))) continue;
    seen.add(String(p));
    out.push(p);
  }
  return out;
}

const style = (r: Random) => r.pick(["solid", "dashed"] as const);
const look = (r: Random) => ({
  ...(r.chance(0.5) ? { label: r.pick(NAMES) } : {}),
  ...(r.chance(0.3) ? { color: r.pick(["black", "grey"] as const) } : {}),
});

function figure(r: Random, range: Range, steps: Coordinates): PlaneFigure | null {
  const type = r.pick(["point", "point", "segment", "line", "ray", "vector", "polygon", "circle", "ellipse", "function", "label"] as const);
  const [p, q] = distinct(r, range, steps, 2);
  if (!q) return null;
  switch (type) {
    case "point":
      return { type, coord: p, ...look(r), ...(r.chance(0.4) ? { showCoords: true } : {}), ...(r.chance(0.2) ? { filled: false } : {}) };
    case "segment":
    case "line":
    case "ray":
      return { type, points: [p, q], style: style(r), ...look(r), ...(r.chance(0.4) ? { dots: r.chance(0.5) } : {}) };
    case "vector":
      return { type, points: [p, q], ...look(r), weight: r.pick(["thin", "medium", "thick"] as const) };
    case "polygon": {
      // A triangle or a rectangle on the grid, which never cross themselves.
      const [[ax, ay], [bx, by]] = [p, q];
      if (ax === bx || ay === by) return null;
      const corners: Coordinates[] = r.chance(0.5) ? [[ax, ay], [bx, ay], [bx, by], [ax, by]] : [[ax, ay], [bx, ay], [ax, by]];
      return { type, points: corners, fill: r.pick(["none", "white", "translucent", "solid"] as const), ...look(r), ...(r.chance(0.5) ? { dots: true } : {}) };
    }
    case "circle":
      return { type, coord: p, radius: Math.max(steps[0], Math.abs(q[0] - p[0])), fill: r.pick(["none", "translucent"] as const), ...look(r) };
    case "ellipse":
      return { type, coord: p, radii: [steps[0] * r.int(1, 4), steps[1] * r.int(1, 3)], angle: r.pick([0, 30, 45, 90]), style: style(r), ...look(r) };
    case "function":
      return { type, equation: r.pick(EQUATIONS), style: style(r), ...look(r) };
    case "label":
      return { type, coord: p, label: r.pick(NAMES), size: r.pick(["small", "medium", "large"] as const) };
  }
}

/**
 * A plane with up to `most` figures: some with every option left out, some
 * with all set. `short` keeps to what a board holds at the readable size:
 * short axis names, a few figures.
 */
export function coordinatePlane(r: Random, most = 6, short = false): Visual<"coordinate_plane"> {
  // Now and then every option left out: the first quadrant from 0 to 10.
  const defaults = r.chance(0.15);
  const x = defaults ? { range: [0, 10] as Coordinates, step: 1 } : axis(r);
  const y = defaults ? x : r.chance(0.5) ? { ...x } : axis(r);
  const range: Range = [x.range, y.range];
  const steps: Coordinates = [x.step, y.step];
  const plane: Plane = defaults ? {} : { range, step: steps };
  // Half the step between grid lines only where that stays within 40 lines.
  const half = (a: { range: Coordinates; step: number }) => ((a.range[1] - a.range[0]) / a.step <= 20 ? r.pick([1, 2]) : 1);
  if (r.chance(0.3)) plane.gridStep = [x.step / half(x), y.step / half(y)];
  if (r.chance(0.3)) plane.markings = r.pick(["graph", "grid", "axes", "none"] as const);
  const names = short ? AXIS_NAMES.filter((name) => name.length <= 6) : AXIS_NAMES;
  if (r.chance(0.3)) plane.labels = [r.pick(names), r.pick(names)];
  if (r.chance(0.3)) plane.labelLocation = r.pick(["onAxis", "alongEdge"] as const);
  if (r.chance(0.2)) plane.showAxisArrows = { xMin: r.chance(0.5), xMax: r.chance(0.5), yMin: r.chance(0.5), yMax: r.chance(0.5) };
  if (r.chance(0.2)) plane.showAxisTicks = { x: r.chance(0.7), y: r.chance(0.7) };
  const figures: PlaneFigure[] = [];
  for (let i = r.int(0, most); i > 0; i--) {
    const made = figure(r, range, steps);
    if (made) figures.push(made);
  }
  const visual: Visual<"coordinate_plane"> = { kind: "coordinate_plane", figures };
  if (Object.keys(plane).length) visual.plane = plane;
  if (r.chance(0.5)) visual.title = r.pick(["Plano cartesiano", "Ubica los puntos", "Simetría", "Gráfica de una función"]);
  return visual;
}

/** A plane with no more text than a board holds at the readable size (board-cases.ts, `readable`). */
export const readablePlane = (r: Random) => coordinatePlane(r, 3, true);
