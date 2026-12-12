// A bar chart with every value written over its bar.
import type { Visual } from "../board-types.ts";
import { H, INK, line, numericLabel, rect, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function barChart(v: Visual<"bar_chart">, { top, language }: Frame) {
  const base = H - 44;
  const left = 60;
  const slot = (W - left - 30) / v.bars.length;
  const tallest = Math.max(...v.bars.map((bar) => bar.value), 1);
  const scale = (base - top - 26) / tallest;
  return (
    line(left - 10, base, W - 20, base, 3) +
    v.bars
      .map((bar, i) => {
        const height = bar.value * scale;
        const x = left + i * slot + slot * 0.2;
        return (
          rect(x, base - height, slot * 0.6, height, INK) +
          // Every value stays written, shrunk to its bar's slot so two never overlap.
          text(x + slot * 0.3, base - height - 8, numericLabel(bar.value, language), { size: 16, weight: 600, room: slot - 6 }) +
          text(x + slot * 0.3, base + 24, numericLabel(bar.label, language), { size: 16, room: slot - 6 })
        );
      })
      .join("")
  );
}
