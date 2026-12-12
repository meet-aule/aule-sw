// Polygons: regular, a triangle from its three sides, or free corners.
import type { Visual } from "../board-types.ts";
import { fitted, H, INK, numericLabel, SPACE, text, textWidth, TYPE, W } from "./design.ts";

const LABEL = TYPE.label;
import type { Frame } from "./types.ts";

// A polygon is described by how to build it, never by pixels: a number of equal
// sides, the three lengths of a triangle, or its corners. All three become the
// same list of corners, so one drawing serves every shape there will ever be.
// Corners are in the shape's own units with y upwards, in order around it.
function corners(v: Visual<"polygon">): [number, number][] {
  if (v.regular) {
    // The bottom side lies flat and is side 1; the rest follow round.
    const n = v.regular;
    const first = -Math.PI / 2 - Math.PI / n;
    return Array.from({ length: n }, (_, i) => {
      const angle = first + (2 * Math.PI * i) / n;
      return [Math.cos(angle), Math.sin(angle)];
    });
  }
  if (v.sides) {
    const [base, left, right] = v.sides;
    const longest = Math.max(base, left, right);
    if (longest >= base + left + right - longest) throw new Error("those sides do not make a triangle");
    const x = (base * base + left * left - right * right) / (2 * base);
    return [[0, 0], [base, 0], [x, Math.sqrt(Math.max(left * left - x * x, 0))]];
  }
  if (v.points) return v.points;
  throw new Error("A polygon needs corners, sides or a regular shape");
}

// What is written next to side i (from corner i to the next one).
function sideLabel(v: Visual<"polygon">, i: number, language?: string) {
  const unit = v.unit ? ` ${v.unit}` : "";
  if (v.sides) {
    // Given as base, left, right; the corners go base, right, left.
    const given = [0, 2, 1][i];
    return numericLabel(v.labels?.[given] ?? `${v.sides[given]}${unit}`, language);
  }
  if (v.labels?.[i] !== undefined) return numericLabel(v.labels[i], language);
  return v.regular && v.side && i === 0 ? `${numericLabel(v.side, language)}${unit}` : "";
}

export function polygon(v: Visual<"polygon">, frame: Frame) {
  const drawn = laidOut(v, frame);
  return drawn.out + drawn.placed.map(({ x, y, label, size, anchor }) => text(x, y, label, { size, anchor, weight: 600, room: Infinity })).join("");
}

function laidOut(v: Visual<"polygon">, frame: Frame) {
  // The labels at the largest size at which no two meet: on a shape of many
  // short sides, the labels of neighbouring sides come down together, and the
  // shape grows into the room they leave.
  // A label lifted over a steep side can reach past the board: then the shape
  // is drawn smaller before the labels are.
  const fits = (placed: Placed[]) => !clash(placed) && placed.every((p) =>
    p.left >= SPACE.edge / 2 && p.right <= W - SPACE.edge / 2 && p.y - 0.72 * p.size >= frame.top - 4 && p.y + 0.2 * p.size <= H - 2);
  let drawn = drawing(v, frame, LABEL, 1);
  search: for (let size = LABEL; size >= TYPE.floor; size--) {
    for (const fill of [1, 0.85, 0.7, 0.55]) {
      drawn = drawing(v, frame, size, fill);
      if (fits(drawn.placed)) break search;
    }
  }
  return drawn;
}

/**
 * Where polygon() puts the corners on the board, in order round the shape;
 * `unit`, how many board units one of the shape's own units is (null for a
 * regular polygon without the length of its side: it has none); and `turn`,
 * which way round the corners go. A ruler and a protractor over the polygon
 * (measurer.ts) are laid out from it.
 */
export function polygonLayout(v: Visual<"polygon">, frame: Frame) {
  const { at, turn, scale } = laidOut(v, frame);
  // A regular polygon's corners are on a circle of radius 1, so its side is 2 sin(π/n) of them.
  const unit = v.regular ? (v.side ? (scale * 2 * Math.sin(Math.PI / v.regular)) / v.side : null) : scale;
  return { at, turn, unit };
}

/** Which corner side `side` (from 1, numbered as the labels are) is drawn from, to the next. */
export function drawnSide(v: Visual<"polygon">, side: number) {
  // Given as base, left, right; the corners go base, right, left, and [0, 2, 1] is its own inverse.
  return v.sides ? [0, 2, 1][side - 1] : side - 1;
}

function drawing(v: Visual<"polygon">, { top, language }: Frame, labelSize: number, fill: number) {
  const shape = corners(v);
  const xs = shape.map(([x]) => x);
  const ys = shape.map(([, y]) => y);
  const span = { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  if (!(span.w > 0 && span.h > 0)) throw new Error("those corners do not make a shape");
  // Room for the shape is what the labels leave: as wide as the widest beside it,
  // and a line of text above it and under it.
  const widest = Math.max(0, ...shape.map((_, i) => textWidth(sideLabel(v, i, language), labelSize)));
  const room = { w: Math.max(W / 3, W - 2 * (widest + 14 + SPACE.edge)), h: H - top - SPACE.edge - 2 * (labelSize + 14) };
  const scale = Math.min(room.w / span.w, room.h / span.h) * fill;
  const left = (W - span.w * scale) / 2;
  const bottom = top + (H - top - SPACE.edge + span.h * scale) / 2;
  const at = shape.map(([x, y]) => ({
    x: left + (x - Math.min(...xs)) * scale,
    y: bottom - (y - Math.min(...ys)) * scale,
  }));
  const n = at.length;
  // Which way round the corners go, to tell the outside of each side from the
  // inside and a corner that points in from one that points out.
  const turn = Math.sign(at.reduce((sum, p, i) => sum + p.x * at[(i + 1) % n].y - at[(i + 1) % n].x * p.y, 0));
  const towards = (from: { x: number; y: number }, to: { x: number; y: number }, length: number) => {
    const d = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: ((to.x - from.x) / d) * length, y: ((to.y - from.y) / d) * length };
  };

  let out = `<path d="M ${at.map((p) => `${p.x} ${p.y}`).join(" L ")} Z" fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`;
  const labelled: { label: string; mid: { x: number; y: number }; out: { x: number; y: number } }[] = [];
  for (let i = 0; i < n; i++) {
    const here = at[i];
    const next = at[(i + 1) % n];
    const before = at[(i + n - 1) % n];
    // A small square in every corner that is a right angle.
    const u = towards(here, next, 16);
    const w = towards(here, before, 16);
    const pointsOut = Math.sign((here.x - before.x) * (next.y - here.y) - (here.y - before.y) * (next.x - here.x)) === turn;
    if (pointsOut && Math.abs(u.x * w.x + u.y * w.y) < 0.5) {
      out += `<path d="M ${here.x + u.x} ${here.y + u.y} l ${w.x} ${w.y} l ${-u.x} ${-u.y}" fill="none" stroke="${INK}" stroke-width="1.5"/>`;
    }
    const label = sideLabel(v, i, language);
    if (label) labelled.push({ label, mid: { x: (here.x + next.x) / 2, y: (here.y + next.y) / 2 }, out: { x: (turn * u.y) / 16, y: (-turn * u.x) / 16 } });
  }
  return { out, placed: place(labelled, labelSize), at, turn, scale };
}

type Placed = { x: number; y: number; label: string; size: number; anchor: "start" | "middle" | "end"; left: number; right: number };

// Each label outside the shape, level with the middle of its side, at `size`
// or smaller where the board's edge leaves it less room.
function place(labelled: { label: string; mid: { x: number; y: number }; out: { x: number; y: number } }[], largest: number): Placed[] {
  return labelled.map(({ label, mid, out }) => {
    const anchor = out.x > 0.35 ? "start" : out.x < -0.35 ? "end" : "middle";
    const x = mid.x + out.x * 14;
    const space = anchor === "start" ? W - x - SPACE.edge : anchor === "end" ? x - SPACE.edge : W - 2 * SPACE.edge;
    const size = fitted(label, largest, space);
    const width = textWidth(label, size);
    // A centred label on a tilted side is lifted by as much as the side rises
    // under half of it, so the label never runs across its own side.
    const lift = anchor === "middle" ? (Math.abs(out.x / out.y) * width) / 2 : 0;
    const y = Math.round((mid.y + out.y * 14 + (out.y > 0.35 ? 0.8 * size + lift : out.y < -0.35 ? -0.2 * size - lift : 0.35 * size)) * 100) / 100;
    const left = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
    return { x, y, label, size, anchor, left, right: left + width };
  });
}

const clash = (placed: Placed[]) => placed.some((a, i) => placed.slice(i + 1).some((b) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 &&
  Math.min(a.y + 0.2 * a.size, b.y + 0.2 * b.size) - Math.max(a.y - 0.72 * a.size, b.y - 0.72 * b.size) > 0));
