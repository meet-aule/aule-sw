// A bar chart with every value written by its bar: one bar for each name, or
// two side by side for two groups compared (`series`), with a legend over them.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { barColours, type BarColour } from "./bar-colours.ts";
import { fitLines, fitted, H, inkOf, inksOf, line, numericLabel, rect, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

const LABEL = TYPE.label;

/** A bar: its value, as written, its fill in ink and the colour the page tells it apart by. */
type Bar = { value: number; written: string; fill: string; colour: BarColour };
/** A name with its bars, one or two. */
type Group = { label: string; bars: Bar[] };

// Upright bars when every label and value fits its bar's slot at the smallest
// size (a label on up to two lines); otherwise the bars lie down, one per row,
// with the labels in a column before them, as a long or crowded chart reads best.
export function barChart(v: Visual<"bar_chart">, frame: Frame) {
  const written = (value: string | number) => numericLabel(value, frame.language);
  if (!v.series) {
    // One series: a colour for each bar.
    const colours = barColours(v.bars.map(({ label }) => label));
    return bars(v.bars.map(({ label, value }, i) => ({
      label: written(label), bars: [{ value, written: written(value), fill: inkOf(colours[i]), colour: colours[i] }],
    })), frame);
  }
  const { series } = v;
  if (series.length !== 2 || v.bars.some(({ values }) => values?.length !== 2)) throw new Error("a bar chart of two series needs two values for each bar");
  // Two series: a colour for each, the same over every name; on the device, ink and grey.
  const colours = barColours(series, v.bars.map(({ label }) => label));
  const inks = inksOf(colours);
  const groups = v.bars.map(({ label, values }) => ({
    label: written(label), bars: values.map((value, k) => ({ value, written: written(value), fill: inks[k], colour: colours[k] })),
  }));
  return {
    body: legend(series, inks, colours, frame.top) + bars(groups, { ...frame, top: frame.top + LEGEND }),
    description: [
      wordsIn(frame.language, "session.board_bar_series", { series: series.join(", ") }),
      ...groups.map((group) => `${group.label}: ${group.bars.map((bar, k) => `${series[k]} ${bar.written}`).join(", ")}`),
    ].join(". "),
  };
}

// The legend's row: a swatch of each series as its bars are, and its name.
const LEGEND = 42, SWATCH = 28;

function legend(series: readonly string[], inks: readonly string[], colours: readonly BarColour[], top: number) {
  const lead = SWATCH + 10, apart = 40;
  const room = W - 2 * SPACE.edge - 2 * lead - apart;
  const size = fitted(series.join(""), LABEL, room);
  const widths = series.map((name) => textWidth(name, size));
  let x = (W - widths[0] - widths[1] - 2 * lead - apart) / 2;
  return series.map((name, k) => {
    const entry = rect(x, top + 4, SWATCH, SWATCH, inks[k], colours[k]) + text(x + lead, top + 4 + SWATCH / 2 + 0.35 * size, name, { size, anchor: "start", room });
    x += lead + widths[k] + apart;
    return entry;
  }).join("");
}

function bars(groups: Group[], frame: Frame) {
  const slot = (W - 2 * SPACE.edge - 8) / groups.length;
  const upright = groups.every(({ label, bars }) =>
    bars.every((bar) => textWidth(bar.written, LABEL) <= valueRoom(slot, bars.length)) &&
    fitLines(label, { size: LABEL, room: slot - 6, most: 2, least: LABEL }).lines.every((words) => textWidth(words, LABEL) <= slot - 6));
  return upright ? columns(groups, slot, frame) : rows(groups, frame);
}

// How much of its slot a name's bars take: two touch, so they need more of it.
const share = (count: number) => (count > 1 ? 0.84 : 0.6);
// A value has its slot, or the width of its own bar when another stands by it.
const valueRoom = (slot: number, count: number) => (count > 1 ? slot * share(count) / count : slot) - 6;

function columns(groups: Group[], slot: number, { top }: Frame) {
  const labels = groups.map((group) => fitLines(group.label, { size: LABEL, room: slot - 6, most: 2, least: LABEL }).lines);
  const lines = Math.max(...labels.map((l) => l.length));
  const base = H - SPACE.edge - lines * LABEL * SPACE.leading - 4;
  const left = SPACE.edge + 8;
  const tallest = Math.max(...groups.flatMap(({ bars }) => bars.map((bar) => bar.value)), 1);
  // The tallest bar leaves room above it for its value.
  const scale = (base - top - LABEL - 12) / tallest;
  return (
    line(left - 8, base, W - SPACE.edge, base, STROKE.regular) +
    groups.map(({ bars }, i) => {
      const thickness = slot * share(bars.length) / bars.length;
      const start = left + i * slot + slot * (1 - share(bars.length)) / 2;
      return bars.map((bar, k) => {
        const height = bar.value * scale;
        const x = start + k * thickness;
        return rect(x, base - height, thickness, height, bar.fill, bar.colour) +
          text(x + thickness / 2, base - height - 10, bar.written, { size: LABEL, weight: 600, room: valueRoom(slot, bars.length) });
      }).join("") +
        labels[i].map((words, k) => text(left + (i + 0.5) * slot, Math.round((base + 6 + 0.75 * LABEL + k * LABEL * SPACE.leading) * 10) / 10, words,
          { size: LABEL, room: slot - 6 })).join("");
    }).join("")
  );
}

function rows(groups: Group[], { top }: Frame) {
  const pitch = (H - top - SPACE.edge) / groups.length;
  const count = groups[0].bars.length;
  // A text is never taller than its row, so two never meet: a name has the
  // whole row, and a value the share of it that its bar has.
  const size = Math.min(LABEL, count > 1 ? pitch / count / 0.93 : pitch / 1.15);
  const written = groups.flatMap(({ bars }) => bars.map((bar) => bar.written));
  const labelRoom = Math.min(W * 0.36, Math.max(...groups.map((group) => textWidth(group.label, size))));
  const valueRoom = Math.min(W * 0.3, Math.max(...written.map((value) => textWidth(value, size))));
  const axis = SPACE.edge + labelRoom + 12;
  const longest = W - SPACE.edge - valueRoom - 12 - axis;
  const largest = Math.max(...groups.flatMap(({ bars }) => bars.map((bar) => bar.value)), 1);
  const thickness = Math.min(count > 1 ? pitch * share(count) / count : pitch * 0.62, 56);
  const baseline = (middle: number) => Math.round((middle + 0.35 * size) * 10) / 10;
  let out = line(axis, top, axis, H - SPACE.edge, STROKE.regular);
  groups.forEach(({ label, bars }, i) => {
    const middle = top + pitch * (i + 0.5);
    bars.forEach((bar, k) => {
      const place = k - (count - 1) / 2;
      const length = (bar.value / largest) * longest;
      out += rect(axis, middle + (place - 0.5) * thickness, length, thickness, bar.fill, bar.colour) +
        text(axis + length + 10, baseline(middle + place * Math.max(thickness, 0.93 * size)), bar.written, { size, anchor: "start", weight: 600, room: valueRoom });
    });
    out += text(axis - 12, baseline(middle), label, { size, anchor: "end", room: labelRoom });
  });
  return out;
}
