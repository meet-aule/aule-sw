// A graph a student draws on a coordinate plane (respond {mode}): how many
// points it takes, where a point may stop, which places it may not take, and
// the graph its points draw, as Khan Academy's Perseus interactive graph
// draws each of its graph types with kmath's coefficients. The agent scores
// the same points (apps/agent/src/aule_agent/board_answers/coordinate_plane.py),
// and refuses a state this would never let the student make.
import { GREY, INK, rounded as r } from "./design.ts";
import { clipped, curve, ellipse, head, writing } from "./coordinate-plane.ts";
import type { Coordinates, Geometry, Plane } from "./plane.ts";
import { SIZE, written } from "./plane.ts";

export const MODES = [
  "point", "segment", "linear", "linear_system", "ray", "vector", "circle", "polygon",
  "angle", "quadratic", "sinusoid", "tangent", "exponential", "logarithm", "absolute_value",
] as const;
export type Mode = (typeof MODES)[number];

/** The respond of a plane, as the contract has it; read field by field from the wire. */
export type GraphRespond = {
  mode: Mode;
  count?: number;
  unlimited?: boolean;
  match?: string;
  showAngles?: boolean;
  showSides?: boolean;
  allowReflexAngles?: boolean;
};

export function graphRespond(raw: unknown): GraphRespond | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!MODES.includes(r.mode as Mode)) return null;
  const flag = (name: string) => (r[name] === true ? true : undefined);
  return {
    mode: r.mode as Mode,
    count: Number.isInteger(r.count) ? (r.count as number) : undefined,
    unlimited: flag("unlimited"),
    match: typeof r.match === "string" ? r.match : undefined,
    showAngles: flag("showAngles"),
    showSides: flag("showSides"),
    allowReflexAngles: flag("allowReflexAngles"),
  };
}

// Points each graph takes, as Perseus's types have them; unlimited stops at 12.
const FIXED: Partial<Record<Mode, number>> = {
  linear: 2, linear_system: 4, ray: 2, vector: 2, circle: 2, angle: 3,
  quadratic: 3, sinusoid: 2, tangent: 2, exponential: 2, logarithm: 2, absolute_value: 2,
};
export const MOST_POINTS = 12;

/** The fewest points that make the graph whole, and the most it takes. */
export function counts(respond: GraphRespond): { least: number; most: number } {
  const fixed = FIXED[respond.mode];
  if (fixed) return { least: fixed, most: fixed };
  if (respond.mode === "point") return respond.unlimited ? { least: 1, most: MOST_POINTS } : { least: respond.count ?? 1, most: respond.count ?? 1 };
  if (respond.mode === "segment") return { least: 2 * (respond.count ?? 1), most: 2 * (respond.count ?? 1) };
  return respond.unlimited ? { least: 3, most: MOST_POINTS } : { least: respond.count ?? 3, most: respond.count ?? 3 };
}

/**
 * Where a point may stop: multiples of the plane's snapStep (its gridStep,
 * else its step, when left out) inside its range. Perseus snaps to halves by
 * default; a child puts a point where two grid lines cross.
 */
export function snapStep(plane: Plane | undefined): Coordinates {
  const step = plane?.step ?? [1, 1];
  return plane?.snapStep ?? plane?.gridStep ?? step;
}

/** The nearest place a point may stop at on one axis, without a float's noise. */
export function snapped(value: number, step: number, [low, high]: Coordinates) {
  const k = Math.max(Math.ceil(low / step - 1e-9), Math.min(Math.floor(high / step + 1e-9), Math.round(value / step)));
  return Number((k * step).toFixed(10));
}

const same = (a: Coordinates, b: Coordinates) => a[0] === b[0] && a[1] === b[1];

/**
 * Whether these points (some of the graph's, in order, as placed so far) and
 * asymptote draw something the graph can be: the screen never lets a point
 * go where the agent would refuse the state.
 */
export function allowed(mode: Mode, points: Coordinates[], asymptote: number | null): boolean {
  if (mode === "point" || mode === "polygon") {
    return points.every((p, i) => points.findIndex((q) => same(p, q)) === i);
  }
  if (["segment", "linear", "linear_system", "ray", "vector", "circle"].includes(mode)) {
    for (let i = 0; i + 1 < points.length; i += 2) if (same(points[i], points[i + 1])) return false;
    return true;
  }
  if (mode === "angle") return !(points[1] && ((points[0] && same(points[0], points[1])) || (points[2] && same(points[2], points[1]))));
  const xs = points.map(([x]) => x);
  if (new Set(xs).size < xs.length) return false;
  if (mode === "exponential" || mode === "logarithm") {
    const along = mode === "exponential" ? 1 : 0;
    if (asymptote === null) return true;
    const sides = points.map((p) => Math.sign(p[along] - asymptote));
    if (sides.includes(0) || new Set(sides).size > 1) return false;
    if (mode === "logarithm" && points.length === 2 && points[0][1] === points[1][1]) return false;
  }
  return true;
}

/** The function each curved graph draws through its points: kmath's coefficients. */
export function curveOf(mode: Mode, points: Coordinates[], asymptote: number | null): ((x: number) => number) | null {
  if (mode === "quadratic" && points.length === 3) {
    const [[x1, y1], [x2, y2], [x3, y3]] = points;
    const d = (x1 - x2) * (x1 - x3) * (x2 - x3);
    if (!d) return null;
    const a = (x3 * (y2 - y1) + x2 * (y1 - y3) + x1 * (y3 - y2)) / d;
    const b = (x3 * x3 * (y1 - y2) + x2 * x2 * (y3 - y1) + x1 * x1 * (y2 - y3)) / d;
    const c = (x2 * x3 * (x2 - x3) * y1 + x3 * x1 * (x3 - x1) * y2 + x1 * x2 * (x1 - x2) * y3) / d;
    return (x) => a * x * x + b * x + c;
  }
  if ((mode === "sinusoid" || mode === "tangent") && points.length === 2) {
    const [[x1, y1], [x2, y2]] = points;
    if (x1 === x2) return null;
    // From the midline through the next peak (a quarter period), as Perseus has it.
    const omega = Math.PI / ((mode === "sinusoid" ? 2 : 4) * (x2 - x1));
    const wave = mode === "sinusoid" ? Math.sin : Math.tan;
    return (x) => (y2 - y1) * wave(omega * x - x1 * omega) + y1;
  }
  if (mode === "absolute_value" && points.length === 2) {
    const [[h, v], [x, y]] = points;
    if (x === h) return null;
    const m = (y - v) / Math.abs(x - h);
    return (t) => m * Math.abs(t - h) + v;
  }
  if ((mode === "exponential" || mode === "logarithm") && points.length === 2 && asymptote !== null) {
    if (!allowed(mode, points, asymptote)) return null;
    // A logarithm is an exponential with x and y swapped (kmath).
    const [[x1, y1], [x2, y2]] = mode === "exponential" ? points : points.map(([x, y]): Coordinates => [y, x]);
    const b = Math.log((y1 - asymptote) / (y2 - asymptote)) / (x1 - x2);
    const a = (y1 - asymptote) / Math.exp(b * x1);
    if (mode === "exponential") return (x) => a * Math.exp(b * x) + asymptote;
    // x = a·e^(b·y) + c, so y = ln((x − c) / a) / b: NaN on the asymptote's other side.
    return (x) => Math.log((x - asymptote) / a) / b;
  }
  return null;
}

// The student's graph is drawn thick, over the fixed figures, in black; the
// second line of a system is dashed, so the panel's greys tell them apart.
const PEN = ` stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"`;
const STROKE = `${PEN} fill="none"`;
const pathOf = (points: Coordinates[], closed = false) => `M ${points.map(([x, y]) => `${r(x)} ${r(y)}`).join(" L ")}${closed ? " Z" : ""}`;
const segment = ([ax, ay]: Coordinates, [bx, by]: Coordinates, extra = "") =>
  `<line x1="${r(ax)}" y1="${r(ay)}" x2="${r(bx)}" y2="${r(by)}"${STROKE}${extra}/>`;

function line(g: Geometry, p: Coordinates, q: Coordinates, from: number, dashed = false) {
  const ends = clipped(g, p, q, from, Infinity);
  if (!ends) return "";
  const [[ax, ay], [bx, by]] = ends;
  let out = segment([ax, ay], [bx, by], dashed ? ' stroke-dasharray="12 8"' : "");
  out += head(bx, by, bx - ax, by - ay, INK);
  if (from === -Infinity) out += head(ax, ay, ax - bx, ay - by, INK);
  return out;
}

/** Degrees at `vertex` from the side through `a` to the side through `b`, as kmath measures. */
export function angleAt(a: Coordinates, vertex: Coordinates, b: Coordinates, reflex: boolean) {
  const turn = (p: Coordinates) => (Math.atan2(p[1] - vertex[1], p[0] - vertex[0]) * 180) / Math.PI;
  const measure = (((turn(b) - turn(a)) % 360) + 360) % 360;
  return reflex ? measure : Math.min(measure, 360 - measure);
}

/** A length or an angle as a school writes it: whole, or ≈ to one decimal. */
function measured(value: number, language: string | undefined, unit = "") {
  const whole = Math.round(value);
  return Math.abs(value - whole) < 1e-9 ? `${written(whole, language)}${unit}` : `≈ ${written(Math.round(value * 10) / 10, language)}${unit}`;
}

/** The student's graph, without its points, as SVG over the plane. */
export function drawGraph(g: Geometry, respond: GraphRespond, points: Coordinates[], asymptote: number | null, clip: string, language?: string) {
  const { mode } = respond;
  const { least } = counts(respond);
  const px = ([x, y]: Coordinates): Coordinates => [g.x(x), g.y(y)];
  let out = "";
  if (mode === "segment") {
    for (let i = 0; i + 1 < points.length; i += 2) out += segment(px(points[i]), px(points[i + 1]));
    return out;
  }
  if (mode === "linear" || mode === "linear_system") {
    for (let i = 0; i + 1 < points.length; i += 2) out += line(g, points[i], points[i + 1], -Infinity, i > 0);
    return out;
  }
  if (mode === "ray" && points.length === 2) return line(g, points[0], points[1], 0);
  if (mode === "vector" && points.length === 2) {
    const [[ax, ay], [bx, by]] = points.map(px);
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const [ex, ey] = [bx - ((bx - ax) * 14) / length, by - ((by - ay) * 14) / length];
    return segment([ax, ay], [ex, ey]) + head(bx, by, bx - ax, by - ay, INK);
  }
  if (mode === "circle" && points.length === 2) {
    const [[cx, cy], [ex, ey]] = points;
    const radius = Math.hypot(ex - cx, ey - cy);
    const outline = ellipse(g, [cx, cy], [radius, radius], 0);
    return `<path d="${pathOf(outline, true)}"${STROKE} clip-path="url(#${clip})"/>`;
  }
  if (mode === "polygon" && points.length >= 2) {
    const corners = points.map(px);
    const closed = points.length >= least;
    // Closed, it is lightly filled: on the panel that is its grey, and the grid shows through on the web.
    out += `<path d="${pathOf(corners, closed)}"${PEN}${closed ? ` fill="${INK}" fill-opacity="0.3"` : ' fill="none"'}/>`;
    if (closed && respond.showSides) {
      // Just outside each side, away from the middle of the shape.
      const [cx, cy] = [corners.reduce((sum, [x]) => sum + x, 0) / corners.length, corners.reduce((sum, [, y]) => sum + y, 0) / corners.length];
      points.forEach((p, i) => {
        const q = points[(i + 1) % points.length];
        const [ax, ay] = px(p), [bx, by] = px(q);
        const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
        const length = Math.hypot(bx - ax, by - ay) || 1;
        let [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
        if (nx * (mx - cx) + ny * (my - cy) < 0) [nx, ny] = [-nx, -ny];
        out += writing(mx + nx * SIZE.small * 0.75, my + ny * SIZE.small * 0.75 + SIZE.small * 0.3, measured(Math.hypot(q[0] - p[0], q[1] - p[1]), language), SIZE.small, { anchor: "middle", fill: GREY });
      });
    }
    if (closed && respond.showAngles) {
      points.forEach((p, i) => {
        const before = points[(i + points.length - 1) % points.length], after = points[(i + 1) % points.length];
        const [vx, vy] = px(p);
        const [cx, cy] = px([(before[0] + after[0]) / 2, (before[1] + after[1]) / 2]);
        const d = Math.hypot(cx - vx, cy - vy) || 1;
        out += writing(vx + ((cx - vx) / d) * 30, vy + ((cy - vy) / d) * 30 + SIZE.small * 0.3, measured(angleAt(before, p, after, false), language, "°"), SIZE.small, { anchor: "middle", fill: GREY });
      });
    }
    return out;
  }
  if (mode === "angle" && points.length === 3) {
    const [a, vertex, b] = points;
    out += line(g, vertex, a, 0) + line(g, vertex, b, 0);
    if (respond.showAngles) {
      const [vx, vy] = px(vertex);
      out += writing(vx + 12, vy - 12, measured(angleAt(a, vertex, b, respond.allowReflexAngles ?? false), language, "°"), SIZE.medium, { fill: INK });
    }
    return out;
  }
  const f = curveOf(mode, points, asymptote);
  if ((mode === "exponential" || mode === "logarithm") && asymptote !== null) {
    const ends: [Coordinates, Coordinates] = mode === "exponential"
      ? [[g.plot.left, g.y(asymptote)], [g.plot.right, g.y(asymptote)]]
      : [[g.x(asymptote), g.plot.top], [g.x(asymptote), g.plot.bottom]];
    out += `<line class="plane-asymptote" x1="${r(ends[0][0])}" y1="${r(ends[0][1])}" x2="${r(ends[1][0])}" y2="${r(ends[1][1])}" stroke="${GREY}" stroke-width="3" stroke-dasharray="10 8"/>`;
  }
  if (f) {
    const { d } = curve(g, f, "x", undefined);
    if (d) out += `<path d="${d}"${STROKE} clip-path="url(#${clip})"/>`;
  }
  return out;
}
