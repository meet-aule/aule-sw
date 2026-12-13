// The coordinate plane (visuals/coordinate-plane.ts): its numbers land where
// they say on the board, its texts stay on it and apart, an equation is read
// the same way the agent reads it, and the drawing is in the panel's greys.
// Seeded cases (test/support/plane-cases.ts) print the input that failed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { attributes, fail, unescape } from "./support/board-svg.ts";

import { H, textWidth, TYPE, W } from "../web/src/visuals/design.ts";
import type { Visual } from "../web/src/board-types.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { equation, parse } from "../web/src/visuals/expression.ts";
import { geometry, multiples, settings } from "../web/src/visuals/plane.ts";
import { random } from "./support/board-cases.ts";
import { coordinatePlane } from "./support/plane-cases.ts";

const CASES = 1500;
const near = (a: number, b: number, tolerance = 0.011) => Math.abs(a - b) <= tolerance;
const ariaLabel = (svg: string) => unescape(svg.match(/^<svg [^>]*?aria-label="([^"]*)"/)![1]);
// Where the drawing laid its plane out, under a title of one line or two.
const topOf = (svg: string) => Number(svg.match(/class="plane-paper" data-top="([^"]+)"/)![1]);
type PlaneDrawing = Visual<"coordinate_plane">;
const plane = (figures: PlaneDrawing["figures"], more: Pick<PlaneDrawing, "plane" | "title"> = {}): PlaneDrawing => ({ kind: "coordinate_plane", figures, ...more });
const cases = JSON.parse(readFileSync(new URL("../../../contracts/visuals/equation-cases.json", import.meta.url), "utf8"));

/** Every text of a drawing, with the box it takes on the board (turned when it is). */
function texts(svg: string) {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, value]) => {
    const a = attributes(raw);
    const t = { x: Number(a.x), y: Number(a.y), size: Number(a["font-size"]), anchor: a["text-anchor"] ?? "start", value: unescape(value), turned: Boolean(a.transform) };
    const width = textWidth(t.value, t.size);
    const left = t.anchor === "middle" ? t.x - width / 2 : t.anchor === "end" ? t.x - width : t.x;
    const box = t.turned
      // rotate(-90) about (x, y): the text runs upwards, its width along y.
      ? { left: t.x - t.size * 0.72, right: t.x + t.size * 0.2, top: t.y - width / 2, bottom: t.y + width / 2 }
      : { left, right: left + width, top: t.y - t.size * 0.72, bottom: t.y + t.size * 0.2 };
    return { ...t, box };
  });
}
type Box = ReturnType<typeof texts>[number]["box"];
const overlap = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

// --- The equation ---------------------------------------------------------------

test("every equation the contract's cases call valid is read to the values they give", () => {
  for (const { equation: source, axis = "x", at } of cases.valid) {
    const f = equation(source, axis);
    for (const [value, expected] of at) {
      const got = f(value);
      if (expected === null) assert.ok(!Number.isFinite(got), `${source} at ${value} has no value, got ${got}`);
      else assert.ok(Math.abs(got - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${source} at ${value}: ${got}, not ${expected}`);
    }
  }
});

test("every equation the contract's cases call invalid is refused with a reason, and none runs as code", () => {
  for (const { equation: source, axis = "x" } of cases.invalid) {
    assert.throws(() => parse(source, axis), (error) => error instanceof Error && error.message.length > 0, source);
  }
  // Names that would mean something to JavaScript are just unknown names here.
  for (const source of ["constructor(x)", "this", "globalThis", "process.exit(1)", "x.toString()", "__proto__", "Function(x)"]) {
    assert.throws(() => parse(source), source);
  }
});

test("random text never makes the parser hang or throw anything but its own errors", () => {
  const r = random(7);
  const alphabet = "0123456789.+-*/^()|xyesinpqrtcolgab πe=−×÷ ";
  for (let i = 0; i < 5000; i++) {
    const source = Array.from({ length: r.int(1, 60) }, () => r.pick([...alphabet])).join("");
    try {
      const f = equation(source);
      f(1.5);
    } catch (error) {
      if (!(error instanceof Error) || error instanceof RangeError || error instanceof TypeError) fail(`threw ${error}`, source);
    }
  }
});

// --- Where the numbers land ------------------------------------------------------

test("an empty plane is the first quadrant from 0 to 10, a line every 1, with one 0 at the corner", () => {
  const visual = plane([]);
  const svg = renderVisual(visual);
  const g = geometry(undefined, topOf(svg));
  assert.deepEqual(g.settings.range, [[0, 10], [0, 10]]);
  assert.equal(g.sx, g.sy, "squares on the grid are squares");
  const grid = svg.match(/class="plane-grid" d="([^"]+)"/)![1];
  const verticals = [...grid.matchAll(/M (\S+) (\S+) V (\S+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(verticals, multiples(0, 10, 1).map((n) => Math.round(g.x(n) * 100) / 100));
  const numbers = texts(svg).map((t) => t.value);
  assert.equal(numbers.filter((n) => n === "0").length, 1, "one 0, at the origin");
  // Both ends of each axis, and between them every second number, all at the readable size.
  for (const n of ["2", "4", "10", "x", "y"]) assert.ok(numbers.includes(n), n);
  assert.ok(texts(svg).every((t) => t.size >= TYPE.min));
  // No arrow points back at the origin of a first-quadrant grid.
  assert.equal(svg.match(/<path d="M [^"]+ Z" fill="#111"\/>/g)!.length, 2, "two arrow heads, at the far ends");
});

test("a point, a segment's ends and a polygon's corners are drawn exactly at their coordinates", () => {
  const r = random(11);
  for (let i = 0; i < CASES; i++) {
    const visual = coordinatePlane(r, 8);
    const svg = renderVisual(visual);
    const g = geometry(visual.plane, topOf(svg));
    const circles = [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
    const has = (x: number, y: number, radius: number) => circles.some(([cx, cy, cr]) => near(cx, g.x(x)) && near(cy, g.y(y)) && cr === radius);
    for (const f of visual.figures) {
      if (f.type === "point" && !has(...f.coord, 8)) fail(`point ${f.coord} is not at its place`, visual);
      if ((f.type === "segment" && f.dots !== false) || (f.type === "polygon" && f.dots)) {
        for (const p of f.points) if (!has(...p, 6)) fail(`${f.type} dot ${p} is not at its place`, visual);
      }
      if (f.type === "polygon") {
        const d = `M ${f.points.map(([x, y]) => `${Math.round(g.x(x) * 100) / 100} ${Math.round(g.y(y) * 100) / 100}`).join(" L ")} Z`;
        if (!svg.includes(`<path d="${d}"`)) fail("polygon's corners are not where its points say", visual);
      }
    }
    // Every number on an axis is at its tick.
    const s = settings(visual.plane);
    if (Math.abs(g.x(s.range[0][1]) - g.plot.right) > 1e-6 || Math.abs(g.y(s.range[1][1]) - g.plot.top) > 1e-6) fail("the range does not fill the grid", visual);
    if (g.plot.left < 0 || g.plot.right > W || g.plot.top < topOf(svg) || g.plot.bottom > H) fail("the grid leaves the board", visual);
  }
});

test("equal ranges get one scale, and a range far taller than wide fills a box instead of a sliver", () => {
  for (const range of [[[-10, 10], [-10, 10]], [[0, 10], [0, 10]], [[-10, 10], [-5, 5]], [[0, 20], [0, 5]]] satisfies [[number, number], [number, number]][]) {
    const g = geometry({ range }, 20);
    assert.equal(g.sx, g.sy, JSON.stringify(range));
  }
  const tall = geometry({ range: [[0, 10], [0, 100]], step: [1, 10] }, 20);
  assert.notEqual(tall.sx, tall.sy);
  assert.ok(tall.plot.right - tall.plot.left >= 300, "x keeps a usable width");
});

test("a line and a ray run to the edge of the grid with arrow heads; a vector ends in one", () => {
  const visual = plane([
    { type: "line", points: [[1, 1], [2, 2]] },
    { type: "ray", points: [[2, 1], [4, 1]] },
    { type: "vector", points: [[1, 5], [4, 9]] },
  ]);
  const svg = renderVisual(visual);
  const g = geometry(undefined, topOf(svg));
  const heads = [...svg.matchAll(/<path d="M (\S+) (\S+) L [^"]+ Z" fill="#111"\/>/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const at = (x: number, y: number) => heads.some(([hx, hy]) => near(hx, g.x(x)) && near(hy, g.y(y)));
  assert.ok(at(0, 0) && at(10, 10), "the line y = x meets the grid's corners, each with a head");
  assert.ok(at(10, 1), "the ray runs right to the edge");
  assert.ok(!at(2, 1), "a ray has no head where it starts");
  assert.ok(at(4, 9), "the vector's head is at its tip");
});

test("circles and ellipses pass through the points their equation says, and are clipped to the grid", () => {
  const visual = plane([
    { type: "circle", coord: [5, 5], radius: 3 },
    { type: "ellipse", coord: [2, 2], radii: [4, 1], angle: 30 },
  ]);
  const svg = renderVisual(visual);
  const g = geometry(undefined, topOf(svg));
  const paths = [...svg.matchAll(/<path d="(M [^"]+ Z)"[^>]*clip-path="url\(#([^)]+)\)"/g)];
  assert.equal(paths.length, 2);
  const points = (d: string) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [(Number(m[1]) - g.plot.left) / g.sx, (g.plot.bottom - Number(m[2])) / g.sy]);
  for (const [x, y] of points(paths[0][1])) assert.ok(Math.abs(Math.hypot(x - 5, y - 5) - 3) < 0.01, `${x}, ${y} is on the circle`);
  const turn = (30 * Math.PI) / 180;
  for (const [x, y] of points(paths[1][1])) {
    const [u, v] = [(x - 2) * Math.cos(turn) + (y - 2) * Math.sin(turn), -(x - 2) * Math.sin(turn) + (y - 2) * Math.cos(turn)];
    assert.ok(Math.abs((u / 4) ** 2 + v ** 2 - 1) < 0.01, `${x}, ${y} is on the ellipse`);
  }
  // The clip is the grid itself, named by it: two boards on one page never share another's.
  const id = paths[0][2];
  const rect = svg.match(new RegExp(`<clipPath id="${id}"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/>`));
  assert.ok(rect);
  assert.ok(near(Number(rect[1]), g.plot.left) && near(Number(rect[2]), g.plot.top) && near(Number(rect[3]), g.plot.right - g.plot.left));
});

test("a function is drawn through its values and lifts the pen across an asymptote", () => {
  const visual = plane([{ type: "function", equation: "0.5x^2 - 2" }, { type: "function", equation: "1/x" }], { plane: { range: [[-5, 5], [-5, 5]] } });
  const svg = renderVisual(visual);
  const g = geometry(visual.plane, topOf(svg));
  const [parabola, hyperbola] = [...svg.matchAll(/<path d="([^"]+)" fill="none"[^>]*clip-path/g)].map((m) => m[1]);
  for (const [, px, py] of parabola.matchAll(/[ML] (\S+) (\S+)/g)) {
    const x = (Number(px) - g.plot.left) / g.sx + -5;
    const y = 0.5 * x * x - 2;
    if (y <= 5) assert.ok(Math.abs(Number(py) - g.y(y)) < 0.05 + Math.abs(x) * g.sy * 0.01, `${px} ${py}`);
  }
  assert.equal(hyperbola.match(/M /g)!.length, 2, "1/x is two pieces, not joined through the asymptote");
  for (const [, , , ax, ay] of hyperbola.matchAll(/(\S+) (\S+) L (\S+) (\S+)/g)) {
    assert.ok(!(Number(ax) > g.x(0) - 1 && Number(ax) < g.x(0) + 1 && Math.abs(Number(ay) - g.y(0)) < 20), "no stroke along the asymptote");
  }
});

// --- How it reads ------------------------------------------------------------------

test("every text is on the board, apart from every other, its numbers and names at the readable size and nothing under the floor", () => {
  const r = random(3);
  for (let i = 0; i < CASES; i++) {
    const visual = coordinatePlane(r);
    for (const language of ["es", "en"]) {
      const svg = renderVisual(visual, undefined, language);
      if (/NaN|undefined|Infinity/.test(svg)) fail("a number in the drawing is not finite", visual);
      const placed = texts(svg);
      for (const t of placed) {
        // A figure's name may shrink when the plane holds more than it has room for; never under the floor.
        if (t.size < TYPE.floor) fail(`"${t.value}" is smaller than ${TYPE.floor}`, visual);
        const b = t.box;
        if (b.left < -1 || b.right > W + 1 || b.top < -1 || b.bottom > H + 1) fail(`"${t.value}" leaves the board`, visual);
      }
      for (let a = 0; a < placed.length; a++) {
        for (let b = a + 1; b < placed.length; b++) {
          if (overlap(placed[a].box, placed[b].box)) fail(`"${placed[a].value}" overlaps "${placed[b].value}" (${language})`, visual);
        }
      }
    }
  }
});

test("the drawing is black, one grey and white, so the e-ink panel shows all of it", () => {
  const r = random(5);
  for (let i = 0; i < 300; i++) {
    const visual = coordinatePlane(r);
    const colours = new Set(renderVisual(visual).match(/#[0-9a-f]{3,6}\b/gi));
    for (const colour of colours) if (!["#111", "#fff", "#8a8a8a"].includes(colour)) fail(`colour ${colour}`, visual);
  }
});

test("the accessible name says each figure's place by its ticks, and its coordinates only where they are written", () => {
  const visual = plane([
    { type: "point", coord: [3, 2], label: "A" },
    { type: "point", coord: [7, 6], label: "B", showCoords: true },
    { type: "point", coord: [2.5, 4] },
  ]);
  const es = ariaLabel(renderVisual(visual, undefined, "es"));
  assert.match(es, /Plano cartesiano: x de 0 a 10, y de 0 a 10/);
  assert.match(es, /Punto A: x en la marca 4, y en la marca 3/);
  assert.match(es, /Punto B: en \(7; 6\)/);
  assert.match(es, /Punto: x entre las marcas 3 y 4, y en la marca 5/);
  assert.doesNotMatch(es, /\(3; 2\)/, "A's coordinates are not written on the board, so they are not said");
  const en = ariaLabel(renderVisual(visual, undefined, "en"));
  assert.match(en, /Point B: at \(7, 6\)/);
  assert.match(en, /Point A: x on tick 4, y on tick 3/);
  // The point's own text says the coordinates as Peru writes them, with a semicolon.
  assert.ok(texts(renderVisual(visual, undefined, "es")).some((t) => t.value === "B (7; 6)"));
  assert.ok(texts(renderVisual({ ...visual, figures: [{ type: "point", coord: [2.5, 4], showCoords: true }] }, undefined, "es")).some((t) => t.value === "(2,5; 4)"));
});

test("negative numbers carry a true minus sign and four quadrants write 0 once", () => {
  const svg = renderVisual(plane([], { plane: { range: [[-10, 10], [-10, 10]] } }));
  const values = texts(svg).map((t) => t.value);
  assert.ok(values.some((v) => v.startsWith("−")), values.join(" "));
  assert.ok(!values.some((v) => v.startsWith("-")));
  assert.equal(values.filter((v) => v === "0").length, 1);
});

test("markings none draws the figures alone, and alongEdge writes the names level along the grid's edges", () => {
  const bare = renderVisual(plane([{ type: "point", coord: [1, 1] }], { plane: { markings: "none" } }));
  assert.doesNotMatch(bare, /plane-grid|plane-axis|<text /);
  const visual = plane([], { plane: { range: [[-5, 5], [-5, 5]], labels: ["tiempo (s)", "distancia"], labelLocation: "alongEdge" } });
  const along = renderVisual(visual);
  const g = geometry(visual.plane, topOf(along));
  const name = (value: string) => texts(along).find((t) => t.value === value)!;
  assert.doesNotMatch(along, /transform=/, "nothing turned: a child reads it level");
  // The x name centred under the grid, the y name over its left edge, not over the axis in the middle.
  assert.ok(Math.abs(name("tiempo (s)").x - (g.plot.left + g.plot.right) / 2) < 0.01 && name("tiempo (s)").y > g.plot.bottom);
  assert.ok(Math.abs(name("distancia").x - g.plot.left) < 0.01 && name("distancia").y < g.plot.top);
});

test("text the tutor wrote cannot become markup", () => {
  const svg = renderVisual(plane([{ type: "label", coord: [5, 5], label: "<b>x</b>" }, { type: "point", coord: [2, 2], label: '"><script>' }]));
  assert.doesNotMatch(svg, /<b>|<script>/);
});
