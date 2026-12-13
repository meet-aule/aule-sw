// A ruler and a protractor over a drawing, as Khan Academy's Perseus measurer
// widget lays them over its image (packages/perseus/src/widgets/measurer, drawn
// by Ruler and Protractor in packages/perseus/src/util/interactive.ts). Here
// they go over Aule's own drawings: a polygon, in its own units, along one of
// its sides and on one of its corners; a clock, centred on its face; and a
// label_image, at a point of its grid. Each mark is where its number says,
// computed, not scaled from a picture: Perseus's protractor is a PNG.
//
// The page moves and turns them (tools.ts) by drawing them again at another
// place, so their numbers stay upright, as they are easiest to read.
import type { Protractor, Ruler, Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { clockFace, PROTRACTOR_RIM } from "./clock.ts";
import { H, INK, PROTRACTOR_RADIUS, rounded, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import { labelGrid } from "./label-image.ts";
import { drawnSide, polygonLayout } from "./polygon.ts";
import type { Drawing, Frame } from "./types.ts";

// Marks rise from the measuring edge into TICK_ZONE of the ruler; its numbers,
// at the smallest readable size, sit in the rest.
export const TICK_ZONE = 30;
export const RULER_LABEL = TYPE.min;
export const RULER_HEIGHT = TICK_ZONE + Math.round(RULER_LABEL * 1.4);
// Perseus's protractor is 180 pixels across its radius; this one is a little
// larger, so that its two scales' numbers are readable on a phone.
export { PROTRACTOR_RADIUS };
// Where the protractor's numbers stand, in from its rim: the outer scale, then the inner.
export const OUTER = 34, INNER = 70;
// Marks nearer each other than this blur into grey: a ruler leaves out that level of them.
export const FINEST = 3;
const DEGREE = Math.PI / 180;

/**
 * Where a ruler lies: its 0 on the measuring edge at (x, y); `angle` the way
 * its numbers grow, in radians as the board turns them (clockwise, y down);
 * `side` 1 when its body lies clockwise of that edge on the board, −1 when
 * anticlockwise; `unit` how many board units one of its units is.
 */
export type RulerPlace = { x: number; y: number; angle: number; side: 1 | -1; unit: number; top?: number };
/**
 * Where a protractor lies: its centre, where its 0 points, which way its
 * degrees grow (1 clockwise on the board), its radius, and whether it has the
 * inner scale too (from the other end) or only the outer one.
 */
export type ProtractorPlace = {
  x: number; y: number; angle: number; side: 1 | -1; radius: number; inner?: boolean; top?: number;
  // Where its arm's angle is written: by default between its 0 and the arm; on a
  // clock, on a white tag over the centre, clear of the clock's numbers.
  readout?: "centre";
};
export type Point = { x: number; y: number };

/**
 * The height of each level of marks, as a fraction of the marks' room, as
 * Perseus's Ruler has them: with 10 marks to a unit, whole units 1, halves
 * 0.55 and the rest 0.35; with 1, 2, 4, 8 or 16, each halving 1, 0.6, 0.45,
 * 0.3 and 0.2. Each level is [every how many marks, height], widest first.
 */
export function tickHeights(ticks: number): [number, number][] {
  if (ticks === 10) return [[10, 1], [5, 0.55], [1, 0.35]];
  const sizes = [1, 0.6, 0.45, 0.3];
  const levels: [number, number][] = [];
  for (let every = ticks; every >= 1; every /= 2) levels.push([every, sizes.shift() ?? 0.2]);
  return levels;
}

/** The marks a ruler draws: mark i stands i / ticks units from its 0, at the height of the widest level it belongs to. */
export function rulerMarks(ruler: Pick<Ruler, "length" | "ticks">, unit: number) {
  const ticks = ruler.ticks ?? 10;
  const levels = tickHeights(ticks);
  const marks: { i: number; along: number; height: number }[] = [];
  for (let i = 0; i <= ruler.length * ticks; i++) {
    const [every, height] = levels.find(([n]) => i % n === 0) ?? [1, 0];
    // Whole units are always drawn; a finer level only where its marks stand apart.
    if (every !== ticks && (every * unit) / ticks < FINEST) continue;
    marks.push({ i, along: (i * unit) / ticks, height: height * TICK_ZONE });
  }
  return marks;
}

const point = (p: Point) => `${rounded(p.x)} ${rounded(p.y)}`;
// A tool's number is written only inside the drawing: not off the board, nor over the title above it (`top`).
const inside = (box: { left: number; right: number; top: number; bottom: number }, top = 2) =>
  box.left >= 2 && box.right <= W - 2 && box.top >= top && box.bottom <= H - 2;

const hundredths = (n: number) => Math.round(n * 100) / 100;

/** An upright label centred on `at`, as wide and tall as the board's text estimate makes it. */
function upright(at: Point, value: string, size: number, weight = 600) {
  const width = textWidth(value, size);
  return {
    // From its capitals' tops to its descenders, its baseline 0.35 of its size under `at`.
    box: { left: at.x - width / 2, right: at.x + width / 2, top: at.y - size * 0.37, bottom: at.y + size * 0.55 },
    markup: text(hundredths(at.x), hundredths(at.y + size * 0.35), value, { size, weight, room: W }),
  };
}

/** The ruler at `place`: its body, its marks, and its numbers where they fit apart and on the board. */
export function rulerMarkup(ruler: Ruler, place: RulerPlace) {
  const u = { x: Math.cos(place.angle), y: Math.sin(place.angle) };
  const n = { x: -u.y * place.side, y: u.x * place.side };
  const at = (along: number, across: number) => ({ x: place.x + u.x * along + n.x * across, y: place.y + u.y * along + n.y * across });
  const width = ruler.length * place.unit;
  const corners = [at(0, 0), at(width, 0), at(width, RULER_HEIGHT), at(0, RULER_HEIGHT)];
  // Clear plastic: the drawing under it still shows.
  let out = `<path d="M ${corners.map(point).join(" L ")} Z" fill="#fff" fill-opacity="0.72" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`;
  const ticks = ruler.ticks ?? 10;
  for (const mark of rulerMarks(ruler, place.unit)) {
    const a = at(mark.along, 0), b = at(mark.along, mark.height);
    out += `<line data-mark="${mark.i}" x1="${rounded(a.x)}" y1="${rounded(a.y)}" x2="${rounded(b.x)}" y2="${rounded(b.y)}" stroke="${INK}" stroke-width="${mark.i % ticks === 0 ? 2 : 1.25}"/>`;
  }
  // Whole units are numbered from 0. Where they would meet at a readable size,
  // the numbers between are thinned, as a number line's are: the ends always
  // keep theirs. The unit stands beside the 0 when there is room left for it
  // (the description says it anyway). An upright label reaches along the
  // ruler by its width and its height as the ruler turns.
  const reach = (value: string) => Math.abs(u.x) * textWidth(value, RULER_LABEL) + Math.abs(u.y) * RULER_LABEL * 0.92;
  const middle = TICK_ZONE + (RULER_HEIGHT - TICK_ZONE) / 2;
  const widest = reach(String(ruler.length));
  const stride = Math.max(1, Math.ceil((widest + 10) / place.unit));
  const wanted = [{ along: 0, value: "0" }, { along: ruler.length * place.unit, value: String(ruler.length) }];
  for (let k = stride; k < ruler.length; k += stride) wanted.push({ along: k * place.unit, value: String(k) });
  // The numbers come first: the unit only where it fits between the 0 and the next.
  if (ruler.unit) wanted.push({ along: reach("0") / 2 + 10 + reach(ruler.unit) / 2, value: ruler.unit });
  const kept: { from: number; to: number }[] = [];
  for (const label of wanted) {
    const half = reach(label.value) / 2;
    if (kept.some((other) => label.along - half < other.to + 10 && label.along + half > other.from - 10)) continue;
    const drawn = upright(at(label.along, middle), label.value, RULER_LABEL, label.value === ruler.unit ? 700 : 600);
    // A label off the board is left out with the end of the ruler that runs off it.
    if (!inside(drawn.box, place.top)) continue;
    out += drawn.markup;
    kept.push({ from: label.along - half, to: label.along + half });
  }
  return out;
}

/** The point `radius` from the protractor's centre, `degrees` round from its 0. */
export function protractorPoint(place: ProtractorPlace, degrees: number, radius: number) {
  const angle = place.angle + place.side * degrees * DEGREE;
  return { x: place.x + Math.cos(angle) * radius, y: place.y + Math.sin(angle) * radius };
}

/** How long the mark of each degree is: tens 16, fives 10, the rest 6, inward from the rim. */
export const degreeMark = (degrees: number) => (degrees % 10 === 0 ? 16 : degrees % 5 === 0 ? 10 : 6);

/**
 * Every how many degrees the scales are numbered, at the smallest readable
 * size: the fewest of 30, 45, 60 and 90 at which «180» keeps clear of its
 * neighbour on the inner scale. 0 and 180, the ends, are always numbered.
 */
export function protractorStep(radius: number, inner = true) {
  const room = textWidth("180", TYPE.min) + 12;
  return [30, 45, 60, 90].find((step) => 2 * (radius - (inner ? INNER : OUTER)) * Math.sin((step * DEGREE) / 2) >= room) ?? 90;
}

/**
 * The protractor at `place`: a half disc with a mark at every degree, and two
 * scales, as a school protractor has, so an angle is read from either side:
 * the outer counts from its 0, the inner from the other end. With `arm`, the
 * arm turned that many degrees, and the angle it makes written by the centre.
 */
export function protractorMarkup(place: ProtractorPlace, arm?: number) {
  const r = place.radius;
  const at = (degrees: number, radius: number) => protractorPoint(place, degrees, radius);
  const sweep = place.side === 1 ? 1 : 0;
  let out = `<path d="M ${point(at(0, r))} A ${r} ${r} 0 0 ${sweep} ${point(at(90, r))} A ${r} ${r} 0 0 ${sweep} ${point(at(180, r))} Z" fill="#fff" fill-opacity="0.72" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`;
  for (let d = 0; d <= 180; d++) {
    const a = at(d, r), b = at(d, r - degreeMark(d));
    out += `<line data-degree="${d}" x1="${rounded(a.x)}" y1="${rounded(a.y)}" x2="${rounded(b.x)}" y2="${rounded(b.y)}" stroke="${INK}" stroke-width="${d % 10 === 0 ? STROKE.thin : 1.25}"/>`;
  }
  const size = TYPE.min;
  const inner = place.inner !== false;
  const step = protractorStep(r, inner);
  for (let d = 0; d <= 180; d += step) {
    for (const [radius, value] of inner ? [[r - OUTER, d], [r - INNER, 180 - d]] : [[r - OUTER, d]]) {
      const c = at(d, radius);
      // Along the rim, its top outwards, turned over where that would stand it on its head.
      let turn = (place.angle / DEGREE + place.side * d + 90) % 360;
      if (turn > 180) turn -= 360;
      if (turn <= -180) turn += 360;
      if (Math.abs(turn) > 90) turn -= Math.sign(turn) * 180;
      // A number off the board is left out with the part of the protractor that runs off it.
      const half = textWidth(String(value), size) / 2 + size / 2;
      if (!inside({ left: c.x - half, right: c.x + half, top: c.y - half, bottom: c.y + half }, place.top)) continue;
      out += `<text data-scale="${radius === r - OUTER ? "outer" : "inner"}" x="${rounded(c.x)}" y="${rounded(c.y + size * 0.35)}" font-size="${size}" font-weight="600" text-anchor="middle" transform="rotate(${rounded(turn)} ${rounded(c.x)} ${rounded(c.y)})">${value}</text>`;
    }
  }
  const [zero, end] = [at(0, r), at(180, r)];
  out += `<line x1="${rounded(zero.x)}" y1="${rounded(zero.y)}" x2="${rounded(end.x)}" y2="${rounded(end.y)}" stroke="${INK}" stroke-width="2"/>` +
    `<circle cx="${rounded(place.x)}" cy="${rounded(place.y)}" r="4" fill="${INK}"/>`;
  if (arm !== undefined) out += armMarkup(place, arm);
  return out;
}

/** The arm turned `degrees` from 0, and the angle it makes written inside the half disc, upright. */
export function armMarkup(place: ProtractorPlace, degrees: number) {
  const tip = protractorPoint(place, degrees, place.radius + 16);
  // Near the centre, between the 0 and the arm, clear of the scales.
  const inside = place.readout === "centre" ? place : protractorPoint(place, Math.min(150, Math.max(30, degrees / 2)), place.radius * 0.22);
  // The angle is what the arm is for: where the protractor runs off the board, it is written at the board's edge.
  const size = TYPE.label;
  const half = textWidth(`${degrees}°`, size) / 2;
  const readout = { x: Math.max(half + 4, Math.min(W - half - 4, inside.x)), y: Math.max((place.top ?? 0) + 0.4 * size + 4, Math.min(H - 0.6 * size - 4, inside.y)) };
  return `<line data-arm="${degrees}" x1="${rounded(place.x)}" y1="${rounded(place.y)}" x2="${rounded(tip.x)}" y2="${rounded(tip.y)}" stroke="${INK}" stroke-width="${STROKE.regular}" stroke-linecap="round"/>` +
    `<circle cx="${rounded(tip.x)}" cy="${rounded(tip.y)}" r="7" fill="${INK}"/>` +
    (place.readout === "centre"
      ? `<rect x="${rounded(readout.x - half - 8)}" y="${rounded(readout.y - 0.55 * size)}" width="${rounded(2 * half + 16)}" height="${rounded(1.1 * size)}" rx="8" fill="#fff" stroke="${INK}" stroke-width="${STROKE.thin}"/>`
      : "") +
    `<text data-readout="${degrees}" x="${rounded(readout.x)}" y="${rounded(readout.y + 0.35 * size)}" font-size="${size}" font-weight="700" text-anchor="middle">${degrees}°</text>`;
}

const anticlockwise = (degrees = 0) => -degrees * DEGREE;

/** Where a drawing's ruler lies at first: along a polygon's side, or at a point of a label_image's grid. */
export function rulerPlace(v: Visual, frame: Frame): RulerPlace | null {
  const { top } = frame;
  if (v.kind === "polygon" && v.ruler) {
    const { at, turn, unit } = polygonLayout(v, frame);
    if (unit === null) throw new Error("ruler: a regular polygon needs its side to have units");
    const i = drawnSide(v, v.ruler.side ?? 1);
    if (!(i >= 0 && i < at.length)) throw new Error("ruler: the polygon has no such side");
    const a = at[i], b = at[(i + 1) % at.length];
    // Its body lies inside the shape, where no side's label is.
    return { x: a.x, y: a.y, angle: Math.atan2(b.y - a.y, b.x - a.x), side: turn < 0 ? -1 : 1, unit, top };
  }
  if (v.kind === "label_image" && v.ruler) {
    const grid = labelGrid(v, top);
    const unit = ((v.ruler.scale ?? 10) * grid.size) / 100;
    // At first along the foot of the picture, its body inside it.
    const [x, y] = v.ruler.at ? [grid.x(v.ruler.at[0]), grid.y(v.ruler.at[1])] : [grid.x(0), grid.y(100) - RULER_HEIGHT];
    return { x, y, angle: anticlockwise(v.ruler.angle), side: 1, unit, top };
  }
  return null;
}

/** Where a drawing's protractor lies at first: on a polygon's corner, on a clock's centre, or at a point of a label_image's grid. */
export function protractorPlace(v: Visual, frame: Frame): ProtractorPlace | null {
  const { top } = frame;
  if (v.kind === "polygon" && v.protractor) {
    const { at, turn } = polygonLayout(v, frame);
    const i = (v.protractor.corner ?? 1) - 1;
    if (!(i >= 0 && i < at.length)) throw new Error("protractor: the polygon has no such corner");
    const a = at[i], b = at[(i + 1) % at.length];
    // Its 0 along the side from that corner, its degrees growing into the shape.
    return { x: a.x, y: a.y, angle: Math.atan2(b.y - a.y, b.x - a.x), side: turn < 0 ? -1 : 1, radius: PROTRACTOR_RADIUS, top };
  }
  if (v.kind === "clock" && v.protractor) {
    const { cx, cy, r } = clockFace(v, top);
    // Its marks and numbers round the face, outside the clock's own; one scale,
    // from where its 0 is turned to, is all a clock's angle needs.
    return { x: cx, y: cy, angle: anticlockwise(v.protractor.angle), side: -1, radius: r + PROTRACTOR_RIM, inner: false, top, readout: "centre" };
  }
  if (v.kind === "label_image" && v.protractor) {
    const grid = labelGrid(v, top);
    const [gx, gy] = v.protractor.at ?? [50, 100];
    return { x: grid.x(gx), y: grid.y(gy), angle: anticlockwise(v.protractor.angle), side: -1, radius: PROTRACTOR_RADIUS, top };
  }
  return null;
}

function rulerWords(v: Visual, ruler: Ruler, language?: string) {
  const said = ruler.unit
    ? wordsIn(language, "session.board_ruler", { length: ruler.length, unit: ruler.unit })
    : wordsIn(language, "session.board_ruler_units", { length: ruler.length });
  return v.kind === "polygon" ? wordsIn(language, "session.board_ruler_side", { ruler: said, side: ruler.side ?? 1 }) : said;
}

function protractorWords(v: Visual, protractor: Protractor, language?: string) {
  const said = v.kind === "polygon"
    ? wordsIn(language, "session.board_protractor_corner", { corner: protractor.corner ?? 1 })
    : wordsIn(language, "session.board_protractor");
  return protractor.arm === undefined ? said : wordsIn(language, "session.board_protractor_arm", { protractor: said, degrees: protractor.arm });
}

/** The drawing with its ruler and protractor over it, when it has them, each in its own layer and said in words. */
export function measured(v: Visual, frame: Frame, drawing: Drawing): Drawing {
  const { language } = frame;
  const ruler = "ruler" in v ? v.ruler : undefined;
  const protractor = "protractor" in v ? v.protractor : undefined;
  if (!ruler && !protractor) return drawing;
  let body = typeof drawing === "string" ? drawing : drawing.body;
  const said = typeof drawing === "string" ? [] : [drawing.description];
  const atRuler = ruler && rulerPlace(v, frame);
  if (ruler && atRuler) {
    body += `<g data-tool="ruler">${rulerMarkup(ruler, atRuler)}</g>`;
    said.push(rulerWords(v, ruler, language));
  }
  const atProtractor = protractor && protractorPlace(v, frame);
  if (protractor && atProtractor) {
    body += `<g data-tool="protractor">${protractorMarkup(atProtractor, protractor.arm)}</g>`;
    said.push(protractorWords(v, protractor, language));
  }
  return { body, description: said.join(". ") };
}
