// The measure-and-label drawings: a definition, an explanation, a graded
// group, a picture to label, and a ruler and a protractor over a drawing.
// Every case comes from a seeded generator (support/board-cases.ts), so CI
// checks the same ones each run and a failure prints its input. The words are
// made up. What matters most: each mark of a ruler or a protractor is exactly
// where its number says, so that what a child reads off it is true.
import assert from "node:assert/strict";
import { test } from "node:test";
import { attributes, fail } from "./support/board-svg.ts";

import { H, textWidth, TYPE, W } from "../web/src/board-svg.ts";
import type { Visual, Ruler } from "../web/src/board-types.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { clockFace, PROTRACTOR_RIM } from "../web/src/visuals/clock.ts";
import { optionBoxes } from "../web/src/visuals/graded-group.ts";
import { boardTop } from "../web/src/visuals/index.ts";
import { labelGrid } from "../web/src/visuals/label-image.ts";
import {
  degreeMark, FINEST, INNER, OUTER, PROTRACTOR_RADIUS, protractorPlace, protractorPoint, protractorStep, RULER_HEIGHT, RULER_LABEL, rulerMarks, rulerPlace,
  TICK_ZONE, tickHeights, type Point,
} from "../web/src/visuals/measurer.ts";
import { drawnSide, polygonLayout } from "../web/src/visuals/polygon.ts";
import { labelImage, polygon, random, words, type Random } from "./support/board-cases.ts";

const LANGUAGES = ["es", "en"] as const;
const TICKS = [1, 2, 4, 8, 10, 16] as const;
// The drawing writes coordinates to a hundredth.
const near = (a: number, b: number, tolerance = 0.011) => Math.abs(a - b) <= tolerance;
const tool = (svg: string, name: string) => svg.match(new RegExp(`<g data-tool="${name}">(.*?)</g>`))?.[1] ?? "";
// Where renderVisual starts a drawing in `language`, under its title.
const frameOf = (visual: Visual, language: string) => ({ top: boardTop(visual, language), language });

/** Every <text> of some markup: where it is anchored, its size, its turn and what it shows. */
function texts(svg: string) {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, value]) => {
    const a = attributes(raw);
    const turn = a.transform?.match(/rotate\(([-\d.]+)/);
    return { x: +a.x, y: +a.y, size: +a["font-size"], anchor: a["text-anchor"] ?? "start", turn: turn ? +turn[1] : 0, value, raw: a };
  });
}

/**
 * The corners of where a text is drawn: as wide as the board's estimate, from
 * a sans-serif's capitals above the baseline to its descenders below, turned
 * about its anchor when it is turned (a protractor's numbers are).
 */
function corners(t: Omit<ReturnType<typeof texts>[number], "raw">) {
  const width = textWidth(t.value, t.size);
  const left = t.anchor === "middle" ? -width / 2 : t.anchor === "end" ? -width : 0;
  // A turned label turns about the point its baseline is drawn 0.35 of its size under.
  const pivot = { x: t.x, y: t.turn ? t.y - t.size * 0.35 : t.y };
  const a = (t.turn * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  return [[left, -0.72], [left + width, -0.72], [left + width, 0.2], [left, 0.2]].map(([x, k]) => {
    const dx = x, dy = t.y + k * t.size - pivot.y;
    return { x: pivot.x + dx * cos - dy * sin, y: pivot.y + dx * sin + dy * cos };
  });
}
const onBoard = (box: Point[]) => box.every((p) => p.x >= -1 && p.x <= W + 1 && p.y >= -1 && p.y <= H + 1);
/** Whether two drawn texts overlap by more than a pixel: no axis of either box separates them. */
function overlap(a: Point[], b: Point[]) {
  for (const box of [a, b]) {
    for (let i = 0; i < 4; i++) {
      const p = box[i], q = box[(i + 1) % 4];
      const axis = { x: q.y - p.y, y: p.x - q.x }, length = Math.hypot(axis.x, axis.y) || 1;
      const project = (points: Point[]) => points.map((point) => (point.x * axis.x + point.y * axis.y) / length);
      const [pa, pb] = [project(a), project(b)];
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= 1) return false;
    }
  }
  return true;
}

function checkTexts(svg: string, input: unknown, apart = true, least: number = TYPE.floor) {
  if (/NaN|undefined|Infinity/.test(svg)) fail("a number in the drawing is not finite", input);
  const placed = texts(svg).map((t) => ({ t, b: corners(t) }));
  for (const { t } of placed) if (!(t.size >= least)) fail(`"${t.value}" is drawn at ${t.size}, under ${least}`, input);
  for (const { t, b } of placed) if (!onBoard(b)) fail(`"${t.value}" leaves the board`, input);
  if (!apart) return;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      if (overlap(placed[i].b, placed[j].b)) fail(`"${placed[i].t.value}" overlaps "${placed[j].t.value}"`, input);
    }
  }
}

/** Whether a point is inside a polygon, by the even-odd rule. */
function inside(p: Point, corners: Point[]) {
  let found = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const a = corners[i], b = corners[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) found = !found;
  }
  return found;
}

// --- The ruler ------------------------------------------------------------------

test("a ruler's levels of marks are Perseus's: 10 to a unit 1, 0.55, 0.35; halvings 1, 0.6, 0.45, 0.3, 0.2", () => {
  assert.deepEqual(tickHeights(10), [[10, 1], [5, 0.55], [1, 0.35]]);
  assert.deepEqual(tickHeights(1), [[1, 1]]);
  assert.deepEqual(tickHeights(2), [[2, 1], [1, 0.6]]);
  assert.deepEqual(tickHeights(4), [[4, 1], [2, 0.6], [1, 0.45]]);
  assert.deepEqual(tickHeights(8), [[8, 1], [4, 0.6], [2, 0.45], [1, 0.3]]);
  assert.deepEqual(tickHeights(16), [[16, 1], [8, 0.6], [4, 0.45], [2, 0.3], [1, 0.2]]);
});

test("every mark of a ruler stands i/ticks units from its 0, as tall as its level; only a level too fine to see is left out", () => {
  const r = random(901);
  for (let n = 0; n < 3000; n++) {
    const ruler = { length: r.int(1, 30), ticks: r.pick(TICKS) };
    const unit = r.pick([r.int(2, 160), r.int(10, 400) / 7]);
    const marks = rulerMarks(ruler, unit);
    const drawn = new Map(marks.map((m) => [m.i, m]));
    const levels = tickHeights(ruler.ticks);
    for (let i = 0; i <= ruler.length * ruler.ticks; i++) {
      const [every, height] = levels.find(([k]) => i % k === 0)!;
      const mark = drawn.get(i);
      if (!mark) {
        if (every === ruler.ticks || (every * unit) / ruler.ticks >= FINEST) fail(`mark ${i} is missing`, { ruler, unit });
        continue;
      }
      if (mark.along !== (i * unit) / ruler.ticks) fail(`mark ${i} is not at ${i}/${ruler.ticks} of a unit`, { ruler, unit });
      if (mark.height !== height * TICK_ZONE) fail(`mark ${i} is not as tall as its level`, { ruler, unit });
    }
  }
});

/** A polygon with a ruler on one of its sides that the ruler is long enough for, as the agent asks. */
function measuredPolygon(r: Random) {
  for (;;) {
    const visual = polygon(r);
    const lengths = sideLengths(visual);
    if (!lengths) continue;
    const side = r.int(1, lengths.length);
    if (lengths[side - 1] > 30) continue;
    const ruler: Ruler & { side: number } = { length: r.int(Math.max(1, Math.ceil(lengths[side - 1] - 1e-9)), 30), side, ...(r.chance(0.5) ? { ticks: r.pick(TICKS) } : {}) };
    if (r.chance(0.5)) ruler.unit = r.pick(["mm", "cm", "m", "km", "in", "ft", "yd", "mi"]);
    return { ...visual, ...(r.chance(0.4) ? { title: words(r, 80) } : {}), ruler, protractor: { corner: r.int(1, lengths.length), ...(r.chance(0.5) ? { arm: r.int(0, 180) } : {}) } };
  }
}

/** A polygon's sides in its own units, numbered as its labels are (apps/agent visuals._side_lengths). */
function sideLengths(v: Visual<"polygon">): number[] | null {
  if (v.sides) return v.sides;
  const { points } = v;
  if (points) return points.map(([x, y], i) => {
    const next = points[(i + 1) % points.length];
    return Math.hypot(next[0] - x, next[1] - y);
  });
  return v.side ? Array(v.regular).fill(v.side) : null;
}

test("a ruler on a polygon lies along its side, inside the shape, in the shape's own units: the side's far corner is at its length", () => {
  const r = random(902);
  for (let n = 0; n < 2000; n++) {
    const visual = measuredPolygon(r);
    const language = r.pick(LANGUAGES);
    const svg = renderVisual(visual, undefined, language);
    const frame = frameOf(visual, language);
    const { at, unit } = polygonLayout(visual, frame);
    const i = drawnSide(visual, visual.ruler.side);
    const a = at[i], b = at[(i + 1) % at.length];
    const place = rulerPlace(visual, frame);
    assert.ok(place && unit !== null);
    const length = sideLengths(visual)![visual.ruler.side - 1];
    // The 0 at the side's first corner, and the side's length on the ruler at its other corner.
    if (!near(place.x, a.x, 1e-9) || !near(place.y, a.y, 1e-9)) fail("the ruler's 0 is not at the side's first corner", visual);
    const end = { x: a.x + Math.cos(place.angle) * length * unit, y: a.y + Math.sin(place.angle) * length * unit };
    if (!near(end.x, b.x, 1e-6) || !near(end.y, b.y, 1e-6)) fail("the side does not measure its length on the ruler", visual);
    // Its body inside the shape: a step from the side's middle towards the body is inside.
    const n2 = { x: -Math.sin(place.angle) * place.side, y: Math.cos(place.angle) * place.side };
    const middle = { x: (a.x + b.x) / 2 + n2.x, y: (a.y + b.y) / 2 + n2.y };
    if (!inside(middle, at)) fail("the ruler's body lies outside the shape", visual);
    // Each drawn mark is where rulerMarks says, rising from the measuring edge.
    const lines = [...tool(svg, "ruler").matchAll(/<line ([^>]*)\/>/g)].map(([, raw]) => attributes(raw));
    const marks = rulerMarks(visual.ruler, unit);
    if (lines.length !== marks.length) fail(`${lines.length} marks drawn, ${marks.length} wanted`, visual);
    lines.forEach((line, k) => {
      const mark = marks[k];
      const x1 = place.x + Math.cos(place.angle) * mark.along, y1 = place.y + Math.sin(place.angle) * mark.along;
      if (+line["data-mark"] !== mark.i || !near(+line.x1, x1) || !near(+line.y1, y1) ||
          !near(+line.x2, x1 + n2.x * mark.height) || !near(+line.y2, y1 + n2.y * mark.height)) fail(`mark ${mark.i} is not where its number says`, visual);
    });
    // Its numbers are whole units, from 0, with the unit beside the 0.
    const labels = texts(tool(svg, "ruler")).map((t) => t.value);
    for (const label of labels) if (label !== visual.ruler.unit && !(Number.isInteger(+label) && +label >= 0 && +label <= visual.ruler.length)) fail(`"${label}" is no number of the ruler`, visual);
    // Thinned, never shrunk: every number at the smallest readable size, and the 0 kept where it is on the board.
    checkTexts(tool(svg, "ruler"), visual, true, RULER_LABEL);
    // Its 0 is numbered wherever that number is on the board.
    const band = TICK_ZONE + (RULER_HEIGHT - TICK_ZONE) / 2;
    const zero = corners({ x: place.x + n2.x * band, y: place.y + n2.y * band + RULER_LABEL * 0.35, size: RULER_LABEL, anchor: "middle", turn: 0, value: "0" });
    if (zero.every((p) => p.x >= 2 && p.x <= W - 2 && p.y >= frame.top && p.y <= H - 2) && !labels.includes("0")) fail("the ruler's 0 is not numbered", visual);
    checkTexts(svg, visual, false);
  }
});

// --- The protractor -----------------------------------------------------------------

/** The angle at corner i of a polygon on the board, from its side to the next corner round to the side to the last, inside it. */
function cornerAngle(at: Point[], i: number) {
  const here = at[i], next = at[(i + 1) % at.length], last = at[(i + at.length - 1) % at.length];
  const a = Math.atan2(next.y - here.y, next.x - here.x), b = Math.atan2(last.y - here.y, last.x - here.x);
  return Math.abs(((b - a) * 180) / Math.PI);
}

test("a protractor has a mark each degree, tens longest, and both scales: its outer reads d where the inner reads 180 − d", () => {
  const r = random(903);
  for (let n = 0; n < 600; n++) {
    const visual = measuredPolygon(r);
    const language = r.pick(LANGUAGES);
    const svg = renderVisual(visual, undefined, language);
    const place = protractorPlace(visual, frameOf(visual, language));
    assert.ok(place);
    const marks = [...tool(svg, "protractor").matchAll(/<line data-degree="(\d+)" ([^>]*)\/>/g)].map(([, d, raw]) => {
      const { x1, y1, x2, y2 } = attributes(raw);
      return { d: +d, x1, y1, x2, y2 };
    });
    if (marks.length !== 181) fail(`${marks.length} degree marks`, visual);
    for (const mark of marks) {
      const rim = protractorPoint(place, mark.d, place.radius), inner = protractorPoint(place, mark.d, place.radius - degreeMark(mark.d));
      if (!near(+mark.x1, rim.x) || !near(+mark.y1, rim.y) || !near(+mark.x2, inner.x) || !near(+mark.y2, inner.y)) fail(`degree ${mark.d} is not where it says`, visual);
    }
    const step = protractorStep(place.radius);
    for (const t of texts(tool(svg, "protractor")).filter((t) => t.raw["data-scale"])) {
      const outer = t.raw["data-scale"] === "outer";
      const d = outer ? +t.value : 180 - +t.value;
      const at = protractorPoint(place, d, place.radius - (outer ? OUTER : INNER));
      if (d % step !== 0 || !near(t.x, at.x) || !near(t.y, Math.round((at.y + t.size * 0.35) * 100) / 100)) fail(`"${t.value}" is not on its scale at ${d}°`, visual);
    }
    checkTexts(tool(svg, "protractor"), visual, true, TYPE.min);
  }
});

test("a protractor on a polygon's corner reads the angle there: its 0 along one side, the other side at the corner's degrees", () => {
  const r = random(904);
  let convex = 0;
  for (let n = 0; n < 2000; n++) {
    const visual = measuredPolygon(r);
    const frame = frameOf(visual, r.pick(LANGUAGES));
    const { at, turn } = polygonLayout(visual, frame);
    const i = visual.protractor.corner - 1;
    const place = protractorPlace(visual, frame);
    assert.ok(place);
    if (place.x !== at[i].x || place.y !== at[i].y) fail("the protractor is not centred on its corner", visual);
    const zero = protractorPoint(place, 0, 1), next = at[(i + 1) % at.length];
    const towards = Math.atan2(next.y - place.y, next.x - place.x);
    const off = Math.atan2(zero.y - place.y, zero.x - place.x) - towards;
    if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) > 1e-9) fail("its 0 is not along the side from that corner", visual);
    const angle = cornerAngle(at, i);
    const inner = angle > 180 ? 360 - angle : angle;
    // Where the corner points in, its angle is past 180° and no protractor reads it.
    const last = at[(i + at.length - 1) % at.length];
    const read = protractorPoint(place, inner, 1);
    const dir = Math.atan2(read.y - place.y, read.x - place.x), want = Math.atan2(last.y - place.y, last.x - place.x);
    const apart = Math.abs(Math.atan2(Math.sin(dir - want), Math.cos(dir - want)));
    // A corner that points out, as polygon.ts tells them apart, reads its angle; one that points in has none to read.
    const here = at[i];
    const cross = (here.x - last.x) * (next.y - here.y) - (here.y - last.y) * (next.x - here.x);
    if (Math.sign(cross) !== turn) continue;
    if (apart > 1e-9) fail(`corner ${i + 1} does not read its ${inner}°`, visual);
    convex++;
    // The half disc opens into the shape: a step from the corner halfway round its angle is inside.
    if (!inside(protractorPoint(place, inner / 2, 0.5), at)) fail("the protractor opens out of the shape", visual);
  }
  // Most generated corners point out, and each of those read their angle.
  assert.ok(convex > 1000, `${convex} corners read`);
});

test("a triangle's corner reads the angle its three sides make, by the law of cosines", () => {
  for (const [base, left, right] of [[6, 5, 4], [3, 4, 5], [5, 5, 5], [10, 6, 8], [7, 2, 6.5]]) {
    const visual: Visual<"polygon"> = { kind: "polygon", sides: [base, left, right], protractor: { corner: 1 } };
    const { at } = polygonLayout(visual, frameOf(visual, "es"));
    const want = (Math.acos((base * base + left * left - right * right) / (2 * base * left)) * 180) / Math.PI;
    assert.ok(Math.abs(cornerAngle(at, 0) - want) < 1e-9, `${[base, left, right]}: ${cornerAngle(at, 0)} ≠ ${want}`);
  }
});

test("a protractor on a clock is centred on its face, round it, its degrees growing anticlockwise from where angle points", () => {
  for (const visual of [{ kind: "clock", hour: 2, protractor: {} }, { kind: "clock", hour: 9, title: "¿Qué ángulo?", focusHand: "hour", protractor: { angle: 30, arm: 60 } }] satisfies Visual<"clock">[]) {
    const face = clockFace(visual, boardTop(visual, "es"));
    const place = protractorPlace(visual, frameOf(visual, "es"));
    assert.ok(place);
    assert.equal(place.x, face.cx);
    assert.equal(place.y, face.cy);
    assert.equal(place.radius, face.r + PROTRACTOR_RIM);
    assert.equal(place.inner, false);
    // 90° on it is a quarter turn anticlockwise from its 0.
    const zero = protractorPoint(place, 0, 1), quarter = protractorPoint(place, 90, 1);
    const turn = Math.atan2(zero.y - face.cy, zero.x - face.cx) - Math.atan2(quarter.y - face.cy, quarter.x - face.cx);
    assert.ok(near(((turn * 180) / Math.PI + 360) % 360, 90, 1e-9));
    const svg = renderVisual(visual, undefined, "es");
    if (visual.protractor.arm) assert.match(svg, /data-readout="60"[^>]*>60°</);
    checkTexts(tool(svg, "protractor"), visual, true, TYPE.min);
  }
});

// --- A picture to label ---------------------------------------------------------------

test("a picture to label is drawn on a true square grid, a numbered marker at each point, and its choices listed apart", () => {
  const r = random(905);
  for (let n = 0; n < 2000; n++) {
    const visual = labelImage(r);
    const language = r.pick(LANGUAGES);
    const svg = renderVisual(visual, undefined, language);
    const { top } = frameOf(visual, language);
    const grid = labelGrid(visual, top);
    // As tall as it is wide, inside the board, the choices beside it.
    if (grid.x(100) - grid.x(0) !== grid.y(100) - grid.y(0)) fail("the grid is not square", visual);
    if (grid.left < 0 || grid.x(100) > W || grid.top < top || grid.y(100) > H) fail("the grid leaves the board", visual);
    const markers = [...svg.matchAll(/<g data-marker="(\d+)"><circle cx="([^"]+)" cy="([^"]+)"[^>]*\/><text[^>]*>(\d+)<\/text><\/g>/g)];
    if (markers.length !== visual.markers.length) fail("a marker is missing", visual);
    markers.forEach(([, i, cx, cy, number], k) => {
      const m = visual.markers[k];
      if (+i !== k || +number !== k + 1 || +cx !== grid.x(m.x) || +cy !== grid.y(m.y)) fail(`marker ${k + 1} is not numbered at its point`, visual);
    });
    const bank = texts(svg).filter((t) => t.x >= grid.bank.left && t.raw.class !== "board-title");
    if (visual.hideChoices) {
      if (bank.length) fail("the choices are shown although hidden", visual);
    } else {
      if (bank.map((t) => t.value.replace(/&amp;/g, "&")).join("|") !== visual.choices.join("|")) fail("the choices are not listed in order", visual);
      if (grid.bank.right - grid.bank.left < 200) fail("the choices have no room", visual);
      checkTexts(bank.map((t) => `<text ${Object.entries(t.raw).map(([k, v]) => `${k}="${v}"`).join(" ")}>${t.value}</text>`).join(""), visual);
    }
    checkTexts(svg, visual, false);
    const label = svg.match(/aria-label="([^"]*)"/)![1];
    for (const [k] of visual.markers.entries()) if (!label.includes(`${k + 1}, `)) fail(`marker ${k + 1} is not said`, visual);
  }
});

// --- A definition, an explanation, a graded group ---------------------------------------

test("a definition, an explanation and a group draw whole, with what a tap opens beside what opens it", () => {
  const r = random(906);
  const make = {
    definition: () => ({ kind: "definition", prompt: words(r, 40), lines: Array.from({ length: r.int(1, 6) }, () => words(r, 60)) }),
    explanation: () => ({ kind: "explanation", lines: Array.from({ length: r.int(1, 6) }, () => words(r, 60)), ...(r.chance(0.5) ? { prompt: words(r, 40) } : {}) }),
    graded_group: () => ({
      kind: "graded_group",
      questions: Array.from({ length: r.int(1, 2) }, () => ({ text: words(r, 50), options: [...new Set(Array.from({ length: r.int(2, 4) }, () => words(r, 12)))] })),
      ...(r.chance(0.6) ? { hint: words(r, 120) } : {}),
    }),
  } satisfies Record<string, () => Visual>;
  for (const generate of Object.values(make)) {
    for (let n = 0; n < 1500; n++) {
      const visual = { ...generate(), ...(r.chance(0.4) ? { title: words(r, 80) } : {}) };
      const { kind } = visual;
      if (kind === "graded_group" && visual.questions.some((q) => q.options.length < 2)) continue;
      const language = r.pick(LANGUAGES);
      const svg = renderVisual(visual, undefined, language);
      checkTexts(svg, visual);
      const toggles = [...svg.matchAll(/data-reveal-toggle="(\w+)"/g)].map((m) => m[1]);
      const contents = [...svg.matchAll(/data-reveal="(\w+)"/g)].map((m) => m[1]);
      if (toggles.join() !== contents.join()) fail("an opener without what it opens", visual);
      if (kind !== "graded_group" && toggles.length !== 1) fail("no opener", visual);
      if (kind === "graded_group" && toggles.length !== (visual.hint ? 1 : 0)) fail("the hint has no opener", visual);
      if (kind === "definition" && !svg.includes(`data-ask="${language === "en" ? "What does “" : "¿Qué significa «"}`)) fail("the tap asks nothing", visual);
      if (kind === "graded_group") {
        visual.questions.forEach((q, k) => {
          const boxes = [...svg.matchAll(new RegExp(`<g data-question="${k}" data-option="(\\d)"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"`, "g"))]
            .map(([, i, x, y, w, h]) => ({ i: +i, x: +x, y: +y, right: +x + +w, bottom: +y + +h }));
          if (boxes.length !== q.options.length) fail(`question ${k + 1} lacks an option`, visual);
          for (const a of boxes) {
            if (a.x < 0 || a.right > W || a.y < 0 || a.bottom > H) fail("an option leaves the board", visual);
            for (const b of boxes) if (a.i < b.i && Math.min(a.right, b.right) > Math.max(a.x, b.x) && Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y)) fail("two options overlap", visual);
          }
        });
      }
    }
  }
});

test("a group's options keep one row while they fit the board's width, and take two when they do not", () => {
  assert.equal(new Set(optionBoxes(["1/2", "2/4", "3/6", "4/8"], TYPE.min, 1, 0)!.map((b) => b.y)).size, 1);
  assert.equal(optionBoxes(Array.from({ length: 4 }, (_, i) => `opción larga ${i}`), TYPE.min, 1, 0), null);
  const two = optionBoxes(Array.from({ length: 4 }, (_, i) => `opción larga ${i}`), TYPE.min, 2, 0);
  assert.ok(two);
  assert.equal(new Set(two.map((b) => b.y)).size, 2);
  // A box holds a stacked fraction's height, and every box of a question is as tall.
  const fractions = optionBoxes(["1/2", "2/4"], TYPE.min, 1, 0), words = optionBoxes(["uno", "dos"], TYPE.min, 1, 0);
  assert.ok(fractions && words);
  assert.ok(fractions[0].height > words[0].height);
});

// --- Over any drawing ------------------------------------------------------------------

test("a label_image's ruler and protractor lie where the tutor puts them on its grid, and every number they write stays on the board", () => {
  const r = random(908);
  for (let n = 0; n < 1500; n++) {
    const visual = labelImage(r);
    visual.ruler = { length: r.int(1, 30), ...(r.chance(0.5) ? { at: [r.int(0, 100), r.int(0, 100)] } : {}), ...(r.chance(0.5) ? { angle: r.int(0, 359) } : {}), ...(r.chance(0.5) ? { scale: r.int(1, 100) } : {}), ...(r.chance(0.5) ? { ticks: r.pick(TICKS) } : {}) };
    visual.protractor = { ...(r.chance(0.5) ? { at: [r.int(0, 100), r.int(0, 100)] } : {}), ...(r.chance(0.5) ? { angle: r.int(0, 359) } : {}), ...(r.chance(0.5) ? { arm: r.int(0, 180) } : {}) };
    const language = r.pick(LANGUAGES);
    const svg = renderVisual(visual, undefined, language);
    const frame = frameOf(visual, language);
    const grid = labelGrid(visual, frame.top);
    const ruler = rulerPlace(visual, frame), protractor = protractorPlace(visual, frame);
    assert.ok(ruler && protractor);
    if (visual.ruler.at && (ruler.x !== grid.x(visual.ruler.at[0]) || ruler.y !== grid.y(visual.ruler.at[1]))) fail("the ruler's 0 is not at its point", visual);
    if (!near(ruler.unit, ((visual.ruler.scale ?? 10) * grid.size) / 100, 1e-9)) fail("a unit of the ruler is not its grid steps", visual);
    if (!near(((-ruler.angle * 180) / Math.PI + 360) % 360, (visual.ruler.angle ?? 0) % 360, 1e-9)) fail("the ruler is not turned as said", visual);
    if (protractor.radius !== PROTRACTOR_RADIUS) fail("the protractor is not Perseus's size", visual);
    checkTexts(tool(svg, "ruler"), visual, true, TYPE.min);
    checkTexts(tool(svg, "protractor"), visual, true, TYPE.min);
    if (visual.protractor.arm !== undefined && !svg.includes(`>${visual.protractor.arm}°</text>`)) fail("the arm's angle is not written", visual);
    if (!svg.includes(`data-tool="ruler"`) || RULER_HEIGHT < TICK_ZONE + RULER_LABEL) fail("no ruler", visual);
  }
});

test("each new kind's example draws, says its overlay in words, and uses black and white only", () => {
  for (const [visual, said] of [
    [{ kind: "polygon", points: [[0, 0], [6, 0], [2, 4]], unit: "cm", ruler: { length: 7, unit: "cm" } }, "Regla de 7 cm sobre el lado 1"],
    [{ kind: "polygon", sides: [6, 5, 4], protractor: { corner: 2, arm: 40 } }, "Transportador en la esquina 2, con su brazo a 40°"],
    [{ kind: "clock", hour: 3, protractor: {} }, "Transportador"],
  ] satisfies [Visual, string][]) {
    const svg = renderVisual(visual, undefined, "es");
    assert.ok(svg.match(/aria-label="([^"]*)"/)![1].includes(said), said);
    const colours = new Set(svg.match(/#[0-9a-f]{3,6}\b/gi));
    for (const colour of colours) assert.ok(["#111", "#fff"].includes(colour.toLowerCase()), colour);
  }
});
