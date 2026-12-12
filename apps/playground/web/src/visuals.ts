// Draws a visual (contracts/visuals/visual.v1.schema.json) as SVG. It is a
// plain function from the description to a string, with no network, no image
// model and no state, so a drawing appears the moment the tutor asks for it.
// Black on white only: the same descriptions go to an e-ink screen.

import { escape, fitted, FONT, GLYPH, GREY, H, INK, line, numericLabel, rect, text, W } from "./board-svg.ts";
import { barModel, columnOperation, longDivision } from "./method-visuals.ts";
import { validPerimeter } from "./board-scene.ts";
import { exerciseChoices } from "./choices.ts";
import { wordsIn } from "./i18n.ts";

import type { Fraction, RenderOptions, Visual } from "./board-types.ts";

export const TOPIC = "aule.visual";

// Limit the precision of SVG path coordinates.
const rounded = (n: number) => String(Math.round(n * 100) / 100);

// How many decimals a number is written with: 0.25 has 2 and 1e-7 has 7.
function places(n: number) {
  const [digits, exponent = "0"] = String(n).split("e");
  return Math.max(0, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
}

// A tight a/b token like 3/4 is a fraction to stack. A division written with
// spaces ("12 / 4") keeps its slash and stays plain text, so the two read apart.
const FRACTION = /(\d+)\/(\d+)/g;

// A line split into runs: plain text, and {num, den} fractions, left to right.
type Run = { text: string } | { num: string; den: string };
function runs(raw: string): Run[] {
  const parts = [];
  let last = 0;
  for (const match of raw.matchAll(FRACTION)) {
    if (match.index > last) parts.push({ text: raw.slice(last, match.index) });
    parts.push({ num: match[1], den: match[2] });
    last = match.index + match[0].length;
  }
  if (last < raw.length) parts.push({ text: raw.slice(last) });
  return parts.length ? parts : [{ text: raw }];
}

// Numerator and denominator are a little smaller than the surrounding text.
const DIGIT = 0.78;

// How wide a run is at a given size. A stacked fraction is as wide as its taller
// column of digits plus a little air; it is also taller than a line of text,
// which the caller leaves vertical room for.
function runWidth(run: Run, size: number) {
  if ("text" in run) return run.text.length * size * GLYPH;
  return Math.max(run.num.length, run.den.length) * size * DIGIT * GLYPH + size * 0.5;
}

// Draws a line of text with any a/b written as a stacked fraction, the whole
// line centred on x with its text baseline at y.
function inlineMath(x: number, y: number, raw: string, size: number) {
  const parts = runs(raw);
  let left = x - parts.reduce((sum, run) => sum + runWidth(run, size), 0) / 2;
  let out = "";
  for (const run of parts) {
    const w = runWidth(run, size);
    if ("text" in run) {
      out += `<text x="${left}" y="${y}" font-size="${size}" font-weight="600" text-anchor="start">${escape(run.text)}</text>`;
    } else {
      const cx = left + w / 2;
      const small = Math.round(size * DIGIT * 10) / 10;
      const bar = y - size * 0.3;
      const half = (w - size * 0.5) / 2;
      out +=
        `<text x="${cx}" y="${bar - size * 0.12}" font-size="${small}" font-weight="600" text-anchor="middle">${escape(run.num)}</text>` +
        line(cx - half, bar, cx + half, bar, 2) +
        `<text x="${cx}" y="${bar + small * 0.95}" font-size="${small}" font-weight="600" text-anchor="middle">${escape(run.den)}</text>`;
    }
    left += w;
  }
  return out;
}

function exercise(v: Visual<"exercise">, top: number) {
  // Printed and historical boards keep the choices as readable text.
  const question = v.options && exerciseChoices(v);
  const lines = question ? [...question.lines, ...question.choices.options] : v.lines;
  const base = lines.length <= 2 ? 44 : lines.length <= 4 ? 32 : 26;
  // One size for every line, shrunk until the widest fits — stacked fractions
  // measured too — so the statement reads as one block and nothing is cut off.
  const widest = Math.max(
    ...lines.map((raw) => runs(raw).reduce((sum, run) => sum + runWidth(run, base), 0)),
    1,
  );
  const size = Math.round(Math.min(base, (base * (W - 40)) / widest, (H - top - 20) / (1.6 * lines.length)) * 10) / 10;
  const gap = size * 1.6;
  const first = top + (H - top - gap * (lines.length - 1)) / 2;
  return lines.map((raw, i) => inlineMath(W / 2, first + i * gap, raw, size)).join("");
}

// Source lines share an origin and a fixed character width so indentation and
// operators remain literal, even in an example with a deliberate mistake.
function code(v: Visual<"code">, top: number) {
  const lines = v.lines.map(raw => raw.replace(/\t/g, "    "));
  const size = Math.min(36, (W - 64) / (Math.max(1, ...lines.map(raw => raw.length)) * 0.62));
  const gap = size * 1.55;
  const first = top + (H - top - gap * (lines.length - 1)) / 2;
  return lines.map((raw, i) =>
    `<text x="32" y="${first + i * gap}" font-family="monospace" font-size="${size}" xml:space="preserve">${escape(raw)}</text>`
  ).join("");
}

// Transparent hit areas share the exact geometry of the ink underneath them.
// The light and dark outlines remain legible over either a filled or an empty cell.
function target(id: string, label: string, shape: string, board: RenderOptions) {
  return `<g role="button" tabindex="0" data-part="${id}" aria-label="${escape(label)}" aria-pressed="${board.point === id}" data-marked="${board.mark === id}">` +
    `<${shape} class="board-hit"/><${shape} class="board-outline"/><${shape} class="board-trace"/></g>`;
}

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

function fractionBars(v: Visual<"fraction_bars">, top: number, board?: RenderOptions, language?: string) {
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

function fractionCircle(v: Visual<"fraction_circle">, top: number, board?: RenderOptions, language?: string) {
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

function numberLine(v: Visual<"number_line">, top: number, language?: string) {
  const left = 50;
  const right = W - 50;
  const y = top + (H - top) * 0.62;
  const span = v.to - v.from;
  if (!(span > 0)) throw new Error("number_line: to must be greater than from");
  const x = (n: number) => left + ((n - v.from) / span) * (right - left);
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
  const ticks: { n: number; x: number; label: string }[] = [];
  for (let i = 0; i <= count; i += every) {
    const n = v.from + i * v.step;
    ticks.push({ n, x: x(n), label: numericLabel(Number(n.toFixed(decimals)), language) });
  }
  if (v.to - ticks[ticks.length - 1].n > v.step * 1e-9) ticks.push({ n: v.to, x: right, label: numericLabel(v.to, language) });
  const labelSize = Number.isInteger(v.step) && Number.isInteger(v.from) ? 16 : 34;
  const widest = Math.max(...ticks.map(t => t.label.length * labelSize * GLYPH));
  const last = ticks.length - 1;
  const distance = last ? ticks[1].x - ticks[0].x : right - left;
  const stride = Math.max(1, Math.ceil((widest + 8) / distance));
  const labels: string[] = [];
  const details: string[] = [];
  let out = line(left, y, right, y, 3);
  ticks.forEach((tick, i) => {
    out += line(tick.x, y - 9, tick.x, y + 9);
    // The last gap can be shorter than the rest, so room is measured to the end.
    if (i === 0 || i === last || (i % stride === 0 && ticks[last].x - tick.x >= widest + 8)) {
      labels.push(tick.label);
      out += text(tick.x, y + labelSize + 16, tick.label, {
        size: labelSize, room: 2 * Math.min(tick.x, W - tick.x) - 4,
      });
    }
  });
  // Position descriptions let a learner read an unlabelled mark without naming its answer.
  const place = (value: number) => {
    const on = ticks.findIndex(tick => Math.abs(tick.n - value) < v.step * every * 1e-8);
    return on >= 0
      ? wordsIn(language, "session.board_at_tick", { tick: on + 1 })
      : wordsIn(language, "session.board_after_tick", { tick: ticks.filter(tick => tick.n < value).length });
  };
  for (const mark of v.marks ?? []) {
    if (mark < v.from || mark > v.to) continue;
    details.push(wordsIn(language, "session.board_mark", { place: place(mark) }));
    out += `<circle cx="${x(mark)}" cy="${y}" r="8" fill="${INK}"/>`;
  }
  for (const jump of v.jumps ?? []) {
    const from = Math.max(v.from, Math.min(v.to, jump.from)), to = Math.max(v.from, Math.min(v.to, jump.to));
    const a = x(from), b = x(to);
    const arrow = wordsIn(language, "session.board_jump", { from: place(from), to: place(to) });
    details.push(jump.label ? arrow + " (" + numericLabel(jump.label, language) + ")" : arrow);
    const lift = Math.min(70, 24 + Math.abs(b - a) / 4);
    out += `<path d="M ${a} ${y - 12} Q ${(a + b) / 2} ${y - 12 - lift * 2} ${b} ${y - 12}" fill="none" stroke="${INK}" stroke-width="2" marker-end="url(#arrow)"/>`;
    // Centred on the arc, so a jump near an end has only twice its distance to the edge.
    const middle = (a + b) / 2;
    if (jump.label) out += text(middle, y - 22 - lift, numericLabel(jump.label, language), { size: 18, weight: 600, room: Math.min(160, 2 * Math.min(middle, W - middle) - 4) });
  }
  const description = wordsIn(language, "session.board_number_labels", { labels: labels.join("; ") });
  return { body: out, description: [description, ...details].join(". ") };
}

function dotArray(v: Visual<"dot_array">, top: number) {
  const cell = Math.min((W - 80) / v.columns, (H - top - 20) / v.rows, 56);
  const left = (W - cell * v.columns) / 2;
  const first = top + (H - top - cell * v.rows) / 2;
  let out = "";
  for (let r = 0; r < v.rows; r += 1) {
    for (let c = 0; c < v.columns; c += 1) {
      out += `<circle cx="${left + c * cell + cell / 2}" cy="${first + r * cell + cell / 2}" r="${cell * 0.32}" fill="${INK}"/>`;
    }
  }
  return out;
}

// The outline and interior strokes share a 24-unit square. Using paths keeps
// the object recognizable in print and on screens without an emoji font.
const counterIcons = new Map([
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

function counters(v: Visual<"counters">, top: number, language?: string) {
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

function table(v: Visual<"table">, top: number, language?: string) {
  const columns = v.headers.length;
  const rows = [v.headers, ...v.cells.map((row) => Array.from({ length: columns }, (_, i) => row[i] ?? ""))];
  const width = Math.min(W - 60, columns * 170);
  const cell = width / columns;
  const height = Math.min(46, (H - top - 16) / rows.length);
  const left = (W - width) / 2;
  return rows
    .map((row, r) =>
      row
        .map(
          (value, c) =>
            rect(left + c * cell, top + 6 + r * height, cell, height) +
            text(left + c * cell + cell / 2, top + 6 + r * height + height / 2 + 6, numericLabel(value, language), {
              size: 18,
              weight: r === 0 ? 700 : 400,
              room: cell - 12,
            }),
        )
        .join(""),
    )
    .join("");
}

function barChart(v: Visual<"bar_chart">, top: number, language?: string) {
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

function rectangle(v: Visual<"rectangle">, top: number, board?: RenderOptions, language?: string) {
  const room = { w: W - 220, h: H - top - 80 };
  const scale = Math.min(room.w / v.width, room.h / v.height);
  const w = Math.max(v.width * scale, 40);
  const h = Math.max(v.height * scale, 40);
  const x = (W - w) / 2;
  const y = top + (H - top - h) / 2 - 10;
  const unit = v.unit ? ` ${v.unit}` : "";
  const labelSize = board ? 32 : 20;
  const sides: [string, number, number, number, number][] = [
    ["top", x, y, x + w, y],
    ["right", x + w, y, x + w, y + h],
    ["bottom", x, y + h, x + w, y + h],
    ["left", x, y, x, y + h],
  ];
  const targets = board ? sides.map(([id, x1, y1, x2, y2]) =>
    target(id, wordsIn(board.language, `first.board_${id}`), `line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`, board)).join("") : "";
  return (
    rect(x, y, w, h) +
    text(x + w / 2, y + h + (board ? 40 : 30), `${numericLabel(v.width, language)}${unit}`, { size: labelSize, weight: 600 }) +
    text(x + w + 14, y + h / 2 + 7, `${numericLabel(v.height, language)}${unit}`, { size: labelSize, anchor: "start", weight: 600, room: W - x - w - 24 }) + targets
  );
}

function perimeter(v: Visual<"perimeter">, top: number, board?: RenderOptions) {
  const { startWidth, startHeight, width, height, unit } = v;
  if (!validPerimeter(v)) throw new Error("Invalid equal-perimeter comparison");
  const language = board?.language;
  const bottom = H - 100;
  const sideRoom = 112;
  const scale = Math.min((W / 2 - 40 - sideRoom) / Math.max(startWidth, width), (bottom - top - 84) / Math.max(startHeight, height));
  function drawing(columns: number, rows: number, centre: number, key: string) {
    const caption = wordsIn(language, `session.board_${key}_rectangle`);
    const w = scale * columns, h = scale * rows;
    const x = centre - sideRoom / 2 - w / 2, y = bottom - h;
    let grid = "";
    if (scale >= 14) {
      for (let col = 1; col < columns; col++) grid += line(x + scale * col, y, x + scale * col, bottom, 1);
      for (let row = 1; row < rows; row++) grid += line(x, y + scale * row, x + w, y + scale * row, 1);
    }
    return `<g role="img" aria-label="${escape(caption)}: ${columns} × ${rows} ${unit}">` +
      rect(x, y, w, h) + `<g opacity=".3">${grid}</g>` +
      text(x + w / 2, bottom + 39, `${columns} ${unit}`, { size: 34, weight: 600 }) +
      text(x + w + 10, y + h / 2 + 10, `${rows} ${unit}`, { size: 34, anchor: "start", room: sideRoom - 10 }) +
      text(centre, H - 13, caption, { size: 32, weight: 600, room: W / 2 - 38 }) + "</g>";
  }
  return text(W / 2, top + 35, `P = ${2 * (startWidth + startHeight)} ${unit}`, { size: 34, weight: 600 }) +
    drawing(startWidth, startHeight, W / 4, "original") + drawing(width, height, 3 * W / 4, "current");
}

// A polygon is described by how to build it, never by pixels: a number of equal
// sides, the three lengths of a triangle, or its corners. All three become the
// same list of corners, so one drawing serves every shape there will ever be.
// Corners are in the shape's own units with y upwards, in order around it.
function corners(v: Visual<"polygon">): [number, number][] {
  if (v.regular) {
    // The bottom side lies flat and is side 1; the rest follow round.
    const n = v.regular;
    const first = -Math.PI / 2 - Math.PI / n;
    return Array.from({ length: n }, (_, i) => {
      const angle = first + (2 * Math.PI * i) / n;
      return [Math.cos(angle), Math.sin(angle)];
    });
  }
  if (v.sides) {
    const [base, left, right] = v.sides;
    const longest = Math.max(base, left, right);
    if (longest >= base + left + right - longest) throw new Error("those sides do not make a triangle");
    const x = (base * base + left * left - right * right) / (2 * base);
    return [[0, 0], [base, 0], [x, Math.sqrt(Math.max(left * left - x * x, 0))]];
  }
  if (v.points) return v.points;
  throw new Error("A polygon needs corners, sides or a regular shape");
}

// What is written next to side i (from corner i to the next one).
function sideLabel(v: Visual<"polygon">, i: number, language?: string) {
  const unit = v.unit ? ` ${v.unit}` : "";
  if (v.sides) {
    // Given as base, left, right; the corners go base, right, left.
    const given = [0, 2, 1][i];
    return numericLabel(v.labels?.[given] ?? `${v.sides[given]}${unit}`, language);
  }
  if (v.labels?.[i] !== undefined) return numericLabel(v.labels[i], language);
  return v.regular && v.side && i === 0 ? `${numericLabel(v.side, language)}${unit}` : "";
}

function polygon(v: Visual<"polygon">, top: number, language?: string) {
  const shape = corners(v);
  const xs = shape.map(([x]) => x);
  const ys = shape.map(([, y]) => y);
  const span = { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  if (!(span.w > 0 && span.h > 0)) throw new Error("those corners do not make a shape");
  const room = { w: W - 320, h: H - top - 110 };
  const scale = Math.min(room.w / span.w, room.h / span.h);
  const left = (W - span.w * scale) / 2;
  const bottom = top + (H - top + span.h * scale) / 2 - 12;
  const at = shape.map(([x, y]) => ({
    x: left + (x - Math.min(...xs)) * scale,
    y: bottom - (y - Math.min(...ys)) * scale,
  }));
  const n = at.length;
  // Which way round the corners go, to tell the outside of each side from the
  // inside and a corner that points in from one that points out.
  const turn = Math.sign(at.reduce((sum, p, i) => sum + p.x * at[(i + 1) % n].y - at[(i + 1) % n].x * p.y, 0));
  const towards = (from: { x: number; y: number }, to: { x: number; y: number }, length: number) => {
    const d = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: ((to.x - from.x) / d) * length, y: ((to.y - from.y) / d) * length };
  };

  let out = `<path d="M ${at.map((p) => `${p.x} ${p.y}`).join(" L ")} Z" fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`;
  for (let i = 0; i < n; i++) {
    const here = at[i];
    const next = at[(i + 1) % n];
    const before = at[(i + n - 1) % n];
    // A small square in every corner that is a right angle.
    const u = towards(here, next, 16);
    const w = towards(here, before, 16);
    const pointsOut = Math.sign((here.x - before.x) * (next.y - here.y) - (here.y - before.y) * (next.x - here.x)) === turn;
    if (pointsOut && Math.abs(u.x * w.x + u.y * w.y) < 0.5) {
      out += `<path d="M ${here.x + u.x} ${here.y + u.y} l ${w.x} ${w.y} l ${-u.x} ${-u.y}" fill="none" stroke="${INK}" stroke-width="1.5"/>`;
    }
    const label = sideLabel(v, i, language);
    if (!label) continue;
    // Outside the shape, level with the middle of its side.
    const mid = { x: (here.x + next.x) / 2, y: (here.y + next.y) / 2 };
    const out2 = { x: (turn * u.y) / 16, y: (-turn * u.x) / 16 };
    const anchor = out2.x > 0.35 ? "start" : out2.x < -0.35 ? "end" : "middle";
    const x = mid.x + out2.x * 14;
    // A centred label on a tilted side is lifted by as much as the side rises
    // under half of it, so the label never runs across its own side.
    const lift = anchor === "middle" ? (Math.abs(out2.x / out2.y) * label.length * 20 * GLYPH) / 2 : 0;
    const y = mid.y + out2.y * 14 + (out2.y > 0.35 ? 16 + lift : out2.y < -0.35 ? -4 - lift : 7);
    const space = anchor === "start" ? W - x - 12 : anchor === "end" ? x - 12 : W - 40;
    out += text(x, y, label, { size: 20, anchor, weight: 600, room: space });
  }
  return out;
}

// A clock face with its two hands. The short hand moves with the minutes, as
// on a real clock: at 3:30 it is halfway between the 3 and the 4.
function clock(v: Visual<"clock">, top: number, language?: string) {
  const cx = W / 2;
  const faceHeight = H - top - (v.focusHand ? 50 : 0);
  const cy = top + faceHeight / 2;
  const r = Math.min(faceHeight / 2 - 14, 190);
  const at = (turn: number, length: number) => [cx + Math.sin(turn * 2 * Math.PI) * length, cy - Math.cos(turn * 2 * Math.PI) * length];
  const minute = v.minute ?? 0;
  let out = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="4"/>`;
  for (let tick = 0; tick < 60; tick += 1) {
    const [x1, y1] = at(tick / 60, r - (tick % 5 === 0 ? 14 : 7));
    const [x2, y2] = at(tick / 60, r - 2);
    out += line(x1, y1, x2, y2, tick % 5 === 0 ? 3 : 1);
  }
  for (let n = 1; n <= 12; n += 1) {
    const [x, y] = at(n / 12, r - 36);
    out += text(x, y + 9, n, { size: 26, weight: 600, room: 60 });
  }
  const hand = (name: "hour" | "minute", turn: number, length: number, width: number) => {
    const [x, y] = at(turn, length);
    const secondary = v.focusHand && v.focusHand !== name;
    const stroke = secondary ? `stroke="${GREY}" stroke-dasharray="6 7"` : `stroke="${INK}"`;
    return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" ${stroke} stroke-width="${width}" stroke-linecap="round"/>`;
  };
  const hourHand = hand("hour", ((v.hour % 12) + minute / 60) / 12, r * 0.45, v.focusHand === "hour" ? 12 : 9);
  const minuteHand = hand("minute", minute / 60, r - 62, v.focusHand === "minute" ? 8 : 5);
  // Keep the emphasized hand in front where the hands overlap.
  out += v.focusHand === "hour" ? minuteHand + hourHand : hourHand + minuteHand;
  out += `<circle cx="${cx}" cy="${cy}" r="8" fill="${INK}"/>`;
  if (!v.focusHand) return out;
  const key = v.focusHand === "hour" ? "session.board_clock_hour" : "session.board_clock_minute";
  const handLabel = wordsIn(language, key);
  out += text(cx, H - 14, handLabel, { size: 36, weight: 600 });
  return { body: out, description: wordsIn(language, "session.board_clock_focus", { hand: handLabel }) };
}

// The tune of the student's voice in a pronunciation drill, drawn by the
// agent from a measurement: the voiced stretches as a line around the
// speaker's own middle pitch, and an arrow for the way the end should go.
function contour(v: Visual<"contour">, top: number) {
  const left = 60;
  const right = W - 140;
  const middle = top + (H - top) / 2;
  const half = (H - top) / 2 - 40;
  const x = (i: number) => left + (i / Math.max(1, v.count - 1)) * (right - left);
  const y = (semitones: number) => middle - (Math.max(-12, Math.min(12, semitones)) / 12) * half;
  let out = `<line x1="${left}" y1="${middle}" x2="${right}" y2="${middle}" stroke="${GREY}" stroke-width="2" stroke-dasharray="6 8"/>`;
  for (const segment of v.segments) {
    const points = segment.values.map((value, i) => `${x(segment.from + i)},${y(value)}`).join(" ");
    out += segment.values.length === 1
      ? `<circle cx="${x(segment.from)}" cy="${y(segment.values[0])}" r="6" fill="${INK}"/>`
      : `<polyline points="${points}" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  // Where the end should go: a grey arrow after the line.
  const rise = v.expected === "rising" ? -1 : 1;
  const ax = right + 40;
  out += `<path d="M ${ax} ${middle - rise * 50} L ${ax + 60} ${middle + rise * 50}" stroke="${GREY}" stroke-width="8" stroke-linecap="round" marker-end="url(#arrow)"/>`;
  return out;
}

function diagram(v: Visual<"diagram">, top: number, board?: RenderOptions) {
  if (!Array.isArray(v.items) || v.items.length > 8) throw new Error("Invalid diagram");
  const seen = new Set();
  return v.items.map(({ part, shape, points, label }) => {
    if (!/^d[1-8]$/.test(part) || seen.has(part) || !Array.isArray(points) || points.length > 12 ||
        !points.every(p => Array.isArray(p) && p.length === 2 &&
          p.every(n => Number.isInteger(n) && n >= 0 && n <= 100))) throw new Error("Invalid diagram item");
    seen.add(part);
    const locations = points.map(([x, y]) => [32 + x * (W - 64) / 100, top + 20 + y * (H - top - 52) / 100]);
    const animated = board?.drawParts?.includes(part);
    let body, hit;
    if (shape === "text" && points.length === 1 && typeof label === "string" && label.length <= 96) {
      const [x, y] = locations[0];
      const size = fitted(label, 28, W - 80);
      const width = Math.min(W - 60, runs(label).reduce((sum, run) => sum + runWidth(run, size), 0));
      const centre = Math.max(24 + width / 2, Math.min(W - 24 - width / 2, x));
      body = `<g${animated ? ' data-board-draw="text"' : ""}>${inlineMath(centre, y, label, size)}</g>`;
      hit = `rect x="${centre - width / 2 - 5}" y="${y - size - 8}" width="${width + 10}" height="${size * 1.7}"`;
    } else {
      if (shape === "stroke" && points.length >= 2) {
        hit = `polyline points="${locations.map(p => p.join(",")).join(" ")}"`;
      } else if (["line", "arrow", "box", "ellipse"].includes(shape) && points.length === 2) {
        const [[x1, y1], [x2, y2]] = locations;
        if (shape === "ellipse") hit = `ellipse cx="${(x1 + x2) / 2}" cy="${(y1 + y2) / 2}" rx="${Math.abs(x2 - x1) / 2}" ry="${Math.abs(y2 - y1) / 2}"`;
        else if (shape === "box") hit = `rect x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}"`;
        else hit = `line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`;
      } else throw new Error("Invalid diagram geometry");
      body = `<${hit} fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"${shape === "arrow" ? ' marker-end="url(#arrow)"' : ""}${animated ? ' pathLength="1" data-board-draw="stroke"' : ""}/>`;
    }
    const description = shape === "text" ? label : wordsIn(board?.language, `first.board_${shape}`);
    if (!board) {
      const marker = v.mark === part ? `<${hit} fill="none" stroke="${GREY}" stroke-width="9" stroke-dasharray="6 5"/>` : "";
      return marker + body;
    }
    return body + target(part, `${part}. ${description}`, hit, board);
  }).join("");
}

function draw(visual: Visual, top: number, board?: RenderOptions, language?: string) {
  const kind = visual.kind;
  switch (kind) {
    case "diagram": return diagram(visual, top, board);
    case "perimeter": return perimeter(visual, top, { ...board, language });
    case "exercise": return exercise(visual, top);
    case "code": return code(visual, top);
    case "fraction_bars": return fractionBars(visual, top, board, language);
    case "fraction_circle": return fractionCircle(visual, top, board, language);
    case "number_line": return numberLine(visual, top, language);
    case "dot_array": return dotArray(visual, top);
    case "counters": return counters(visual, top, language);
    case "table": return table(visual, top, language);
    case "bar_chart": return barChart(visual, top, language);
    case "bar_model": return barModel(visual, top, language);
    case "column_operation": return columnOperation(visual, top, language);
    case "long_division": return longDivision(visual, top, language);
    case "rectangle": return rectangle(visual, top, board, language);
    case "garden": return rectangle({ kind: "rectangle", width: 8, height: 2, unit: "m" }, top);
    case "polygon": return polygon(visual, top, language);
    case "clock": return clock(visual, top, language);
    case "contour": return contour(visual, top);
  }
  throw new Error(`unknown kind of visual: ${kind}`);
}

/** A rendered part accepts a mouse click or keyboard activation. */
export function selectVisualPart(event: Event, board: { selectPart: (part: string) => boolean } | null) {
  if (event.type === "keydown" && (!("key" in event) || event.key !== "Enter" && event.key !== " ")) return;
  const part = (event.target as Element | null)?.closest?.<SVGElement>("[data-part]");
  const element = event.currentTarget as Element | null;
  if (!part?.dataset.part || !element?.contains(part) || !board?.selectPart(part.dataset.part)) return;
  event.preventDefault();
  // Space on a drawing must not also start push-to-talk.
  if (event.type === "keydown") event.stopPropagation();
  element.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
  part.setAttribute("aria-pressed", "true");
}

/** The visual as an SVG document. Throws on a kind it does not know. */
export function renderVisual(visual: Visual, board?: RenderOptions, language = board?.language) {
  if (!visual) throw new Error("unknown kind of visual: undefined");
  // A number line's free-text heading can repeat a decimal from the axis.
  const heading = visual.kind === "number_line" && language !== "en"
    ? visual.title?.replace(/(^|[^\p{L}\p{N}_.])(\d+\.\d+)(?![\p{L}\p{N}_]|\.\d)/gu,
      (_, before: string, value: string) => before + numericLabel(value, language))
    : visual.title;
  const top = heading ? 58 : 20;
  const title = heading ? text(W / 2, 38, heading, { size: 30, weight: 600 }) : "";
  const boardTitle = board && wordsIn(board.language, "first.board_title");
  const content = draw(visual, top, board, language);
  const description = typeof content === "string" ? heading ?? boardTitle ?? visual.kind
    : [heading, content.description].filter(Boolean).join(". ");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="${board && typeof content === "string" ? "group" : "img"}" aria-label="${escape(description)}" lang="${language === "en" ? "en" : "es"}" font-family="${FONT}" fill="${INK}">` +
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${INK}"/></marker></defs>` +
    `<rect class="board-paper" width="${W}" height="${H}" fill="#fff"/>` +
    title +
    (typeof content === "string" ? content : content.body) +
    "</svg>"
  );
}
