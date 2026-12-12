// The coordinate plane's data (contracts/visuals/visual.v1.schema.json, kind
// coordinate_plane) and where its numbers land on the 800×480 board: which
// ticks and grid lines there are, and the scale from the plane's units to the
// board's. The drawing (./coordinate-plane.ts) and anything that lets a child
// move a point on it share this, so a point is always where its numbers say.
import { H, numericLabel, places, SPACE, textWidth, TYPE, W } from "./design.ts";

export type Coordinates = [number, number];
type Weight = "thin" | "medium" | "thick";
type Line = { style?: "solid" | "dashed"; weight?: Weight };
type Area = { style?: "solid" | "dashed" | "none"; weight?: Weight; fill?: "none" | "white" | "translucent" | "solid" };

/** A figure drawn in the plane and never moved: Perseus's locked figures. */
export type PlaneFigure = { label?: string; color?: "black" | "grey" } & (
  | { type: "point"; coord: Coordinates; showCoords?: boolean; filled?: boolean }
  | ({ type: "segment" | "line" | "ray"; points: Coordinates[]; dots?: boolean } & Line)
  | ({ type: "vector"; points: Coordinates[] } & Line)
  | ({ type: "polygon"; points: Coordinates[]; dots?: boolean } & Area)
  | ({ type: "circle"; coord: Coordinates; radius: number } & Area)
  | ({ type: "ellipse"; coord: Coordinates; radii: Coordinates; angle?: number } & Area)
  | ({ type: "function"; equation: string; axis?: "x" | "y"; domain?: Coordinates } & Line)
  | { type: "label"; coord: Coordinates; label: string; size?: "small" | "medium" | "large" }
);

export type Plane = {
  range?: [Coordinates, Coordinates];
  step?: Coordinates;
  gridStep?: Coordinates;
  markings?: "graph" | "grid" | "axes" | "none";
  labels?: [string, string];
  labelLocation?: "onAxis" | "alongEdge";
  showAxisArrows?: { xMin?: boolean; xMax?: boolean; yMin?: boolean; yMax?: boolean };
  showAxisTicks?: { x?: boolean; y?: boolean };
  snapStep?: Coordinates;
  showTooltips?: boolean;
};

export type CoordinatePlane = { plane?: Plane; figures: PlaneFigure[] };

// Text on the plane is the design system's smallest readable size (13 CSS
// px on a phone): numbers are thinned to fit, never shrunk. A label figure
// may be written larger.
export const SIZE = { tick: TYPE.min, name: TYPE.label, small: TYPE.min, medium: TYPE.min, large: TYPE.body } as const;
const PAD = SPACE.edge;
// How far an axis runs past the grid to carry its arrow.
export const ARROW = 16;
// The gap between an axis or tick and the number written beside it.
const GAP = 8;

export type Settings = Required<Omit<Plane, "showAxisArrows" | "showAxisTicks" | "snapStep" | "showTooltips">> & {
  arrows: Required<NonNullable<Plane["showAxisArrows"]>>;
  ticks: Required<NonNullable<Plane["showAxisTicks"]>>;
};

/**
 * The plane with every option set. Where it differs from Khan Academy's
 * Perseus graph it is for a school exercise: the first quadrant from 0 to 10
 * (Perseus: -10 to 10), and arrows only where an axis goes on past the grid,
 * so no arrow points back at the origin of a first-quadrant grid.
 */
export function settings(plane: Plane = {}): Settings {
  const range = plane.range ?? [[0, 10], [0, 10]];
  const step = plane.step ?? [1, 1];
  return {
    range,
    step,
    gridStep: plane.gridStep ?? step,
    markings: plane.markings ?? "graph",
    labels: plane.labels ?? ["x", "y"],
    labelLocation: plane.labelLocation ?? "onAxis",
    arrows: {
      xMin: plane.showAxisArrows?.xMin ?? range[0][0] < 0,
      xMax: plane.showAxisArrows?.xMax ?? true,
      yMin: plane.showAxisArrows?.yMin ?? range[1][0] < 0,
      yMax: plane.showAxisArrows?.yMax ?? true,
    },
    ticks: { x: plane.showAxisTicks?.x ?? true, y: plane.showAxisTicks?.y ?? true },
  };
}

/** A number as the board writes it: a true minus sign and the session's decimal mark. */
export function written(n: number, language?: string) {
  const value = Number(n.toFixed(6));
  return numericLabel(String(Object.is(value, -0) ? 0 : value).replace("-", "−"), language);
}

/** Every multiple of `step` from `start` to `end`, without a float's noise (0.1 × 3 is 0.3). */
export function multiples(start: number, end: number, step: number) {
  const decimals = Math.min(20, places(step));
  const out: number[] = [];
  for (let k = Math.ceil(start / step - 1e-9); k <= Math.floor(end / step + 1e-9); k++) {
    out.push(Number((k * step).toFixed(decimals)));
  }
  return out;
}

export type Box = { left: number; right: number; top: number; bottom: number };

/** Where a text is drawn, by the board's own estimate of a glyph (board-svg.ts). */
export function textBox(x: number, y: number, value: string, size: number, anchor: "start" | "middle" | "end" = "middle"): Box {
  const width = textWidth(value, size);
  const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  return { left, right: left + width, top: y - size * 0.72, bottom: y + size * 0.2 };
}

export const overlaps = (a: Box, b: Box) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

/** Which side of the grid, if any, an axis's numbers go when the axis itself is not in view. */
type Side = "axis" | "before" | "after";
const side = ([start, end]: Coordinates): Side => (start < 0 && end > 0 ? "axis" : start >= 0 ? "before" : "after");

export type Geometry = {
  settings: Settings;
  /** The grid on the board: the range's corners in board units. */
  plot: Box;
  /** Board units per plane unit, across and up. */
  sx: number;
  sy: number;
  x: (n: number) => number;
  y: (n: number) => number;
  /** Ticks and grid lines on each axis, in plane units. */
  ticks: [number[], number[]];
  grid: [number[], number[]];
  /**
   * Where each axis's numbers are written: along the axis when it crosses the
   * grid, else along the edge nearest it, as Perseus pins them.
   */
  numbers: { x: { y: number; below: boolean }; y: { x: number; left: boolean } };
  /** Whether each axis line is in view: x is the line y = 0, y the line x = 0. */
  axes: { x: boolean; y: boolean };
};

/** Lays the plane out on the board under the title (`top`). */
export function geometry(plane: Plane | undefined, top: number, language?: string): Geometry {
  const s = settings(plane);
  const [[x0, x1], [y0, y1]] = s.range;
  const [xName, yName] = s.labels;
  const ticks: [number[], number[]] = [multiples(x0, x1, s.step[0]), multiples(y0, y1, s.step[1])];
  const axisLines = s.markings === "graph" || s.markings === "axes";
  const axes = { x: axisLines && y0 <= 0 && y1 >= 0, y: axisLines && x0 <= 0 && x1 >= 0 };
  const xSide = side([y0, y1]);
  const ySide = side([x0, x1]);
  const width = (values: number[]) => Math.max(0, ...values.map((n) => textWidth(written(n, language), SIZE.tick)));
  const yNumbers = s.ticks.y ? width(ticks[1]) : 0;
  const xNumbers = s.ticks.x ? width(ticks[0]) : 0;
  const nameWidth = (name: string) => textWidth(name, SIZE.name);
  const along = s.labelLocation === "alongEdge";

  // Room outside the grid for what is written around it. Things at different
  // heights beside the grid share the same width (max); along it, they add up.
  // The y name is written level over the top of its axis, or of the grid's
  // left edge along it (alongEdge), where it may stand out half its width.
  const yNameHalf = yName ? nameWidth(yName) / 2 : 0;
  const nameLeft = along || ySide === "before";
  const margin = {
    left: PAD + Math.max(
      ySide === "before" ? yNumbers + GAP * 2 : 0,
      nameLeft ? yNameHalf : 0,
      axes.x && s.arrows.xMin ? ARROW : 0,
      xNumbers / 2,
    ),
    right: PAD + Math.max(
      ySide === "after" ? yNumbers + GAP * 2 : 0,
      !along && ySide === "after" ? yNameHalf : 0,
      (axes.x && s.arrows.xMax ? ARROW : 0) + (!along && xName ? nameWidth(xName) + GAP * 2 : 0),
      xNumbers / 2,
    ),
    top: PAD + (xSide === "after" && s.ticks.x ? SIZE.tick + GAP * 2 : 0) + (axes.y && s.arrows.yMax ? ARROW : 0) +
      (yName ? SIZE.name + GAP : SIZE.tick / 2),
    bottom: PAD + (along && xName ? SIZE.name + GAP : 0) + Math.max(
      xSide === "before" && s.ticks.x ? SIZE.tick + GAP * 2 : 0,
      axes.y && s.arrows.yMin ? ARROW : 0,
      SIZE.tick / 2,
    ),
  };
  const room = { w: W - margin.left - margin.right, h: H - top - margin.top - margin.bottom };
  const [xs, ys] = [x1 - x0, y1 - y0];
  // One scale for both axes, so a square looks square and a circle is round,
  // unless that leaves the grid a sliver (x from 0 to 10 against y from 0 to
  // 100): then each axis fills a box at most half again as wide as it is tall,
  // as Perseus fills its square box whatever the range.
  const one = Math.min(room.w / xs, room.h / ys);
  const box = Math.min(room.w, room.h * 1.5);
  const equal = one * xs * one * ys >= 0.35 * box * room.h;
  const sx = equal ? one : box / xs;
  const sy = equal ? one : room.h / ys;
  const left = margin.left + (room.w - sx * (x1 - x0)) / 2;
  const plotTop = top + margin.top + (room.h - sy * (y1 - y0)) / 2;
  const plot = { left, right: left + sx * (x1 - x0), top: plotTop, bottom: plotTop + sy * (y1 - y0) };
  const x = (n: number) => plot.left + (n - x0) * sx;
  const y = (n: number) => plot.bottom - (n - y0) * sy;
  return {
    settings: s,
    plot,
    sx,
    sy,
    x,
    y,
    ticks,
    grid: [multiples(x0, x1, s.gridStep[0]), multiples(y0, y1, s.gridStep[1])],
    numbers: {
      x: xSide === "axis" ? { y: y(0), below: true } : { y: xSide === "before" ? plot.bottom : plot.top, below: xSide === "before" },
      y: ySide === "axis" ? { x: x(0), left: true } : { x: ySide === "before" ? plot.left : plot.right, left: ySide === "before" },
    },
    axes,
  };
}
