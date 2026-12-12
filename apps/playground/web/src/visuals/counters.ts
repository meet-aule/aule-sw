// Groups of counters, as dots or as small pictures, to count and compare.
import type { Visual } from "../board-types.ts";
import { GREY, H, INK, numericLabel, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

// The outline and interior strokes share a 24-unit square. Using paths keeps
// the object recognizable in print and on screens without an emoji font.
// A pictograph (./plot.ts) draws the same pictures.
export const counterIcons = new Map([
  ["🦕", ["M1 11Q5 14 8 12Q10 8 15 10L16 5Q16 1 20 1H21Q24 1 23 4L20 5L19 12Q19 15 17 17V22H14L13 18Q11 19 9 18L8 22H5.5L6 17Q2 16 1 11Z", "M20 3h.4M8.5 13.5l1 .3m2-1.3 1 .3"]],
  ["⚽", ["M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Z", "m12 8 4 3-1.5 4.5h-5L8 11Zm0 0V3m4 8 5-2m-6.5 6.5 3.5 4m-8.5-4-3.5 4M8 11 3 9"]],
  ["✏️", ["M3 21l1-6L17 2q1-1 2 0l3 3q1 1 0 2L9 20Z", "m4 15 5 5M15 4l5 5M7 17 17 7"]],
  ["⭐", ["M12 1.5l3.2 6.4 7.1 1-5.2 5 1.2 7.1-6.3-3.4-6.3 3.4 1.2-7.1-5.2-5 7.1-1Z", ""]],
  ["🃏", ["M5 1.5h14q1.5 0 1.5 1.5v18q0 1.5-1.5 1.5H5q-1.5 0-1.5-1.5V3q0-1.5 1.5-1.5Z", "m12 7 3.5 5-3.5 5-3.5-5ZM6 5h1m10 14h1"]],
  ["🍎", ["M12 7C5 2 1 9 3.5 16c2 6 5 7 8.5 5 4 2 7 1 9-5 2.5-7-2-14-9-9Z M12 7q0-4-2-5m2 4q1-5 7-5-1 4-7 5Z", "M7.5 9q-2 1-2 4"]],
  ["🍬", ["M6 9 1 6l1 4-1 3 1 4 4-2a6.5 6.5 0 0 0 12 0l4 2 1-4-1-3 1-4-5 3A6.5 6.5 0 0 0 6 9Z", "M6 9q-1 3 0 6m12-6q1 3 0 6M8.5 16l5-9m-2 11 5-9"]],
  ["🎈", ["M12 2a7.5 8.5 0 0 0-1.4 16.8L9.5 21h5l-1.1-2.2A7.5 8.5 0 0 0 12 2Z M12 21q2 1-1 2", "M8 6q-1.5 1.5-1.5 4"]],
  ["🪙", ["M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Z", "M12 5a7 7 0 1 0 0 14 7 7 0 1 0 0-14ZM10 10l2-1v6m-2 0h4"]],
  ["🪁", ["M12 1 21 8l-9 10L3 8Z M12 18q-1 4 2 3t4 2", "M12 3v12M5.5 8h13"]],
]);

export function counters(v: Visual<"counters">, { top, language }: Frame) {
  const icon = v.icon === undefined ? undefined : counterIcons.get(v.icon);
  if (v.icon !== undefined && !icon) throw new Error("Unknown counter icon");
  const labelled = v.groups.some((group) => group.label);
  const gap = 28; // blank space between one group and the next
  const area = { width: W - 60, height: H - top - (labelled ? 52 : 24) };
  // Each group is laid out as a near-square block of counters.
  const blocks = v.groups.map((group) => {
    const columns = Math.max(1, Math.round(Math.sqrt(group.count)));
    return { ...group, columns, rows: Math.ceil(group.count / columns) };
  });
  const columns = blocks.reduce((sum, block) => sum + block.columns, 0);
  const rows = Math.max(...blocks.map((block) => block.rows));
  const cell = Math.min((area.width - gap * (blocks.length - 1)) / columns, area.height / rows, 64);
  const radius = cell * 0.36;
  const width = blocks.reduce((sum, block) => sum + block.columns * cell, 0) + gap * (blocks.length - 1);
  const firstRow = top + (area.height - rows * cell) / 2 + 6;
  let left = (W - width) / 2;
  let out = "";
  for (const block of blocks) {
    for (let i = 0; i < block.count; i += 1) {
      const cx = left + (i % block.columns) * cell + cell / 2;
      const cy = firstRow + Math.floor(i / block.columns) * cell + cell / 2;
      if (icon) {
        const [outline, details] = icon;
        const size = cell * 0.88;
        const open = block.fill === "open";
        out +=
          `<g role="img" aria-label="${v.icon}" transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 24})" stroke-linejoin="round" stroke-linecap="round">` +
          `<path d="${outline}" fill="${open ? "#fff" : INK}" stroke="${INK}" stroke-width="1.3"/>` +
          (details ? `<path d="${details}" fill="none" stroke="${open ? INK : "#fff"}" stroke-width="1.1"/>` : "") +
          "</g>";
        continue;
      }
      // "open" counters are grey, solid ones are black: two groups tell apart
      // on the four-grey e-ink screen without colour.
      out +=
        block.fill === "open"
          ? `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${GREY}" stroke="${INK}" stroke-width="2"/>`
          : `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${INK}"/>`;
    }
    if (block.label) {
      out += text(left + (block.columns * cell) / 2, firstRow + rows * cell + 26, numericLabel(block.label, language), {
        size: 18,
        weight: 600,
        room: block.columns * cell + gap,
      });
    }
    left += block.columns * cell + gap;
  }
  return out;
}
