// A coordinate plane: a grid, its axes and numbers, and fixed figures on it,
// as Khan Academy's Perseus interactive graph draws them with its locked
// figures. Black and one grey on white, so the e-ink panel's four greys show
// it whole: a second group of figures is grey or dashed, never a colour.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, GLYPH, GREY, H, INK, numericLabel, rounded as r, W } from "./design.ts";
import { equation } from "./expression.ts";
import { ARROW, type Box, type Coordinates, type Geometry, geometry, overlaps, type PlaneFigure, SIZE, textBox, written } from "./plane.ts";
import type { Frame } from "./types.ts";

const STROKE = { thin: 2.5, medium: 4, thick: 6 } as const;
const DASH = ' stroke-dasharray="12 8"';
const POINT = 8;
const DOT = 6;
// How long a tick is on each side of its axis.
const TICK = 6;

const ink = (f: { color?: "black" | "grey" }) => (f.color === "grey" ? GREY : INK);

/** Text with a white edge, so a number stays readable where it crosses a grid line. */
export function writing(x: number, y: number, value: string, size: number, { anchor = "start", fill = INK, rotate = false } = {}) {
  const turn = rotate ? ` transform="rotate(-90 ${r(x)} ${r(y)})"` : "";
  return `<text x="${r(x)}" y="${r(y)}" font-size="${size}" font-weight="600" text-anchor="${anchor}" fill="${fill}" stroke="#fff" stroke-width="${size / 5}" stroke-linejoin="round" paint-order="stroke"${turn}>${escape(value)}</text>`;
}

/** An arrow's head with its tip at (x, y), pointing along (dx, dy). */
export function head(x: number, y: number, dx: number, dy: number, fill: string, size = 16) {
  const d = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / d, dy / d];
  const [bx, by] = [x - ux * size, y - uy * size];
  const [nx, ny] = [-uy * size * 0.4, ux * size * 0.4];
  return `<path d="M ${r(x)} ${r(y)} L ${r(bx + nx)} ${r(by + ny)} L ${r(bx - nx)} ${r(by - ny)} Z" fill="${fill}"/>`;
}

// The smallest of 1, 2, 5, 10, 20, 50… at least `needed`: numbers are thinned
// to every second or fifth tick, so the ones written stay round.
function stride(needed: number) {
  for (let power = 1; ; power *= 10) {
    for (const m of [1, 2, 5]) if (m * power >= needed) return m * power;
  }
}

type Stroke = [Coordinates, Coordinates];

/** Whether the segment from a to b passes through the box. */
function crosses([[ax, ay], [bx, by]]: Stroke, box: Box) {
  let [lo, hi] = [0, 1];
  for (const [p, d, min, max] of [[ax, bx - ax, box.left, box.right], [ay, by - ay, box.top, box.bottom]]) {
    if (d === 0) {
      if (p < min || p > max) return false;
      continue;
    }
    const [t1, t2] = [(min - p) / d, (max - p) / d];
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  return hi >= lo;
}

/** Texts placed so far, so that none is written over another, and the figures' strokes. */
class Room {
  placed: Box[] = [];
  strokes: Stroke[] = [];
  readonly bounds: Box;
  constructor(bounds: Box) {
    this.bounds = bounds;
  }
  fits(box: Box, clearOfStrokes = false) {
    const b = this.bounds;
    return box.left >= b.left && box.right <= b.right && box.top >= b.top && box.bottom <= b.bottom &&
      !this.placed.some((other) => overlaps(other, box)) && !(clearOfStrokes && this.strokes.some((s) => crosses(s, box)));
  }
  take(box: Box) {
    this.placed.push(box);
  }
  /** A figure's outline, as board points in order: names keep off it where they can. */
  stroke(points: Coordinates[], closed = false) {
    for (let i = 0; i + 1 < points.length; i++) this.strokes.push([points[i], points[i + 1]]);
    if (closed && points.length > 2) this.strokes.push([points[points.length - 1], points[0]]);
  }
}

// Eight places around an anchor, the first given first: a name goes at the
// first one where it is on the board and clear of every other text and point.
const AROUND: Coordinates[] = [[1, -1], [-1, -1], [1, 1], [-1, 1], [1, 0], [-1, 0], [0, -1], [0, 1]];

function besides(room: Room, x: number, y: number, value: string, size: number, gap: number, order: Coordinates[] = AROUND) {
  const width = value.length * size * GLYPH;
  const height = size * 0.92;
  const at = (box: Box) => {
    room.take(box);
    return { x: box.left, y: box.top + size * 0.72 };
  };
  // Right beside it, clear of every stroke; then over a stroke, which its
  // white edge keeps readable; only then further out, where it is clear.
  for (const clear of [true, false]) {
    for (const reach of [gap, gap + 10, gap + 24]) {
      for (const [dx, dy] of order) {
        const left = dx > 0 ? x + reach : dx < 0 ? x - reach - width : x - width / 2;
        const top = dy > 0 ? y + reach : dy < 0 ? y - reach - height : y - height / 2;
        const box = { left, right: left + width, top, bottom: top + height };
        if (room.fits(box, clear)) return at(box);
      }
    }
  }
  for (let reach = 40; reach <= 320; reach += 20) {
    for (let k = 0; k < 16; k++) {
      const turn = (k / 16) * 2 * Math.PI;
      const left = x + reach * Math.cos(turn) - width / 2;
      const top = y - reach * Math.sin(turn) - height / 2;
      const box = { left, right: left + width, top, bottom: top + height };
      if (room.fits(box)) return at(box);
    }
  }
  // Nowhere clear: where it was asked first, kept on the board.
  const [dx, dy] = order[0];
  const left = Math.max(room.bounds.left, Math.min(room.bounds.right - width, dx > 0 ? x + gap : dx < 0 ? x - gap - width : x - width / 2));
  const top = Math.max(room.bounds.top, Math.min(room.bounds.bottom - height, dy > 0 ? y + gap : dy < 0 ? y - gap - height : y - height / 2));
  return at({ left, right: left + width, top, bottom: top + height });
}

/** Where a straight figure through p and q is in view, as two ends on the board. */
export function clipped(g: Geometry, p: Coordinates, q: Coordinates, from: number, to: number): [Coordinates, Coordinates] | null {
  let lo = from;
  let hi = to;
  for (const axis of [0, 1]) {
    const d = q[axis] - p[axis];
    const [min, max] = g.settings.range[axis];
    if (d === 0) {
      if (p[axis] < min || p[axis] > max) return null;
      continue;
    }
    const [a, b] = [(min - p[axis]) / d, (max - p[axis]) / d];
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  if (!(hi >= lo)) return null;
  const at = (t: number): Coordinates => [g.x(p[0] + t * (q[0] - p[0])), g.y(p[1] + t * (q[1] - p[1]))];
  return [at(lo), at(hi)];
}

/**
 * The curve of y = f(x) (or x = f(y)) as a path, sampled once per board unit.
 * Values far off the grid are held just past it, as Perseus clamps them, and
 * the pen lifts where the function has no value or leaps across the grid
 * between two samples (an asymptote, as in 1/x), instead of joining the ends.
 */
export function curve(g: Geometry, f: (n: number) => number, axis: "x" | "y", domain: Coordinates | undefined) {
  const index = axis === "x" ? 0 : 1;
  const along = g.settings.range[index];
  const across = g.settings.range[1 - index];
  const start = Math.max(domain?.[0] ?? -Infinity, along[0]);
  const end = Math.min(domain?.[1] ?? Infinity, along[1]);
  if (!(end > start)) return { d: "", last: null, pieces: [] };
  const scale = axis === "x" ? g.sx : g.sy;
  const n = Math.min(1600, Math.max(2, Math.ceil((end - start) * scale)));
  const span = across[1] - across[0];
  const [lo, hi] = [across[0] - span, across[1] + span];
  const off = (v: number) => (v > across[1] ? 1 : v < across[0] ? -1 : 0);
  let d = "";
  let pen = false;
  let before: { t: number; v: number } | null = null;
  let last: Coordinates | null = null;
  // What of it is in view, piece by piece, for the names to keep off.
  const pieces: Coordinates[][] = [];
  let inView = false;
  for (let i = 0; i <= n; i++) {
    const t = start + ((end - start) * i) / n;
    const v = f(t);
    if (!Number.isFinite(v)) {
      pen = false;
      before = null;
      continue;
    }
    if (before && off(before.v) * off(v) < 0) {
      const middle = f((before.t + t) / 2);
      if (!(Number.isFinite(middle) && middle >= Math.min(before.v, v) && middle <= Math.max(before.v, v))) pen = false;
    }
    const held = Math.max(lo, Math.min(hi, v));
    const [px, py] = axis === "x" ? [g.x(t), g.y(held)] : [g.x(held), g.y(t)];
    d += `${pen ? " L" : " M"} ${r(px)} ${r(py)}`;
    if (off(v) === 0) {
      if (!pen || !inView) pieces.push([]);
      pieces[pieces.length - 1].push([px, py]);
      last = [px, py];
    }
    inView = off(v) === 0;
    pen = true;
    before = { t, v };
  }
  return { d: d.trim(), last, pieces };
}

/** The outline of an ellipse in the plane, turned `angle` degrees, as board points. */
export function ellipse(g: Geometry, [cx, cy]: Coordinates, [a, b]: Coordinates, angle: number): Coordinates[] {
  const turn = (angle * Math.PI) / 180;
  const points: Coordinates[] = [];
  for (let i = 0; i < 96; i++) {
    const t = (i / 96) * 2 * Math.PI;
    const [u, v] = [a * Math.cos(t), b * Math.sin(t)];
    points.push([g.x(cx + u * Math.cos(turn) - v * Math.sin(turn)), g.y(cy + u * Math.sin(turn) + v * Math.cos(turn))]);
  }
  return points;
}

function fillOf(f: { fill?: "none" | "white" | "translucent" | "solid"; color?: "black" | "grey" }) {
  // Translucent is light enough to see the grid through and dark enough that
  // the panel keeps it grey, not white: its four greys cut at a quarter.
  if (f.fill === "translucent") return ` fill="${ink(f)}" fill-opacity="${f.color === "grey" ? 0.6 : 0.3}"`;
  if (f.fill === "solid") return ` fill="${ink(f)}"`;
  return f.fill === "white" ? ' fill="#fff"' : ' fill="none"';
}

function strokeOf(f: { style?: "solid" | "dashed" | "none"; weight?: "thin" | "medium" | "thick"; color?: "black" | "grey" }) {
  if (f.style === "none") return ' stroke="none"';
  return ` stroke="${ink(f)}" stroke-width="${STROKE[f.weight ?? "medium"]}" stroke-linejoin="round"${f.style === "dashed" ? DASH : ""}`;
}

/**
 * The grid's own clip, named by where it is: two boards on one page (a
 * printed history) never clip to each other's, and two clips of one grid,
 * the drawing's and a widget's, are the same.
 */
export function clipOf({ plot }: Geometry) {
  const id = `plane-${r(plot.left)}-${r(plot.top)}-${r(plot.right)}-${r(plot.bottom)}`.replace(/\./g, "_");
  const def = `<clipPath id="${id}"><rect x="${r(plot.left)}" y="${r(plot.top)}" width="${r(plot.right - plot.left)}" height="${r(plot.bottom - plot.top)}"/></clipPath>`;
  return { id, def };
}

export function coordinatePlane(v: Visual<"coordinate_plane">, { top, language }: Frame) {
  const g = geometry(v.plane, top, language);
  const s = g.settings;
  const [[x0, x1], [y0, y1]] = s.range;
  const { plot } = g;
  const room = new Room({ left: 4, right: W - 4, top: top - 4, bottom: H - 4 });
  const marked = s.markings !== "none";
  const [xName, yName] = s.labels;

  let back = `<rect x="${r(plot.left)}" y="${r(plot.top)}" width="${r(plot.right - plot.left)}" height="${r(plot.bottom - plot.top)}" fill="#fff"/>`;
  if (s.markings === "graph" || s.markings === "grid") {
    const lines = [
      ...g.grid[0].map((n) => `M ${r(g.x(n))} ${r(plot.top)} V ${r(plot.bottom)}`),
      ...g.grid[1].map((n) => `M ${r(plot.left)} ${r(g.y(n))} H ${r(plot.right)}`),
    ];
    back += `<path class="plane-grid" d="${lines.join(" ")}" fill="none" stroke="${GREY}" stroke-width="1.5"/>`;
    back += `<rect x="${r(plot.left)}" y="${r(plot.top)}" width="${r(plot.right - plot.left)}" height="${r(plot.bottom - plot.top)}" fill="none" stroke="${GREY}" stroke-width="1.5"/>`;
  }

  // The axes, with an arrow where the plane goes on past the grid.
  let axes = "";
  if (g.axes.x) {
    const [from, to] = [plot.left - (s.arrows.xMin ? ARROW : 0), plot.right + (s.arrows.xMax ? ARROW : 0)];
    axes += `<line class="plane-axis" x1="${r(from)}" y1="${r(g.y(0))}" x2="${r(to)}" y2="${r(g.y(0))}" stroke="${INK}" stroke-width="3"/>`;
    if (s.arrows.xMin) axes += head(from, g.y(0), -1, 0, INK);
    if (s.arrows.xMax) axes += head(to, g.y(0), 1, 0, INK);
  }
  if (g.axes.y) {
    const [from, to] = [plot.bottom + (s.arrows.yMin ? ARROW : 0), plot.top - (s.arrows.yMax ? ARROW : 0)];
    axes += `<line class="plane-axis" x1="${r(g.x(0))}" y1="${r(from)}" x2="${r(g.x(0))}" y2="${r(to)}" stroke="${INK}" stroke-width="3"/>`;
    if (s.arrows.yMin) axes += head(g.x(0), from, 0, 1, INK);
    if (s.arrows.yMax) axes += head(g.x(0), to, 0, -1, INK);
  }

  // Names of the axes first, then the numbers around them: a number that
  // would land on a name or on another number is left out, never moved.
  let words = "";
  if (marked && !(s.labelLocation === "alongEdge")) {
    if (xName) {
      const y = g.axes.x ? g.y(0) : g.numbers.x.y;
      const x = plot.right + (g.axes.x && s.arrows.xMax ? ARROW : 0) + 8;
      const at = y + SIZE.name * 0.26;
      words += writing(x, at, xName, SIZE.name);
      room.take(textBox(x, at, xName, SIZE.name, "start"));
    }
    if (yName) {
      const x = g.axes.y ? g.x(0) : g.numbers.y.x;
      const at = plot.top - (g.axes.y && s.arrows.yMax ? ARROW : 0) - 8 - SIZE.name * 0.2;
      words += writing(x, at, yName, SIZE.name, { anchor: "middle" });
      room.take(textBox(x, at, yName, SIZE.name));
    }
  }
  const xBelow = g.numbers.x.below;
  const xRow = xBelow ? g.numbers.x.y + TICK + 4 + SIZE.tick * 0.72 : g.numbers.x.y - TICK - 4 - SIZE.tick * 0.2;
  const yLeft = g.numbers.y.left;
  const yColumn = yLeft ? g.numbers.y.x - TICK - 4 : g.numbers.y.x + TICK + 4;
  // As school graphs and Perseus do, the origin's 0 is written once, under
  // and left of where the axes meet, and not on either axis. With the numbers
  // of one axis only, 0 is one of them.
  const origin = x0 <= 0 && x1 >= 0 && y0 <= 0 && y1 >= 0 && marked && s.ticks.x && s.ticks.y;
  if (origin) {
    const at = g.y(0) + TICK + 2 + SIZE.tick * 0.72;
    words += writing(g.x(0) - TICK, at, "0", SIZE.tick, { anchor: "end" });
    room.take(textBox(g.x(0) - TICK, at, "0", SIZE.tick, "end"));
  }
  if (marked && s.labelLocation === "alongEdge") {
    // Perseus's alongEdge: the x name centred under the numbers, the y name
    // turned up the left side.
    if (xName) {
      // Under whatever is lowest of the grid, its numbers and the y axis's arrow.
      const lowest = Math.max(plot.bottom, xBelow && s.ticks.x ? xRow + SIZE.tick * 0.2 : 0, g.axes.y && s.arrows.yMin ? plot.bottom + ARROW : 0);
      const at = lowest + 6 + SIZE.name * 0.72;
      words += writing((plot.left + plot.right) / 2, at, xName, SIZE.name, { anchor: "middle" });
      room.take(textBox((plot.left + plot.right) / 2, at, xName, SIZE.name));
    }
    if (yName) {
      // Left of all that is beside the grid: its numbers, the x axis's arrow and first number.
      const widest = (axis: 0 | 1) => Math.max(0, ...g.ticks[axis].map((n) => written(n, language).length * SIZE.tick * GLYPH));
      const beside = Math.max(
        yLeft && g.numbers.y.x === plot.left && s.ticks.y ? widest(1) + TICK + 6 : 0,
        g.axes.x && s.arrows.xMin ? ARROW : 0,
        s.ticks.x ? widest(0) / 2 : 0,
      );
      const x = plot.left - beside - 4 - SIZE.name * 0.2;
      const middle = (plot.top + plot.bottom) / 2;
      words += writing(x, middle, yName, SIZE.name, { anchor: "middle", rotate: true });
      const half = (yName.length * SIZE.name * GLYPH) / 2;
      room.take({ left: x - SIZE.name * 0.72, right: x + SIZE.name * 0.2, top: middle - half, bottom: middle + half });
    }
  }

  let marks = "";
  const shown: [string[], string[]] = [[], []];
  if (marked && s.ticks.x) {
    const widest = Math.max(...g.ticks[0].map((n) => written(n, language).length * SIZE.tick * GLYPH));
    const every = stride((widest + 6) / (g.sx * s.step[0]));
    for (const n of g.ticks[0]) {
      marks += `M ${r(g.x(n))} ${r(g.numbers.x.y - TICK)} V ${r(g.numbers.x.y + TICK)} `;
      if ((origin && n === 0) || Math.round(n / s.step[0]) % every !== 0) continue;
      const label = written(n, language);
      const box = textBox(g.x(n), xRow, label, SIZE.tick);
      if (!room.fits(box)) continue;
      room.take(box);
      shown[0].push(label);
      words += writing(g.x(n), xRow, label, SIZE.tick, { anchor: "middle" });
    }
  }
  if (marked && s.ticks.y) {
    const every = stride((SIZE.tick + 8) / (g.sy * s.step[1]));
    for (const n of g.ticks[1]) {
      marks += `M ${r(g.numbers.y.x - TICK)} ${r(g.y(n))} H ${r(g.numbers.y.x + TICK)} `;
      if ((origin && n === 0) || Math.round(n / s.step[1]) % every !== 0) continue;
      const label = written(n, language);
      const at = g.y(n) + SIZE.tick * 0.26;
      const box = textBox(yColumn, at, label, SIZE.tick, yLeft ? "end" : "start");
      if (!room.fits(box)) continue;
      room.take(box);
      shown[1].push(label);
      words += writing(yColumn, at, label, SIZE.tick, { anchor: yLeft ? "end" : "start" });
    }
  }
  if (marks) axes += `<path class="plane-ticks" d="${marks.trim()}" stroke="${INK}" stroke-width="2"/>`;
  // The figures, in the order given, under the axes' numbers; then their points and names on top.
  const { id: clip, def: clipDef } = clipOf(g);
  let figures = "";
  let dots = "";
  const names: { anchor: Coordinates; value: string; fill: string; order?: Coordinates[]; gap: number; size: number }[] = [];
  const details: string[] = [];
  const say = (key: string, values: Record<string, unknown> = {}) => wordsIn(language, `session.board_plane_${key}`, values);
  const place = (n: number, axis: 0 | 1) => {
    const ticks = g.ticks[axis];
    const at = ticks.findIndex((t) => Math.abs(t - n) < s.step[axis] * 1e-9);
    if (at >= 0) return say("at", { tick: at + 1 });
    const after = ticks.filter((t) => t < n).length;
    return say("between", { before: after, after: after + 1 });
  };
  const where = ([px, py]: Coordinates, showCoords = false) => showCoords
    ? say("coords", { x: written(px, language), y: written(py, language) })
    : say("place", { x: xName || "x", y: yName || "y", xplace: place(px, 0), yplace: place(py, 1) });
  const describe = (noun: string, label: string | undefined, positions: string[]) =>
    details.push(`${noun}${label ? ` ${numericLabel(label, language)}` : ""}${positions.length ? `: ${positions.join("; ")}` : ""}`);
  const pointObstacle = (px: number, py: number, radius: number) =>
    room.take({ left: px - radius, right: px + radius, top: py - radius, bottom: py + radius });

  for (const f of v.figures) {
    const colour = ink(f);
    if (f.type === "point") {
      const [px, py] = [g.x(f.coord[0]), g.y(f.coord[1])];
      dots += f.filled === false
        ? `<circle cx="${r(px)}" cy="${r(py)}" r="${POINT}" fill="#fff" stroke="${colour}" stroke-width="3"/>`
        : `<circle cx="${r(px)}" cy="${r(py)}" r="${POINT}" fill="${colour}"/>`;
      pointObstacle(px, py, POINT + 2);
      const coords = f.showCoords
        ? language === "en" ? `(${written(f.coord[0], language)}, ${written(f.coord[1], language)})` : `(${written(f.coord[0], language)}; ${written(f.coord[1], language)})`
        : "";
      const name = [f.label && numericLabel(f.label, language), coords].filter(Boolean).join(" ");
      if (name) names.push({ anchor: [px, py], value: name, fill: colour, gap: POINT + 3, size: SIZE.medium });
      describe(say(f.filled === false ? "open_point" : "point"), f.label, [where(f.coord, f.showCoords)]);
    } else if (f.type === "segment" || f.type === "line" || f.type === "ray" || f.type === "vector") {
      const [p, q] = f.points;
      const ends = f.type === "line" ? clipped(g, p, q, -Infinity, Infinity) : f.type === "ray" ? clipped(g, p, q, 0, Infinity) : clipped(g, p, q, 0, 1);
      if (!ends) continue;
      const [[ax, ay], [bx, by]] = ends;
      const arrowed = f.type !== "segment";
      // An arrow's line stops at the base of its head, so its end does not show through the tip.
      const length = Math.hypot(bx - ax, by - ay) || 1;
      const trim = (Math.min(STROKE[f.weight ?? "medium"] * 2, 6) + 10) / length;
      const [ex, ey] = arrowed ? [bx - (bx - ax) * trim, by - (by - ay) * trim] : [bx, by];
      const [sx, sy] = f.type === "line" ? [ax + (bx - ax) * trim, ay + (by - ay) * trim] : [ax, ay];
      figures += `<line x1="${r(sx)}" y1="${r(sy)}" x2="${r(ex)}" y2="${r(ey)}"${strokeOf(f)} stroke-linecap="round"/>`;
      room.stroke([[ax, ay], [bx, by]]);
      if (arrowed) figures += head(bx, by, bx - ax, by - ay, colour);
      if (f.type === "line") figures += head(ax, ay, ax - bx, ay - by, colour);
      if (f.type !== "vector" && (f.dots ?? f.type === "segment")) {
        for (const [px, py] of f.points) {
          dots += `<circle cx="${r(g.x(px))}" cy="${r(g.y(py))}" r="${DOT}" fill="${colour}"/>`;
          pointObstacle(g.x(px), g.y(py), DOT + 2);
        }
      }
      if (f.label) {
        // Beside its middle, on whichever side of it there is room.
        const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
        const order = [...AROUND].sort((a, b) => Math.abs(b[0] * nx + b[1] * ny) / Math.hypot(...b) - Math.abs(a[0] * nx + a[1] * ny) / Math.hypot(...a));
        names.push({ anchor: [(ax + bx) / 2, (ay + by) / 2], value: numericLabel(f.label, language), fill: colour, order, gap: 8, size: SIZE.medium });
      }
      describe(say(f.type), f.label, f.points.map((point) => where(point)));
    } else if (f.type === "polygon") {
      const corners = f.points.map(([px, py]): Coordinates => [g.x(px), g.y(py)]);
      figures += `<path d="M ${corners.map(([px, py]) => `${r(px)} ${r(py)}`).join(" L ")} Z"${fillOf(f)}${strokeOf(f)}/>`;
      room.stroke(corners, true);
      if (f.dots) {
        for (const [px, py] of corners) {
          dots += `<circle cx="${r(px)}" cy="${r(py)}" r="${DOT}" fill="${colour}"/>`;
          pointObstacle(px, py, DOT + 2);
        }
      }
      if (f.label) {
        // In the middle of its area, where a shape's name is written.
        let [area, cx, cy] = [0, 0, 0];
        corners.forEach(([ax, ay], i) => {
          const [bx, by] = corners[(i + 1) % corners.length];
          const cross = ax * by - bx * ay;
          area += cross;
          cx += (ax + bx) * cross;
          cy += (ay + by) * cross;
        });
        names.push({ anchor: [cx / (3 * area), cy / (3 * area)], value: numericLabel(f.label, language), fill: colour, order: [[0, 0], ...AROUND], gap: 4, size: SIZE.medium });
      }
      describe(say("polygon", { sides: f.points.length }), f.label, f.points.map((point) => where(point)));
    } else if (f.type === "circle" || f.type === "ellipse") {
      const radii: Coordinates = f.type === "circle" ? [f.radius, f.radius] : f.radii;
      const angle = f.type === "ellipse" ? f.angle ?? 0 : 0;
      const outline = ellipse(g, f.coord, radii, angle);
      figures += `<path d="M ${outline.map(([px, py]) => `${r(px)} ${r(py)}`).join(" L ")} Z"${fillOf(f)}${strokeOf(f)} clip-path="url(#${clip})"/>`;
      room.stroke(outline, true);
      if (f.label) {
        // On its rim, up and right, or the first other way round that is on the grid.
        const rims = [45, 135, -45, -135, 90, 0, 180, -90].map((degrees): Coordinates => {
          const t = (degrees * Math.PI) / 180;
          const [u, w] = [radii[0] * Math.cos(t), radii[1] * Math.sin(t)];
          const turn = (angle * Math.PI) / 180;
          return [f.coord[0] + u * Math.cos(turn) - w * Math.sin(turn), f.coord[1] + u * Math.sin(turn) + w * Math.cos(turn)];
        });
        const [[x0r, x1r], [y0r, y1r]] = s.range;
        const [ax, ay] = rims.find(([px, py]) => px >= x0r && px <= x1r && py >= y0r && py <= y1r) ?? f.coord;
        names.push({ anchor: [g.x(ax), g.y(ay)], value: numericLabel(f.label, language), fill: colour, gap: 6, size: SIZE.medium });
      }
      describe(say(f.type), f.label, [say("center", { place: where(f.coord) })]);
    } else if (f.type === "function") {
      const axis = f.axis ?? "x";
      const { d, last, pieces } = curve(g, equation(f.equation, axis), axis, f.domain);
      // Every fourth point is near enough for a name to keep off the curve.
      for (const piece of pieces) room.stroke(piece.filter((_, i) => i % 4 === 0 || i === piece.length - 1));
      if (d) figures += `<path d="${d}" fill="none"${strokeOf(f)} stroke-linecap="round" clip-path="url(#${clip})"/>`;
      if (f.label && last) names.push({ anchor: last, value: numericLabel(f.label, language), fill: colour, gap: 8, size: SIZE.medium });
      describe(say("function"), f.label, []);
    } else if (f.type === "label") {
      const size = SIZE[f.size ?? "medium"];
      names.push({ anchor: [g.x(f.coord[0]), g.y(f.coord[1])], value: numericLabel(f.label, language), fill: colour, order: [[0, 0], ...AROUND], gap: 4, size });
      describe(say("label"), f.label, [where(f.coord)]);
    }
  }
  let labels = "";
  for (const name of names) {
    const at = besides(room, name.anchor[0], name.anchor[1], name.value, name.size, name.gap, name.order);
    labels += writing(at.x, at.y, name.value, name.size, { fill: name.fill });
  }
  const defs = figures.includes(`url(#${clip})`) ? clipDef : "";
  const heading = say("heading", {
    x: xName || "x", y: yName || "y",
    xmin: written(x0, language), xmax: written(x1, language), ymin: written(y0, language), ymax: written(y1, language),
  });
  const numbers = marked ? [shown[0].length ? say("numbers", { axis: xName || "x", numbers: shown[0].join("; ") }) : "", shown[1].length ? say("numbers", { axis: yName || "y", numbers: shown[1].join("; ") }) : ""] : [];
  return {
    body: defs + back + axes + figures + words + dots + labels,
    description: [heading, ...numbers.filter(Boolean), ...details].join(". "),
  };
}
