// A bar chart with every value written by its bar.
import type { Visual } from "../board-types.ts";
import { fitLines, H, INK, line, numericLabel, rect, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

const LABEL = TYPE.label;

// Upright bars when every label and value fits its bar's slot at the smallest
// size (a label on up to two lines); otherwise the bars lie down, one per row,
// with the labels in a column before them, as a long or crowded chart reads best.
export function barChart(v: Visual<"bar_chart">, frame: Frame) {
  const bars = v.bars.map((bar) => ({ ...bar, label: numericLabel(bar.label, frame.language), written: numericLabel(bar.value, frame.language) }));
  const slot = (W - 2 * SPACE.edge - 8) / bars.length;
  const upright = bars.every((bar) =>
    textWidth(bar.written, LABEL) <= slot - 6 && fitLines(bar.label, { size: LABEL, room: slot - 6, most: 2, least: LABEL }).lines
      .every((words) => textWidth(words, LABEL) <= slot - 6));
  return upright ? columns(bars, slot, frame) : rows(bars, frame);
}

type Bar = { label: string; value: number; written: string };

function columns(bars: Bar[], slot: number, { top }: Frame) {
  const labels = bars.map((bar) => fitLines(bar.label, { size: LABEL, room: slot - 6, most: 2, least: LABEL }).lines);
  const lines = Math.max(...labels.map((l) => l.length));
  const base = H - SPACE.edge - lines * LABEL * SPACE.leading - 4;
  const left = SPACE.edge + 8;
  const tallest = Math.max(...bars.map((bar) => bar.value), 1);
  // The tallest bar leaves room above it for its value.
  const scale = (base - top - LABEL - 12) / tallest;
  return (
    line(left - 8, base, W - SPACE.edge, base, STROKE.regular) +
    bars.map((bar, i) => {
      const height = bar.value * scale;
      const x = left + i * slot + slot * 0.2;
      const middle = x + slot * 0.3;
      return (
        rect(x, base - height, slot * 0.6, height, INK, i) +
        text(middle, base - height - 10, bar.written, { size: LABEL, weight: 600, room: slot - 6 }) +
        labels[i].map((words, k) => text(middle, Math.round((base + 6 + 0.75 * LABEL + k * LABEL * SPACE.leading) * 10) / 10, words,
          { size: LABEL, room: slot - 6 })).join("")
      );
    }).join("")
  );
}

function rows(bars: Bar[], { top }: Frame) {
  const pitch = (H - top - SPACE.edge) / bars.length;
  // A label is never taller than its row, so two never meet.
  const size = Math.min(LABEL, pitch / 1.15);
  const labelRoom = Math.min(W * 0.36, Math.max(...bars.map((bar) => textWidth(bar.label, size))));
  const valueRoom = Math.min(W * 0.3, Math.max(...bars.map((bar) => textWidth(bar.written, size))));
  const axis = SPACE.edge + labelRoom + 12;
  const longest = W - SPACE.edge - valueRoom - 12 - axis;
  const largest = Math.max(...bars.map((bar) => bar.value), 1);
  const thickness = Math.min(pitch * 0.62, 56);
  let out = line(axis, top, axis, H - SPACE.edge, STROKE.regular);
  bars.forEach((bar, i) => {
    const middle = top + pitch * (i + 0.5);
    const length = (bar.value / largest) * longest;
    const baseline = Math.round((middle + 0.35 * size) * 10) / 10;
    out += rect(axis, middle - thickness / 2, length, thickness, INK, i) +
      text(axis - 12, baseline, bar.label, { size, anchor: "end", room: labelRoom }) +
      text(axis + length + 10, baseline, bar.written, { size, anchor: "start", weight: 600, room: valueRoom });
  });
  return out;
}
