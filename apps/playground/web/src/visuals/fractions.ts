// Fractions as bars or as circles: equal wholes cut into equal parts, the
// numerator shaded, and on a live board every part a target to tap.
import type { Fraction, RenderOptions, Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { H, INK, numericLabel, rect, rounded, target, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

// Every fraction in a comparison uses the same size whole, including any
// partly filled final whole. Zero still has one empty whole to partition.
function wholeCount({ numerator, denominator }: Fraction) {
  if (!Number.isInteger(numerator) || numerator < 0 || numerator > 24 ||
      !Number.isInteger(denominator) || denominator < 1 || denominator > 12) {
    throw new Error("Fraction outside the visual contract");
  }
  return Math.max(1, Math.ceil(numerator / denominator));
}

// Fit the largest units that all fractions can use. Prefer fewer rows at the
// same scale, so consecutive wholes read from left to right when space allows.
function unitGrid(count: number, width: number, height: number, unitWidth: number, unitHeight: number, gap: number) {
  let bestScale = 0;
  let columns = 1;
  for (let cols = count; cols >= 1; cols -= 1) {
    const rows = Math.ceil(count / cols);
    const scale = Math.min(1, (width - (cols - 1) * gap) / (cols * unitWidth),
      (height - (rows - 1) * gap) / (rows * unitHeight));
    if (scale > bestScale) {
      bestScale = scale;
      columns = cols;
    }
  }
  return { columns, width: unitWidth * bestScale, height: unitHeight * bestScale };
}

function barUnit(left: number, y: number, width: number, height: number, parts: number, shaded: number, row: number, board: RenderOptions | false | undefined) {
  const part = width / parts;
  let cells = "";
  for (let k = 0; k < parts; k += 1) {
    const x = left + k * part;
    cells += `<rect x="${x}" y="${y}" width="${part}" height="${height}" fill="${k < shaded ? INK : "#fff"}"/>`;
  }
  for (let k = 1; k < parts; k += 1) {
    const x = left + k * part;
    cells += `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + height}" stroke="${k < shaded ? "#fff" : INK}" stroke-width="2"/>`;
  }
  cells += rect(left, y, width, height);
  if (board) {
    for (let k = 0; k < parts; k += 1) {
      const cell = k + 1;
      const label = wordsIn(board.language, "first.board_cell", { row, cell, total: parts });
      cells += target(`r${row}c${cell}`, label, `rect x="${left + k * part + 2}" y="${y + 2}" width="${part - 4}" height="${height - 4}"`, board);
    }
  }
  return cells;
}

export function fractionBars(v: Visual<"fraction_bars">, { top, board, language }: Frame) {
  const items = v.fractions;
  const wholes = items.map(wholeCount);
  const largest = Math.max(...wholes);
  const left = 60;
  const width = items.every(f => f.labelled === false) ? W - 2 * left : 440;
  const interactive = largest === 1 && board;
  const rowGap = interactive ? 26 : 18;
  const available = (H - top - 30) / items.length - rowGap;
  const preferredHeight = Math.min(interactive ? 84 : 52, available);
  const rowHeight = largest === 1 ? preferredHeight : available;
  const gap = 10;
  const preferredWidth = largest === 1 ? width : Math.min(4 * preferredHeight, (width - gap) / 2);
  const unit = unitGrid(largest, width, rowHeight, preferredWidth, preferredHeight, gap);
  const firstY = top + (H - top - (rowHeight + rowGap) * items.length + rowGap) / 2;
  return items.map((fraction, i) => {
    const y = firstY + i * (rowHeight + rowGap);
    const rows = Math.ceil(wholes[i] / unit.columns);
    const firstUnitY = y + (rowHeight - rows * unit.height - (rows - 1) * gap) / 2;
    let cells = "";
    for (let u = 0; u < wholes[i]; u += 1) {
      const x = left + (u % unit.columns) * (unit.width + gap);
      const unitY = firstUnitY + Math.floor(u / unit.columns) * (unit.height + gap);
      cells += barUnit(x, unitY, unit.width, unit.height, fraction.denominator,
        fraction.numerator - u * fraction.denominator, i + 1, interactive);
    }
    if (fraction.labelled === false) return cells;
    const label = numericLabel(fraction.label ?? `${fraction.numerator}/${fraction.denominator}`, language);
    return cells + text(left + width + 20, y + rowHeight / 2 + 8, label, { size: 24, anchor: "start", weight: 600, room: W - left - width - 30 });
  }).join("");
}

function circleUnit(cx: number, cy: number, radius: number, parts: number, shaded: number, row: number, board: RenderOptions | false | undefined) {
  let targets = "";
  function slice(cell: number, shape: string) {
    const filled = cell <= shaded;
    if (board) {
      const label = wordsIn(board.language, "first.board_slice", { row, cell, total: parts });
      targets += target(`r${row}c${cell}`, label, shape, board);
    }
    const stroke = filled && parts > 1 ? "#fff" : INK;
    return `<${shape} fill="${filled ? INK : "#fff"}" stroke="${stroke}" stroke-width="3"/>`;
  }
  if (parts === 1) return slice(1, `circle cx="${cx}" cy="${cy}" r="${radius}"`) + targets;
  let out = "";
  for (let k = 0; k < parts; k += 1) {
    const a0 = -Math.PI / 2 + (k / parts) * 2 * Math.PI;
    const a1 = -Math.PI / 2 + ((k + 1) / parts) * 2 * Math.PI;
    const x0 = cx + radius * Math.cos(a0);
    const y0 = cy + radius * Math.sin(a0);
    const x1 = cx + radius * Math.cos(a1);
    const y1 = cy + radius * Math.sin(a1);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    out += slice(k + 1, `path d="M ${cx} ${cy} L ${rounded(x0)} ${rounded(y0)} A ${radius} ${radius} 0 ${large} 1 ${rounded(x1)} ${rounded(y1)} Z"`);
  }
  // Keep the outside edge continuous across both light and dark slices.
  return out + `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${INK}" stroke-width="3"/>` + targets;
}

export function fractionCircle(v: Visual<"fraction_circle">, { top, board, language }: Frame) {
  const items = v.fractions;
  const wholes = items.map(wholeCount);
  const largest = Math.max(...wholes);
  const slot = (W - 40) / items.length;
  const diameter = Math.min(slot * 0.68, (H - top - 56) * 0.92);
  const gap = 10;
  const unit = unitGrid(largest, slot - 16, H - top - 56, diameter, diameter, gap);
  const radius = unit.width / 2;
  const middleY = top + (H - top) / 2 - 8;
  return items.map((fraction, i) => {
    const middleX = 20 + slot * (i + 0.5);
    const columns = Math.min(wholes[i], unit.columns);
    const rows = Math.ceil(wholes[i] / columns);
    const pitch = unit.width + gap;
    const firstX = middleX - (columns - 1) * pitch / 2;
    const firstY = middleY - (rows - 1) * pitch / 2;
    let out = "";
    for (let u = 0; u < wholes[i]; u += 1) {
      out += circleUnit(firstX + (u % columns) * pitch, firstY + Math.floor(u / columns) * pitch,
        radius, fraction.denominator, fraction.numerator - u * fraction.denominator, i + 1, largest === 1 && board);
    }
    if (fraction.labelled === false) return out;
    const label = numericLabel(fraction.label ?? `${fraction.numerator}/${fraction.denominator}`, language);
    return out + text(middleX, firstY + (rows - 1) * pitch + radius + 28, label, { size: 22, weight: 600, room: slot - 8 });
  }).join("");
}
