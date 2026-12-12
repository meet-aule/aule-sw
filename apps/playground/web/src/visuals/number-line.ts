// A number line with its ticks, marks and jumps, and the set of numbers an
// inequality names.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, H, INK, line, numericLabel, places, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

// The room a name over a mark may take, and no more, so a long one stays over its dot.
const NAME_ROOM = 300;
/** Half a tick's length, above and below the line. */
export const TICK = 12;
/** How many places between two ticks a point stops at when respond does not say: Perseus's editor's default. */
export const SNAP_DIVISIONS = 2;

/**
 * The line's geometry, the one source for what draws on it: where it runs
 * (`y`, `left` to `right`, and `x` of a number), its ticks at its step and the
 * numbers written under them, in order, with their markup. The answer widget
 * (widgets/number-line-point.ts) places its point by this, and draws the
 * ticks again with it when the student cuts the line into other parts.
 */
export function scale(v: Visual<"number_line">, { top, language }: Frame) {
  // The line sits low enough for its jumps' arcs or its marks' names above it,
  // or in the middle of the board when it has neither.
  const y = v.jumps?.length || v.names?.length ? top + (H - top) * 0.62 : top + (H - SPACE.edge - top) / 2;
  const span = v.to - v.from;
  if (!(span > 0)) throw new Error("number_line: to must be greater than from");
  // Too many ticks to read: keep every k-th one. As Khan Academy's Perseus
  // number line does, both ends of the range are always ticks and always
  // labelled; only the ticks between them are thinned.
  const count = Math.floor(span / v.step + 1e-9);
  if (!Number.isFinite(count) || !(v.step > 0)) throw new Error("number_line: step must be positive and yield a finite tick count");
  const every = Math.max(1, Math.ceil(count / 20));
  // A tick is from plus whole steps, so it has no more decimals than they do.
  // Rounding to those drops arithmetic noise even beside zero, where
  // -0.3 + 3 × 0.1 is 5.6e-17.
  const decimals = Math.min(100, Math.max(places(v.from), places(v.step)));
  const values: number[] = [];
  for (let i = 0; i <= count; i += every) values.push(v.from + i * v.step);
  if (v.to - values[values.length - 1] > v.step * 1e-9) values.push(v.to);
  const written = (n: number) => numericLabel(n === v.to ? v.to : Number(n.toFixed(decimals)), language);
  // A few labels are written larger; a long line's at the smallest size, thinned below.
  const labelSize = values.length <= 11 ? TYPE.label + 3 : TYPE.label;
  // The line ends far enough in that the labels at its ends, always written, fit
  // whole. A line the student cuts into parts keeps its ends wherever its ticks
  // are, so they are set in for the larger labels.
  const inset = v.respond?.divisionRange ? TYPE.label + 3 : labelSize;
  const left = Math.max(50, SPACE.edge + textWidth(written(v.from), inset) / 2);
  const right = W - Math.max(50, SPACE.edge + textWidth(written(v.to), inset) / 2);
  const x = (n: number) => left + ((n - v.from) / span) * (right - left);
  const ticks = values.map((n) => ({ n, x: n === v.to ? right : x(n), label: written(n) }));
  const widest = Math.max(...ticks.map(t => textWidth(t.label, labelSize)));
  const last = ticks.length - 1;
  const distance = last ? ticks[1].x - ticks[0].x : right - left;
  const stride = Math.max(1, Math.ceil((widest + 8) / distance));
  // Two ticks are labelled whatever else is, and in bold, as Perseus labels
  // and highlights its labelRange: the ends, unless labelRange names others
  // (the agent keeps those on ticks of a line short enough to draw them all,
  // a step apart at least).
  const near = (a: number, b: number) => Math.abs(a - b) < v.step * every * 1e-8;
  const anchors = ticks.filter(tick => (v.labelRange ?? [v.from, v.to]).some(n => near(n, tick.n)));
  const clear = (tick: { x: number }) => anchors.every(anchor => Math.abs(anchor.x - tick.x) >= widest + 8);
  // Two anchors whose labels would meet: the right one goes a row lower, rather than either going smaller.
  const lowered = anchors.length > 1 && anchors[1].x - anchors[0].x < (textWidth(anchors[0].label, labelSize) + textWidth(anchors[1].label, labelSize)) / 2 + 8;
  const labels: string[] = [];
  let body = "";
  ticks.forEach((tick, i) => {
    body += line(tick.x, y - TICK, tick.x, y + TICK);
    const anchor = anchors.includes(tick);
    // The last gap can be shorter than the rest, so room is measured to the end.
    const shown = anchor || v.labelTicks !== false && clear(tick) &&
      (i === 0 || i === last || (i % stride === 0 && ticks[last].x - tick.x >= widest + 8));
    if (shown) {
      labels.push(tick.label);
      const row = lowered && tick === anchors[1] ? labelSize * SPACE.leading : 0;
      body += text(tick.x, y + labelSize + 18 + row, tick.label, {
        size: labelSize, room: 2 * Math.min(tick.x - SPACE.edge, W - SPACE.edge - tick.x),
        ...(anchor && v.labelRange ? { weight: 700 } : {}),
      });
    }
  });
  return { y, x, left, right, ticks, every, labels, body };
}

/**
 * The places a point stops at, left to right, as Khan Academy's Perseus
 * number line snaps it (snapNumLinePosition): place k is from + k × step /
 * snapDivisions, and the last is `to`, where the line always has a tick.
 */
export function snapPlaces(visual: Visual<"number_line">) {
  const divisions = visual.respond?.snapDivisions ?? SNAP_DIVISIONS;
  const unit = visual.step / divisions;
  let last = Math.floor((visual.to - visual.from) / unit + 1e-9);
  // Three thirds written as floats come to the end, not to a place beside it.
  if (visual.to - (visual.from + last * unit) <= unit * 1e-9) last -= 1;
  // Ten decimals keep a place within the tolerance the tutor matches it with
  // (1e-9) and drop a float's noise: 0.1 × 3 is sent as 0.3.
  const places = Array.from({ length: last + 1 }, (_, k) => Number((visual.from + k * unit).toFixed(10)));
  places.push(visual.to);
  return { places, divisions };
}

/** The place nearest a number, as the point snaps to it. */
export function nearestPlace(places: readonly number[], value: number) {
  let best = 0;
  for (let k = 1; k < places.length; k++) if (Math.abs(places[k] - value) < Math.abs(places[best] - value)) best = k;
  return best;
}

export function numberLine(v: Visual<"number_line">, frame: Frame) {
  const { top, language } = frame;
  const { y, x, left, right, ticks, every, labels, body } = scale(v, frame);
  const details: string[] = [];
  // The ticks are one group, which the tick controller draws again when the
  // student cuts the line into other parts (widgets/number-line-point.ts).
  let out = line(left, y, right, y, STROKE.regular) + `<g data-ticks="">${body}</g>`;
  // Position descriptions let a learner read an unlabelled mark without naming its answer.
  const place = (value: number) => {
    const on = ticks.findIndex(tick => Math.abs(tick.n - value) < v.step * every * 1e-8);
    return on >= 0
      ? wordsIn(language, "session.board_at_tick", { tick: on + 1 })
      : wordsIn(language, "session.board_after_tick", { tick: ticks.filter(tick => tick.n < value).length });
  };
  if (v.inequality) {
    const { body: ray, said } = inequality(v.inequality, x(v.inequality.value), y);
    out += ray;
    details.push(wordsIn(language, said, { place: place(v.inequality.value) }));
  }
  const shown = (v.marks ?? []).map((mark, i) => ({ mark, name: v.names?.[i] ?? "" })).filter(({ mark }) => mark >= v.from && mark <= v.to);
  for (const { mark, name } of shown) {
    out += `<circle cx="${x(mark)}" cy="${y}" r="10" fill="${INK}"/>`;
    details.push(name
      ? wordsIn(language, "session.board_named_mark", { name, place: place(mark) })
      : wordsIn(language, "session.board_mark", { place: place(mark) }));
  }
  out += names(shown.filter(({ name }) => name).map(({ mark, name }) => ({ at: x(mark), name })), y, top);
  for (const jump of v.jumps ?? []) {
    const from = Math.max(v.from, Math.min(v.to, jump.from)), to = Math.max(v.from, Math.min(v.to, jump.to));
    const a = x(from), b = x(to);
    const arrow = wordsIn(language, "session.board_jump", { from: place(from), to: place(to) });
    details.push(jump.label ? arrow + " (" + numericLabel(jump.label, language) + ")" : arrow);
    const lift = Math.min(70, 24 + Math.abs(b - a) / 4);
    out += `<path d="M ${a} ${y - 14} Q ${(a + b) / 2} ${y - 14 - lift * 2} ${b} ${y - 14}" fill="none" stroke="${INK}" stroke-width="${STROKE.regular}" marker-end="url(#arrow)"/>`;
    // Over the middle of its arc, moved in from the board's edge when a jump by
    // an end would push it off.
    if (jump.label) {
      const label = numericLabel(jump.label, language);
      const room = Math.min(300, W - 2 * SPACE.edge);
      const half = textWidth(label, fitted(label, TYPE.label, room)) / 2;
      const middle = Math.max(SPACE.edge + half, Math.min(W - SPACE.edge - half, (a + b) / 2));
      out += text(Math.round(middle * 100) / 100, y - 24 - lift, label, { size: TYPE.label, weight: 600, room });
    }
  }
  const description = wordsIn(language, "session.board_number_labels", { labels: labels.join("; ") });
  return { body: out, description: [description, ...details].join(". ") };
}

/**
 * The names of marks, each over its dot, moved in from the board's edge when it
 * would leave it, and a row higher when it would meet another. At TYPE.min, or
 * smaller only when the contract's eight names on one place do not fit between
 * the title and the line, and never under TYPE.floor.
 */
function names(named: { at: number; name: string }[], y: number, top: number) {
  if (!named.length) return "";
  const lay = (size: number) => {
    const rows: { left: number; right: number }[][] = [];
    const placed = named.map(({ at, name }) => {
      const half = textWidth(name, fitted(name, size, NAME_ROOM, TYPE.floor)) / 2;
      const middle = Math.max(SPACE.edge + half, Math.min(W - SPACE.edge - half, at));
      let row = 0;
      while (rows[row]?.some(taken => middle - half - 4 < taken.right && middle + half + 4 > taken.left)) row++;
      (rows[row] ??= []).push({ left: middle - half, right: middle + half });
      return { middle, name, baseline: y - 22 - row * size * SPACE.leading };
    });
    return { placed, highest: Math.min(...placed.map(p => p.baseline)) - 0.75 * size };
  };
  let size: number = TYPE.min;
  let laid = lay(size);
  while (laid.highest < top && size > TYPE.floor) laid = lay(--size);
  return laid.placed.map(({ middle, name, baseline }) =>
    text(Math.round(middle * 100) / 100, Math.round(baseline * 100) / 100, name, { size, weight: 700, room: NAME_ROOM, least: TYPE.floor })).join("");
}

// The ray of an inequality is twice the boldest stroke and its dot larger than
// a mark's, so the set reads in four greys with no colour.
const RAY = 2 * STROKE.bold;
const DOT = 14;
const HEAD = 24;

/**
 * The numbers less than, at most, at least or greater than a value, drawn as
 * Khan Academy's Perseus number line draws its inequality: a dot at the value,
 * open when the value itself is left out (lt, gt) and filled when it is in
 * (le, ge), and a ray from it that goes on past the end of the line, to the
 * board's margin.
 */
export function inequality({ rel }: { rel: "lt" | "le" | "ge" | "gt" }, at: number, y: number) {
  const open = rel === "lt" || rel === "gt";
  const toward = rel === "gt" || rel === "ge" ? 1 : -1;
  const tip = toward > 0 ? W - SPACE.edge : SPACE.edge;
  const base = tip - toward * HEAD;
  const start = at + toward * DOT;
  const ray = (toward > 0 ? base > start : base < start)
    ? `<path d="M ${start} ${y} L ${base} ${y}" fill="none" stroke="${INK}" stroke-width="${RAY}"/>`
    : "";
  const head = `<path d="M ${tip} ${y} L ${base} ${y - HEAD * 0.6} L ${base} ${y + HEAD * 0.6} Z" fill="${INK}"/>`;
  // Drawn last, so an open dot stays empty where the ray meets it.
  const dot = open
    ? `<circle cx="${at}" cy="${y}" r="${DOT - 2}" fill="#fff" stroke="${INK}" stroke-width="${STROKE.bold}"/>`
    : `<circle cx="${at}" cy="${y}" r="${DOT}" fill="${INK}"/>`;
  const said = open
    ? toward > 0 ? "session.board_ray_open_right" : "session.board_ray_open_left"
    : toward > 0 ? "session.board_ray_closed_right" : "session.board_ray_closed_left";
  return { body: ray + head + dot, said };
}
