// Fractions as bars or as circles: equal wholes cut into equal parts, the
// numerator shaded, and on a live board every part a target to tap.
import type { Fraction, RenderOptions, Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitLines, H, INK, numericLabel, rect, rounded, SPACE, target, text, textWidth, TYPE, W } from "./design.ts";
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

// A fraction's label, as written beside or under its shape.
const labelOf = (fraction: Fraction, language?: string) =>
  fraction.labelled === false ? null : numericLabel(fraction.label ?? `${fraction.numerator}/${fraction.denominator}`, language);

const LABEL = 36;

export function fractionBars(v: Visual<"fraction_bars">, { top, board, language }: Frame) {
  const items = v.fractions;
  const wholes = items.map(wholeCount);
  const largest = Math.max(...wholes);
  const labels = items.map((fraction) => labelOf(fraction, language));
  const left = SPACE.edge + 8;
  // The labels take the room their longest needs, up to a third of the board; the bars the rest.
  const labelRoom = Math.min(W / 3, Math.max(0, ...labels.map((label) => (label ? textWidth(label, LABEL) : 0))));
  const width = W - left - SPACE.edge - (labelRoom ? labelRoom + 20 : 0);
  const interactive = largest === 1 && board;
  const rowGap = interactive ? 26 : 18;
  const available = (H - top - SPACE.edge - (items.length - 1) * rowGap) / items.length;
  const preferredHeight = Math.min(interactive ? 96 : 72, available);
  const rowHeight = largest === 1 ? preferredHeight : available;
  const gap = 10;
  const preferredWidth = largest === 1 ? width : Math.min(4 * preferredHeight, (width - gap) / 2);
  const unit = unitGrid(largest, width, rowHeight, preferredWidth, preferredHeight, gap);
  const firstY = top + (H - top - SPACE.edge - (rowHeight + rowGap) * items.length + rowGap) / 2;
  // A label is never taller than its row, so two never meet.
  const labelSize = Math.min(LABEL, (rowHeight + rowGap) / 1.05);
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
    const label = labels[i];
    if (label === null) return cells;
    return cells + text(left + width + 20, Math.round((y + rowHeight / 2 + 0.35 * labelSize) * 10) / 10, label,
      { size: labelSize, anchor: "start", weight: 600, room: labelRoom });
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
  const labels = items.map((fraction) => labelOf(fraction, language));
  const slot = (W - 2 * SPACE.edge) / items.length;
  // The labels under the circles, on two lines when one is too long for its circle's width.
  const slotRoom = slot - 8;
  const written = labels.map((label) => (label === null ? null : fitLines(label, { size: LABEL, room: slotRoom, most: 2, least: TYPE.floor })));
  const lines = Math.max(0, ...written.map((label) => label?.lines.length ?? 0));
  const band = lines ? LABEL * (0.3 + lines * SPACE.leading) : 0;
  const height = H - top - SPACE.edge - band;
  const gap = 12;
  const unit = unitGrid(largest, slot - 16, height, Math.min(slot * 0.86, height), Math.min(slot * 0.86, height), gap);
  const radius = unit.width / 2;
  const middleY = top + height / 2;
  return items.map((fraction, i) => {
    const middleX = SPACE.edge + slot * (i + 0.5);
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
    const label = written[i];
    if (label === null) return out;
    return out + label.lines.map((words, k) =>
      text(middleX, Math.round((firstY + (rows - 1) * pitch + radius + 10 + 0.75 * label.size + k * label.size * SPACE.leading) * 10) / 10, words,
        { size: label.size, weight: 600, room: slotRoom })).join("");
  }).join("");
}
