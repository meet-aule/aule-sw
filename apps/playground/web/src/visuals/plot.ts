// A plot: bars, points joined by a line, columns of pictures, a histogram or a
// dot plot over a row of categories, as Khan Academy's Perseus plotter draws
// them. Its scale has a line every `scaleY` from 0 up to `maxY` rounded up to
// a whole line (Perseus: dimY = ceil(maxY / scaleY) * scaleY); in a pictograph
// or a dot plot each picture or dot stands for `scaleY`. The agent works the
// scale out the same way (apps/agent/src/aule_agent/plot.py) to refuse a plot
// the screen would clip, and both are held to contracts/visuals/plot-scales.json.
//
// Unlike Perseus's, every word lies flat (a child reads the scale's name over
// it, not up its side) at the design system's smallest readable size or
// larger; names that do not fit stagger onto a second row instead of turning,
// and a pictograph says what one picture stands for.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { barColours } from "./bar-colours.ts";
import { counterIcons } from "./counters.ts";
import { GREY, H, INK, inkOf, line, numericLabel, places, SPACE, STROKE, text, textWidth, tone, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

type Plot = Visual<"plot">;

/** Pictures and dots stand for scaleY each: a value is a whole number of them. */
export const TILED: readonly Plot["chart"][] = ["pic", "dotplot"];
// A scale left out is the smallest round step that draws the plot in this many lines.
const ROUND_LINES = 10;

// Every word and number of a plot is a label, and a row of them is a line apart.
const SIZE = TYPE.label;
const ROW = Math.ceil(SIZE * SPACE.leading);
// From a text's baseline up to its capitals' top, and down to its descenders.
const UP = Math.ceil(0.72 * SIZE);
const DOWN = Math.ceil(0.2 * SIZE);

/**
 * The smallest of 1, 2 and 5 times a power of ten that reaches `top` in ten
 * lines; at least 1 when every number is whole, so a count is not read in halves.
 */
export function roundStep(top: number, whole: boolean) {
  const least = top / ROUND_LINES;
  if (!(least > 0)) return 1;
  for (let exponent = Math.floor(Math.log10(least)) - 1; ; exponent++) {
    for (const times of [1, 2, 5]) {
      // A negative power divides, so 0.2 is the float nearest 2/10, as a tutor writes it.
      const step = exponent < 0 ? times / 10 ** -exponent : times * 10 ** exponent;
      if (step >= least * (1 - 1e-12)) return whole ? Math.max(step, 1) : step;
    }
  }
}

/** The step between the scale's lines, how many lines stand above 0, and the top. */
export function scaleOf(v: Pick<Plot, "values" | "maxY" | "scaleY">) {
  const top = v.maxY ?? Math.max(...v.values);
  const step = v.scaleY ?? roundStep(top, [...v.values, top].every(Number.isInteger));
  // In floats 0.3 / 0.1 is 2.9999999999999996: still three whole lines.
  const lines = Math.max(1, Math.ceil(top / step - 1e-9));
  return { step, lines, top: lines * step };
}

/** A value per category; a histogram's categories are the edges of its bars. */
export const valuesWanted = (v: Pick<Plot, "chart" | "categories">) =>
  v.chart === "histogram" ? v.categories.length - 1 : v.categories.length;

/**
 * A number of the scale as it is written: with the step's own decimals; past
 * four of them, to two and with ≈, as Perseus's plotter writes its scale
 * (KhanMath.roundToApprox(y, 2)).
 */
export function scaleNumber(n: number, step: number, language?: string) {
  const decimals = places(step) <= 4 ? places(step) : 2;
  const shown = Number(n.toFixed(decimals));
  const approximate = Math.abs(shown - n) > 1e-9 * Math.max(1, Math.abs(n));
  return (approximate ? "≈" : "") + numericLabel(shown, language);
}

// A value as the description says it: as written, to four decimals at most.
const said = (n: number, language?: string) => numericLabel(Number(n.toFixed(Math.min(places(n), 4))), language);

/** Which categories are named: every `labelInterval`-th and, as in Perseus, always the last. */
export function namedCategories(count: number, interval = 1) {
  return Array.from({ length: count }, (_, i) => i).filter((i) => i % interval === 0 || i === count - 1);
}

// Where each named category may be written: from halfway to its neighbour on
// its row on the left to halfway to the one on the right, a little apart from
// both, and never past the board's edge. A name keeps its tick in the middle,
// or slides inward when the edge is nearer than half its width.
type Span = { lo: number; hi: number };
function spans(xs: number[], row: (k: number) => number): Span[] {
  return xs.map((x, k) => {
    // Not findLast, which Safari has only from 15.4.
    let before = -1, after = -1;
    for (let j = 0; j < xs.length; j++) {
      if (row(j) !== row(k)) continue;
      if (j < k) before = j;
      else if (j > k && after < 0) after = j;
    }
    return {
      lo: before < 0 ? SPACE.edge : (xs[before] + x) / 2 + 4,
      hi: after < 0 ? W - SPACE.edge : (x + xs[after]) / 2 - 4,
    };
  });
}
const widths = (room: Span[]) => room.map(({ lo, hi }) => hi - lo);
const placed = (x: number, width: number, { lo, hi }: Span) => Math.min(Math.max(x, lo + width / 2), hi - width / 2);

// The largest size, up to the plot's, at which every name fits its room.
const largest = (names: string[], room: Span[]) =>
  Math.min(SIZE, ...names.map((name, k) => (room[k].hi - room[k].lo) / Math.max(textWidth(name, 1), 0.01)));
// Rows a crowded row of names staggers onto, at most.
const MOST_ROWS = 3;

/** A picture of the counters' set, `size` across, centred on (x, y). */
export function picture(icon: readonly string[], x: number, y: number, size: number) {
  const [outline, details] = icon;
  return `<g transform="translate(${x - size / 2} ${y - size / 2}) scale(${size / 24})" stroke-linejoin="round" stroke-linecap="round">` +
    `<path d="${outline}" fill="${INK}" stroke="${INK}" stroke-width="1.3"/>` +
    (details ? `<path d="${details}" fill="none" stroke="#fff" stroke-width="1.1"/>` : "") + "</g>";
}

/**
 * Where everything of a plot goes. The scale is the visual's own, never the
 * values a student sets on it, so it stays put while they change them; the
 * answer widget (widgets/plot-values.ts) lays its handles out on this too.
 */
export function plotLayout(v: Plot, { top, language }: Frame) {
  const n = v.categories.length;
  if (v.values.length !== valuesWanted(v)) throw new Error("plot: give one value per category, one fewer for a histogram");
  const tiled = TILED.includes(v.chart);
  const icon = v.chart === "pic" ? counterIcons.get(v.picture ?? "") : undefined;
  if (v.chart === "pic" && !icon) throw new Error("plot: a pictograph needs a known picture");
  const { step, lines, top: highest } = scaleOf(v);

  // Across: the scale's numbers on the left, then a slot per category. A
  // histogram's edges stand where Perseus puts them, half a slot in from each end.
  const marks = Array.from({ length: lines + 1 }, (_, k) => scaleNumber(k * step, step, language));
  const widest = tiled ? 0 : Math.max(...marks.map((mark) => textWidth(mark, SIZE)));
  const left = SPACE.edge + (tiled ? 12 : widest + 12);
  const right = W - SPACE.edge - 8;
  const slot = (right - left) / n;
  const at = (i: number) => left + (i + 0.5) * slot;

  // The categories' names at the plot's size: on one row, else staggered on
  // two or three; an axis of numbers (a dot plot's, a histogram's edges) names
  // fewer of them, every k-th and always the last, as Perseus's labelInterval;
  // only names that still do not fit, which every bar keeps, shrink, all
  // alike and never under the floor.
  let interval = v.labelInterval ?? 1;
  let named: number[] = [], names: string[] = [], xs: number[] = [], room: Span[] = [];
  let rows = 1, size: number = SIZE;
  for (let found = false; !found;) {
    named = namedCategories(n, interval);
    names = named.map((i) => numericLabel(v.categories[i], language));
    xs = named.map(at);
    for (rows = 1; rows <= Math.min(MOST_ROWS, names.length) && !found; rows++) {
      room = spans(xs, (k) => k % rows);
      found = largest(names, room) >= SIZE;
    }
    rows -= 1;
    if (found) break;
    if ((v.chart === "dotplot" || v.chart === "histogram") && named.length > 2) {
      interval += 1;
      continue;
    }
    size = Math.max(TYPE.floor, Math.floor(largest(names, room) * 10) / 10);
    break;
  }
  const row = (k: number) => k % rows;
  const pitch = Math.ceil(size * SPACE.leading);

  // Down, from the bottom: the name of what the categories are, their names on
  // one row or more, the ticks, the plot; over it a row for the scale's name
  // (and a pictograph's key). The names start under the scale's 0, which
  // stands by the axis.
  const tick = v.chart === "dotplot" ? 12 : 8;
  const xBaseline = H - SPACE.edge / 2 - DOWN;
  const lastRow = (v.xLabel ? xBaseline - UP - 6 : H - SPACE.edge / 2) - Math.ceil(0.2 * size);
  const firstRow = lastRow - (rows - 1) * pitch;
  const under = Math.max(tick + 4, Math.round(SIZE * 0.35) + DOWN + 2);
  const base = firstRow - Math.ceil(0.72 * size) - under;
  const head = v.yLabel || v.chart === "pic" ? ROW : 0;
  const headBaseline = top + UP + 2;
  // Room over the top line for its number's upper half.
  const plotTop = top + head + Math.ceil(SIZE / 2);
  const y = (value: number) => base - (Math.min(Math.max(value, 0), highest) / highest) * (base - plotTop);
  const tile = (base - plotTop) / lines;
  return {
    top, language, n, tiled, icon, step, lines, highest, marks, widest, left, right, slot, at,
    named, names, xs, row, room, size, pitch, head, headBaseline, tick, plotTop, base, firstRow, xBaseline, y, tile,
  };
}

/** The marks of a plot at `values` (the visual's own, or a student's), and the plot in words. */
export function plotDrawing(v: Plot, values: readonly number[], frame: Frame) {
  const l = plotLayout(v, frame);
  const { n, tiled, icon, step, lines, highest, marks, widest, left, right, slot, at, named, names, xs, row, room, tick, plotTop, base, y, tile, language } = l;
  if (values.length !== v.values.length) throw new Error("plot: give one value per category, one fewer for a histogram");

  let out = "";
  if (!tiled) {
    // Perseus's horizontal lines, one per step, behind everything. Crisp, so a
    // line between two of the e-ink panel's pixels stays grey and is not
    // smoothed into a paler one that its four greys turn white.
    for (let k = 1; k <= lines; k++) out += `<line x1="${left}" y1="${y(k * step)}" x2="${right}" y2="${y(k * step)}" stroke="${GREY}" stroke-width="${STROKE.hair}" shape-rendering="crispEdges"/>`;
    // Every number of the scale that has a row's room, from 0, and always the
    // top, as Perseus keeps the last label.
    const every = Math.ceil(ROW / tile);
    const labelled = Array.from({ length: lines + 1 }, (_, k) => k).filter((k) => k % every === 0 || k === lines);
    if (labelled.length > 2 && lines - labelled[labelled.length - 2] < every) labelled.splice(-2, 1);
    for (const k of labelled) {
      out += line(left - 6, y(k * step), left, y(k * step)) +
        text(left - 10, y(k * step) + SIZE * 0.35, marks[k], { size: SIZE, anchor: "end", room: widest + 2 });
    }
  }

  // The marks: Perseus's bars are 0.7 of their slot, a histogram's touch. Bars are
  // things to compare, so each has its colour; every other chart's marks are one series.
  const colours = v.chart === "bar" ? barColours(v.categories) : [];
  values.forEach((value, i) => {
    if (v.chart === "bar") {
      const width = slot * 0.7;
      const fill = inkOf(colours[i]);
      out += `<rect x="${at(i) - width / 2}" y="${y(value)}" width="${width}" height="${base - y(value)}" fill="${fill}"${fill === "none" ? ` stroke="${INK}" stroke-width="2"` : ""}${tone(colours[i])}/>`;
    } else if (v.chart === "histogram") {
      out += `<rect x="${at(i)}" y="${y(value)}" width="${slot}" height="${base - y(value)}" fill="${INK}" stroke="#fff" stroke-width="2"/>`;
    } else if (tiled) {
      const count = Math.min(lines, Math.round(value / step));
      const size = Math.min(tile, slot) * (icon ? 0.82 : 0.6);
      for (let j = 0; j < count; j++) {
        const cy = base - (j + 0.5) * tile;
        out += icon ? picture(icon, at(i), cy, size) : `<circle cx="${at(i)}" cy="${cy}" r="${Math.min(size / 2, 14)}" fill="${INK}"/>`;
      }
    }
  });
  if (v.chart === "line") {
    out += `<polyline points="${values.map((value, i) => `${at(i)},${y(value)}`).join(" ")}" fill="none" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`;
    out += values.map((value, i) => `<circle cx="${at(i)}" cy="${y(value)}" r="7" fill="${INK}"/>`).join("");
  }

  // The axes: a dot plot has only its line; the others stand on a corner.
  if (v.chart !== "dotplot") out += line(left, plotTop - 4, left, base, STROKE.regular);
  out += line(left, base, right, base, STROKE.regular);
  // A tick under each category (a histogram's edge); a dot plot's named ones
  // half as long again, as Perseus draws them.
  for (let i = 0; i < n; i++) out += line(at(i), base, at(i), base + (named.includes(i) ? tick : 8), STROKE.thin);
  // A name too long for its room even so is the contract's longest: it alone shrinks.
  names.forEach((name, k) => {
    const x = placed(xs[k], Math.min(textWidth(name, l.size), widths(room)[k]), room[k]);
    out += text(Math.round(x * 100) / 100, l.firstRow + row(k) * l.pitch, name, { size: l.size, room: widths(room)[k], least: TYPE.floor });
  });
  if (v.xLabel) out += text((left + right) / 2, l.xBaseline, v.xLabel, { size: SIZE, weight: 600, room: W - 2 * SPACE.edge, least: TYPE.floor });

  // Over the plot: the scale's name, and what one picture stands for.
  let keyLeft = W - SPACE.edge;
  if (icon) {
    const each = "= " + scaleNumber(step, step, language);
    const width = textWidth(each, SIZE);
    keyLeft = W - SPACE.edge - width - 8 - SIZE;
    out += picture(icon, keyLeft + SIZE / 2, l.headBaseline - Math.round(SIZE * 0.35), SIZE) +
      text(W - SPACE.edge, l.headBaseline, each, { size: SIZE, weight: 600, anchor: "end", room: width + 2 });
  }
  if (v.yLabel) out += text(SPACE.edge, l.headBaseline, v.yLabel, { size: SIZE, weight: 600, anchor: "start", room: keyLeft - SPACE.edge - SPACE.gap, least: TYPE.floor });

  // In words, for a screen reader: the kind of plot, each category's value, and the scale.
  const pairs = values.map((value, i) => {
    const name = v.chart === "histogram"
      ? wordsIn(language, "session.board_plot_range", { from: numericLabel(v.categories[i], language), to: numericLabel(v.categories[i + 1], language) })
      : numericLabel(v.categories[i], language);
    return `${name}: ${said(value, language)}`;
  });
  const each = scaleNumber(step, step, language);
  const scale = v.chart === "pic" ? wordsIn(language, "session.board_plot_picture", { step: each })
    : v.chart === "dotplot" ? wordsIn(language, "session.board_plot_dot", { step: each })
      : wordsIn(language, "session.board_plot_scale", { top: scaleNumber(highest, step, language), step: each });
  const description = [
    wordsIn(language, `session.board_plot_${v.chart}`) + (v.yLabel ? ` (${v.yLabel})` : ""),
    (v.xLabel ? `${v.xLabel}: ` : "") + pairs.join("; "),
    scale,
  ].join(". ");
  return { body: `<g class="plot" data-top="${l.top}">${out}</g>`, inner: out, description };
}

export function plot(v: Plot, frame: Frame) {
  const { body, description } = plotDrawing(v, v.values, frame);
  return { body, description };
}
