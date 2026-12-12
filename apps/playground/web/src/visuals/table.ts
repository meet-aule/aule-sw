// A table with a row of headers. When the student fills it on the board
// (respond), each ? cell is an empty box the widget writes in
// (widgets/cells.ts), marked with its place among them; drawn without
// respond, as on the device, it keeps its ? to be answered by voice.
import type { Visual } from "../board-types.ts";
import { balance, H, INK, numericLabel, rect, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

const LARGEST = 36;
const PAD = 10;
const ROOM = W - 2 * SPACE.edge;

// How wide each column is at `size`: as wide as its longest cell when they all
// fit the board, otherwise its longest word plus a share of what is left in
// proportion to how much its cells want, so a column of names wraps before a
// column of numbers does. Null when even the longest words do not fit.
function columnWidths(rows: string[][], size: number) {
  const columns = rows[0].length;
  const natural = Array.from({ length: columns }, (_, c) => Math.max(...rows.map((row) => textWidth(row[c], size))) + 2 * PAD);
  const least = Array.from({ length: columns }, (_, c) =>
    Math.max(...rows.flatMap((row) => row[c].split(" ").map((word) => textWidth(word, size)))) + 2 * PAD);
  const wanted = natural.reduce((sum, w) => sum + w, 0);
  if (wanted <= ROOM) {
    // A short table is not stretched across the board, nor squeezed into its words.
    const total = Math.min(ROOM, Math.max(wanted, columns * 200));
    return natural.map((w) => w + (total - wanted) / columns);
  }
  const floor = least.reduce((sum, w) => sum + w, 0);
  if (floor > ROOM) return null;
  const extra = natural.reduce((sum, w, c) => sum + w - least[c], 0);
  return least.map((w, c) => w + ((ROOM - floor) * (natural[c] - w)) / extra);
}

// Every cell at one size, the largest at which each cell's words wrap within its
// column and all the rows fit the board; a cell's lines are centred in it.
export function table(v: Visual<"table">, { top, language }: Frame) {
  const columns = v.headers.length;
  const rows = [v.headers, ...v.cells.map((row) => Array.from({ length: columns }, (_, i) => row[i] ?? ""))]
    .map((row) => row.map((value) => numericLabel(value, language)));
  const room = H - top - SPACE.edge;
  const layout = (size: number) => {
    const widths = columnWidths(rows, size) ?? Array<number>(columns).fill(ROOM / columns);
    const lines = rows.map((row) => row.map((value, c) => balance(value, size, widths[c] - 2 * PAD)));
    const heights = lines.map((row) => Math.max(1, ...row.map((cellLines) => cellLines.length)) * size * SPACE.leading + size * 0.5);
    return { size, widths, lines, heights, fits: columnWidths(rows, size) !== null && heights.reduce((sum, h) => sum + h, 0) <= room };
  };
  let fit = layout(TYPE.floor);
  for (let size = LARGEST; size > TYPE.floor; size -= 1) {
    const tried = layout(size);
    if (tried.fits) {
      fit = tried;
      break;
    }
  }
  const { size, widths, lines, heights } = fit;
  const width = widths.reduce((sum, w) => sum + w, 0);
  let y = top + Math.max(0, (room - heights.reduce((sum, h) => sum + h, 0)) / 2);
  let out = "";
  let blank = 0;
  lines.forEach((row, r) => {
    let x = (W - width) / 2;
    row.forEach((cellLines, c) => {
      out += rect(Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(widths[c] * 100) / 100, Math.round(heights[r] * 100) / 100);
      if (v.respond && r > 0 && rows[r][c].trim() === "?") {
        const inset = 5;
        out += `<rect x="${Math.round((x + inset) * 100) / 100}" y="${Math.round((y + inset) * 100) / 100}" width="${Math.round((widths[c] - 2 * inset) * 100) / 100}" height="${Math.round((heights[r] - 2 * inset) * 100) / 100}" rx="6" fill="#fff" stroke="${INK}" stroke-width="${STROKE.thin}" stroke-dasharray="6 4" data-input="cell" data-blank="${blank++}"/>`;
        x += widths[c];
        return;
      }
      const first = y + heights[r] / 2 - ((cellLines.length - 1) * size * SPACE.leading) / 2 + 0.35 * size;
      cellLines.forEach((words, k) => {
        out += text(Math.round((x + widths[c] / 2) * 100) / 100, Math.round((first + k * size * SPACE.leading) * 10) / 10, words,
          { size, weight: r === 0 ? 700 : 400, room: widths[c] - 2 * PAD });
      });
      x += widths[c];
    });
    y += heights[r];
  });
  return out;
}
