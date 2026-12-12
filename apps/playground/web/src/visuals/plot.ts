// A plot: bars, points joined by a line, columns of pictures, a histogram or a
// dot plot over a row of categories, as Khan Academy's Perseus plotter draws
// them. Its scale has a line every `scaleY` from 0 up to `maxY` rounded up to
// a whole line (Perseus: dimY = ceil(maxY / scaleY) * scaleY); in a pictograph
// or a dot plot each picture or dot stands for `scaleY`. The agent works the
// scale out the same way (apps/agent/src/aule_agent/plot.py) to refuse a plot
// the screen would clip, and both are held to contracts/visuals/plot-scales.json.
//
// Unlike Perseus's, every word lies flat (a child reads the scale's name over
// it, not up its side), names that do not fit stagger onto a second row instead
// of turning, and a pictograph says what one picture stands for.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { counterIcons } from "./counters.ts";
import { GLYPH, GREY, H, INK, line, numericLabel, places, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

type Plot = Visual<"plot">;

/** Pictures and dots stand for scaleY each: a value is a whole number of them. */
export const TILED: readonly Plot["chart"][] = ["pic", "dotplot"];
// A scale left out is the smallest round step that draws the plot in this many lines.
const ROUND_LINES = 10;

// Text sizes: the scale's numbers, the categories, and the axes' names.
const NUMBER = 16;
const CATEGORY = 18;
const NAME = 18;
// A category name smaller than this staggers the row instead.
const READABLE = 14;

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

// The room each named category has: half the way to its neighbours on its
// row on either side, and never past the board's edge.
function rooms(xs: number[], row: (k: number) => number) {
  return xs.map((x, k) => {
    const same = xs.map((other, j) => ({ other, j })).filter(({ j }) => j !== k && row(j) === row(k));
    const gaps = same.map(({ other }) => Math.abs(other - x));
    const nearest = gaps.length ? Math.min(...gaps) : W;
    return Math.min(nearest, 2 * Math.min(x, W - x)) - 8;
  });
}

const fits = (value: string, size: number, room: number) => Math.min(size, room / (Math.max(value.length, 1) * GLYPH));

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
  const widest = tiled ? 0 : Math.max(...marks.map((mark) => mark.length * NUMBER * GLYPH));
  const left = tiled ? 28 : 22 + widest + 10;
  const right = W - 24;
  const slot = (right - left) / n;
  const at = (i: number) => left + (i + 0.5) * slot;

  // The categories' names, on one row or staggered on two.
  const named = namedCategories(n, v.labelInterval);
  const names = named.map((i) => numericLabel(v.categories[i], language));
  const xs = named.map(at);
  let row = (_: number) => 0;
  let room = rooms(xs, row);
  if (names.length > 2 && names.some((name, k) => fits(name, CATEGORY, room[k]) < READABLE)) {
    row = (k) => k % 2;
    room = rooms(xs, row);
  }
  const rows = names.length > 2 && row(1) === 1 ? 2 : 1;

  // Down: a row for the scale's name (and a pictograph's key), the plot, the
  // ticks, the categories and the name of what they are.
  const head = v.yLabel || v.chart === "pic" ? 30 : 0;
  const tick = v.chart === "dotplot" ? 12 : 8;
  const plotTop = top + head + 14;
  const base = H - 8 - (v.xLabel ? 26 : 0) - (rows - 1) * 22 - tick - 18;
  const y = (value: number) => base - (Math.min(Math.max(value, 0), highest) / highest) * (base - plotTop);
  const tile = (base - plotTop) / lines;
  return {
    top, language, n, tiled, icon, step, lines, highest, marks, widest, left, right, slot, at,
    named, names, xs, row, room, head, tick, plotTop, base, y, tile,
  };
}

/** The marks of a plot at `values` (the visual's own, or a student's), and the plot in words. */
export function plotDrawing(v: Plot, values: readonly number[], frame: Frame) {
  const l = plotLayout(v, frame);
  const { n, tiled, icon, step, lines, highest, marks, widest, left, right, slot, at, named, names, xs, row, room, tick, plotTop, base, y, tile, top, language } = l;
  if (values.length !== v.values.length) throw new Error("plot: give one value per category, one fewer for a histogram");

  let out = "";
  if (!tiled) {
    // Perseus's horizontal lines, one per step, behind everything. Crisp, so a
    // line between two of the e-ink panel's pixels stays grey and is not
    // smoothed into a paler one that its four greys turn white.
    for (let k = 1; k <= lines; k++) out += `<line x1="${left}" y1="${y(k * step)}" x2="${right}" y2="${y(k * step)}" stroke="${GREY}" stroke-width="1" shape-rendering="crispEdges"/>`;
    // Every number of the scale that fits, from 0, and always the top, as Perseus keeps the last label.
    const every = Math.ceil((NUMBER * 1.4) / tile);
    const labelled = Array.from({ length: lines + 1 }, (_, k) => k).filter((k) => k % every === 0 || k === lines);
    if (labelled.length > 2 && lines - labelled[labelled.length - 2] < every) labelled.splice(-2, 1);
    for (const k of labelled) {
      out += line(left - 6, y(k * step), left, y(k * step)) +
        text(left - 10, y(k * step) + NUMBER * 0.35, marks[k], { size: NUMBER, anchor: "end", room: widest + 2 });
    }
  }

  // The marks: Perseus's bars are 0.7 of their slot, a histogram's touch.
  values.forEach((value, i) => {
    if (v.chart === "bar") {
      const width = slot * 0.7;
      out += `<rect x="${at(i) - width / 2}" y="${y(value)}" width="${width}" height="${base - y(value)}" fill="${INK}"/>`;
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
  if (v.chart !== "dotplot") out += line(left, plotTop - 4, left, base, 3);
  out += line(left, base, right, base, 3);
  // A tick under each category (a histogram's edge); a dot plot's named ones
  // half as long again, as Perseus draws them.
  for (let i = 0; i < n; i++) out += line(at(i), base, at(i), base + (named.includes(i) ? tick : 8), 2);
  names.forEach((name, k) => {
    out += text(xs[k], base + tick + 18 + row(k) * 22, name, { size: CATEGORY, room: room[k] });
  });
  if (v.xLabel) out += text((left + right) / 2, H - 12, v.xLabel, { size: NAME, weight: 600, room: right - left });

  // Over the plot: the scale's name, and what one picture stands for.
  let keyLeft = right;
  if (icon) {
    const each = "= " + scaleNumber(step, step, language);
    const width = each.length * NAME * GLYPH;
    keyLeft = right - width - 6 - 24;
    out += picture(icon, keyLeft + 12, top + 20 - 7, 24) +
      text(right, top + 20, each, { size: NAME, weight: 600, anchor: "end", room: width + 2 });
  }
  if (v.yLabel) out += text(16, top + 20, v.yLabel, { size: NAME, weight: 600, anchor: "start", room: keyLeft - 16 - 16 });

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
  return { body: `<g class="plot" data-top="${top}">${out}</g>`, inner: out, description };
}

export function plot(v: Plot, frame: Frame) {
  const { body, description } = plotDrawing(v, v.values, frame);
  return { body, description };
}
