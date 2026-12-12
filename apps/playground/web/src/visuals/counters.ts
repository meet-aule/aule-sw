// Groups of counters, as dots or as small pictures, to count and compare.
import type { Visual } from "../board-types.ts";
import { fitLines, GREY, H, INK, numericLabel, SPACE, text, textWidth, TYPE, W, wrap } from "./design.ts";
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

const LABEL = TYPE.label;
const GAP = 28; // blank space between one group and the next

// The narrowest room in which `label` takes at most `lines` lines at `size`.
function need(label: string, size: number, lines: number) {
  const whole = textWidth(label, size);
  if (lines === 1) return whole;
  let lo = Math.max(...label.split(" ").filter(Boolean).map((word) => textWidth(word, size)), 0);
  let hi = whole;
  if (wrap(label, size, lo).length <= lines) return lo;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (wrap(label, size, mid).length <= lines) hi = mid;
    else lo = mid;
  }
  return hi;
}

type Block = { count: number; fill?: "solid" | "open"; label?: string; columns: number; rows: number };

/**
 * How large a counter can be when each group takes the width of its counters
 * or of its label, whichever is wider, and the labels take `lines` lines: the
 * groups never share room, so their labels never meet.
 */
function cellFor(blocks: Block[], needs: number[], height: number) {
  const rows = Math.max(...blocks.map((block) => block.rows));
  const room = W - 2 * SPACE.edge - GAP * (blocks.length - 1);
  const total = (cell: number) => blocks.reduce((sum, block, i) => sum + Math.max(block.columns * cell, needs[i]), 0);
  let lo = 0;
  let hi = Math.min(72, height / rows);
  if (total(hi) <= room) return hi;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (total(mid) <= room) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function counters(v: Visual<"counters">, { top, language }: Frame) {
  const icon = v.icon === undefined ? undefined : counterIcons.get(v.icon);
  if (v.icon !== undefined && !icon) throw new Error("Unknown counter icon");
  // Each group is laid out as a near-square block of counters.
  const blocks: Block[] = v.groups.map((group) => {
    const columns = Math.max(1, Math.round(Math.sqrt(group.count)));
    return { ...group, label: group.label === undefined ? undefined : numericLabel(group.label, language), columns, rows: Math.ceil(group.count / columns) };
  });
  const rows = Math.max(...blocks.map((block) => block.rows));
  const labelled = blocks.some((block) => block.label);
  // Labels on one line at the label size if that leaves the counters at least a
  // third of the largest they could be; otherwise on two or three lines, and
  // then smaller, down to the floor size.
  const plan = (size: number, lines: number) => {
    const height = H - top - SPACE.edge - (lines ? lines * size * SPACE.leading + 12 : 0);
    const needs = blocks.map((block) => (block.label ? need(block.label, size, lines) : 0));
    return { size, lines, height, needs, cell: cellFor(blocks, needs, height), largest: Math.min(72, height / rows) };
  };
  let chosen = plan(LABEL, labelled ? 1 : 0);
  search: for (let size = LABEL; labelled && size >= TYPE.floor; size--) {
    for (const lines of [1, 2, 3]) {
      chosen = plan(size, lines);
      if (chosen.cell >= chosen.largest / 3) break search;
    }
  }
  const { size: labelSize, lines, height, needs, cell } = chosen;
  const slots = blocks.map((block, i) => Math.max(block.columns * cell, needs[i]));
  const radius = cell * 0.36;
  const width = slots.reduce((sum, slot) => sum + slot, 0) + GAP * (blocks.length - 1);
  const firstRow = top + (height - rows * cell) / 2;
  let left = (W - width) / 2;
  let out = "";
  for (const [b, block] of blocks.entries()) {
    const start = left + (slots[b] - block.columns * cell) / 2;
    for (let i = 0; i < block.count; i += 1) {
      const cx = start + (i % block.columns) * cell + cell / 2;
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
      const words = fitLines(block.label, { size: labelSize, room: slots[b], most: lines, least: TYPE.floor });
      words.lines.forEach((part, k) => {
        const y = firstRow + rows * cell + 8 + 0.75 * words.size + k * words.size * SPACE.leading;
        out += text(left + slots[b] / 2, Math.round(y * 10) / 10, part, { size: words.size, weight: 600, room: slots[b] });
      });
    }
    left += slots[b] + GAP;
  }
  return out;
}
