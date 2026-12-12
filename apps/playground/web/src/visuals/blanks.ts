// An exercise whose statement has gaps to fill, as Khan Academy's Perseus
// dropdown and fill-in-the-blank, drawn as a worksheet prints them: a
// drop-down writes its choices in the sentence, ( < / > / = ), so they are read
// on paper, on the e-ink device and aloud alike; a gap for a tile is a dashed
// box and one to write in a plain box, each with its number while empty; the
// word bank sits under the statement. A gap is as wide as the widest thing it
// may hold, never as its answer, as Perseus sizes a blank by its widest tile.
// The agent counts the same widths (apps/agent/src/aule_agent/board_choices.py,
// drawn_length). The layout is a pure function the answer widget shares
// (widgets/exercise-blanks.ts), so what it lays over the drawing sits exactly
// on the gaps.

import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, GLYPH, GREY, H, INK, inlineMath, numericLabel, runWidth, runs, W } from "./design.ts";
import type { Frame } from "./types.ts";

type Exercise = Visual<"exercise">;
export type Blank = NonNullable<Exercise["blanks"]>[number];
export type BlankKind = "choices" | "number" | "text" | "tile";

/** A gap in a line of the statement: [[1]], [[2]]…, in order. */
export const GAP = /\[\[(\d+)\]\]/g;
// Characters a typed gap is wide, whatever is written in it.
const TYPED = { number: 5, text: 9 } as const;
// A raised or lowered gap is drawn this much smaller than its line.
const SCRIPT = 0.7;
// Line advance, and the room a gap's name takes over it, in sizes of the line.
const ADVANCE = 1.6;
const LABEL = 0.6;
// Below this the statement shrinks no more: past it a line wraps nothing, it only gets unreadable.
const SMALLEST = 12;

export function blankKind(blank: Blank): BlankKind {
  return blank.choices ? "choices" : blank.typed ?? "tile";
}

/** How many characters wide a gap is drawn: board_choices.drawn_length counts the same. */
export function gapChars(blank: Blank, tiles: readonly string[]) {
  const kind = blankKind(blank);
  if (kind === "choices") return (blank.choices ?? []).reduce((sum, choice) => sum + choice.length, 0) + 3 * (blank.choices ?? []).length + 1;
  if (kind === "tile") return Math.max(1, ...tiles.map((tile) => tile.length)) + 2;
  return TYPED[kind];
}

const NUMBER = /^[-−]?\d+(?:[.,]\d+)?$/;
const value = (text: string) => {
  const fraction = /^(\d+)\/(\d+)$/.exec(text);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  return NUMBER.test(text) ? Number(text.replace("−", "-").replace(",", ".")) : null;
};

/**
 * The word bank as it is shown: numbers by value, then words in the
 * language's order, each once with how many copies it has. Perseus shuffles
 * its bank; here the order is fixed, so it never points at the answer and the
 * screen, the device and the tutor's voice name the tiles alike.
 */
export function bank(tiles: readonly string[], language?: string) {
  const copies = new Map<string, number>();
  for (const tile of tiles) copies.set(tile, (copies.get(tile) ?? 0) + 1);
  const locale = language === "en" ? "en" : "es";
  return [...copies].map(([text, count]) => ({ text, copies: count })).sort((a, b) => {
    const [x, y] = [value(a.text), value(b.text)];
    if (x !== null && y !== null) return x - y || a.text.localeCompare(b.text, locale);
    if (x !== null || y !== null) return x !== null ? -1 : 1;
    return a.text.localeCompare(b.text, locale);
  });
}

type Atom = { text: string } | { num: string; den: string } | { gap: number };

// A line's words, stacked fractions and gaps, left to right; a mark with no gap behind it is text.
function atoms(line: string, gaps: number): Atom[] {
  const out: Atom[] = [];
  let last = 0;
  for (const match of line.matchAll(GAP)) {
    const gap = Number(match[1]) - 1;
    if (gap >= gaps) continue;
    if (match.index > last) out.push(...runs(line.slice(last, match.index)));
    out.push({ gap });
    last = match.index + match[0].length;
  }
  if (last < line.length) out.push(...runs(line.slice(last)));
  return out;
}

const width = (text: string, size: number) => text.length * size * GLYPH;

/** Where a gap is drawn: its box, and the size of the text in it. */
export type GapBox = { gap: number; kind: BlankKind; x: number; y: number; width: number; height: number; size: number };
/** Where one choice of a drop-down is written in its sentence. */
export type ChoiceBox = { gap: number; choice: string; x: number; y: number; width: number; height: number; size: number };
/** Where one tile of the bank is. */
export type TileBox = { text: string; copies: number; x: number; y: number; width: number; height: number; size: number };

type Placed = { atom: Atom; x: number; width: number };
type Row = { baseline: number; placed: Placed[]; size: number };

function measure(v: Exercise, size: number) {
  const blanks = v.blanks ?? [];
  const tiles = v.tiles ?? [];
  return v.lines.map((line) => {
    const parts = atoms(line, blanks.length).map((atom) => {
      if (!("gap" in atom)) return { atom, width: "text" in atom ? width(atom.text, size) : runWidth(atom, size) };
      const blank = blanks[atom.gap];
      const scale = blank?.script ? SCRIPT : 1;
      // A drop-down's own spaces sit around its brackets, so it reads apart from the words.
      return { atom, width: gapChars(blank, tiles) * size * scale * GLYPH };
    });
    const labelled = parts.some(({ atom }) => "gap" in atom && blanks[atom.gap]?.label);
    return { parts, width: parts.reduce((sum, part) => sum + part.width, 0), labelled };
  });
}

function bankRows(v: Exercise, size: number, language?: string) {
  const shown = bank(v.tiles ?? [], language);
  const height = size * 1.7;
  const rows: { tiles: { text: string; copies: number; width: number }[]; width: number }[] = [];
  for (const tile of shown) {
    const extra = tile.copies > 1 ? width(`×${tile.copies}`, size * 0.7) + size * 0.4 : 0;
    const w = width(numericLabel(tile.text, language), size) + size * 1.2 + extra;
    const row = rows[rows.length - 1];
    if (!row || row.width + 14 + w > W - 40) rows.push({ tiles: [{ ...tile, width: w }], width: w });
    else {
      row.tiles.push({ ...tile, width: w });
      row.width += 14 + w;
    }
  }
  return { rows, height, total: rows.length ? 24 + rows.length * height + (rows.length - 1) * 12 : 0 };
}

/**
 * The statement's layout at the largest size that fits the board, from
 * `top` down: every gap's box, every choice of a drop-down, every tile.
 */
export function layoutBlanks(v: Exercise, top: number, language?: string) {
  const base = v.lines.length <= 2 ? 44 : v.lines.length <= 4 ? 32 : 26;
  const room = H - top - 20;
  let size = base;
  let lines = measure(v, size);
  let tiles = bankRows(v, Math.min(size, 30), language);
  const height = (s: number, measured: typeof lines) =>
    measured.reduce((sum, line) => sum + s * (ADVANCE + (line.labelled ? LABEL : 0)), 0);
  while (size > SMALLEST) {
    const wide = Math.max(1, ...lines.map((line) => line.width));
    if (wide <= W - 40 && height(size, lines) + tiles.total <= room) break;
    size = Math.max(SMALLEST, Math.min(size - 1, Math.floor((size * (W - 40)) / wide)));
    lines = measure(v, size);
    tiles = bankRows(v, Math.min(size, 30), language);
  }
  const statement = height(size, lines);
  let y = top + Math.max(0, (room - statement - tiles.total) / 2);
  const rows: Row[] = [];
  const gaps: GapBox[] = [];
  const choices: ChoiceBox[] = [];
  const blanks = v.blanks ?? [];
  for (const line of lines) {
    y += line.labelled ? size * LABEL : 0;
    const baseline = y + size * 1.05;
    let x = (W - line.width) / 2;
    const placed: Placed[] = [];
    for (const part of line.parts) {
      placed.push({ atom: part.atom, x, width: part.width });
      if ("gap" in part.atom && blanks[part.atom.gap]) {
        const blank = blanks[part.atom.gap];
        const kind = blankKind(blank);
        const s = blank.script ? size * SCRIPT : size;
        const shift = blank.script === "super" ? -size * 0.45 : blank.script === "sub" ? size * 0.2 : 0;
        const box = { gap: part.atom.gap, kind, x, y: baseline + shift - s * 0.95, width: part.width, height: s * 1.25, size: s };
        gaps.push(box);
        if (kind === "choices") {
          // «( a / b / c )»: one bracket and a space, then each choice and « / » between.
          let left = x + width("( ", s);
          for (const choice of blank.choices ?? []) {
            const w = width(choice, s);
            choices.push({ gap: part.atom.gap, choice, x: left, y: box.y, width: w, height: box.height, size: s });
            left += w + width(" / ", s);
          }
        }
      }
      x += part.width;
    }
    rows.push({ baseline, placed, size });
    y += size * ADVANCE;
  }
  const tileBoxes: TileBox[] = [];
  let rowTop = y + 24;
  for (const row of tiles.rows) {
    let left = (W - row.width) / 2;
    for (const tile of row.tiles) {
      tileBoxes.push({ text: tile.text, copies: tile.copies, x: left, y: rowTop, width: tile.width, height: tiles.height, size: Math.min(size, 30) });
      left += tile.width + 14;
    }
    rowTop += tiles.height + 12;
  }
  return { size, rows, gaps, choices, tiles: tileBoxes };
}

const say = (language: string | undefined, key: string, values?: Record<string, string | number>) =>
  wordsIn(language, `session.${key}`, values);

/** A list said as a sentence says it: «a, b o c», «a, b or c». */
function listed(items: string[], language?: string) {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${say(language, "board_or")} ${items[items.length - 1]}`;
}

/**
 * The statement in words, each gap named where it is, as Perseus's
 * fill-in-the-blank reads its sentence aloud for a screen reader in one go,
 * and the word bank after it.
 */
export function describeBlanks(v: Exercise, language?: string) {
  const blanks = v.blanks ?? [];
  const sentence = v.lines.map((line) => line.replace(GAP, (_, n: string) => {
    const blank = blanks[Number(n) - 1];
    if (!blank) return "";
    const name = blank.label ?? say(language, "board_gap", { n });
    if (blank.choices) return `(${say(language, "board_gap_choose", { n, choices: listed(blank.choices.map((c) => numericLabel(c, language)), language) })})`;
    return `(${blank.label ? `${say(language, "board_gap", { n })}, ${name}` : name})`;
  })).join(" ");
  const shown = bank(v.tiles ?? [], language);
  const tiles = shown.length ? ` ${say(language, "board_tiles", { tiles: listed(shown.map((t) => numericLabel(t.text, language)), language) })}.` : "";
  return sentence + tiles;
}

/**
 * A line of the statement for the page's own card (the live board shows an
 * exercise answered on it as text that reflows at a phone's width): its words,
 * and each gap as an element the answer widget fills in place, numbered while
 * empty, a drop-down with its choices written in, as on the drawing.
 */
export function statementOf(document: Document, line: string, v: Exercise, language?: string): Node[] {
  const blanks = v.blanks ?? [];
  if (!blanks.length) return [document.createTextNode(line)];
  const out: Node[] = [];
  let last = 0;
  for (const match of line.matchAll(GAP)) {
    const index = Number(match[1]) - 1;
    const blank = blanks[index];
    if (match.index > last) out.push(document.createTextNode(line.slice(last, match.index)));
    last = match.index + match[0].length;
    // A mark with no gap behind it is only text, and stays as it was written.
    if (!blank) {
      out.push(document.createTextNode(match[0]));
      continue;
    }
    const gap = document.createElement("span");
    const kind = blankKind(blank);
    gap.className = `board-answer-blank board-answer-blank-${kind}`;
    gap.dataset.gap = String(index);
    if (blank.script) gap.dataset.script = blank.script;
    // As wide as the drawing makes it, whatever it holds.
    gap.style.minWidth = `${gapChars(blank, v.tiles ?? []) * GLYPH}em`;
    gap.textContent = kind === "choices"
      ? `( ${(blank.choices ?? []).map((choice) => numericLabel(choice, language)).join(" / ")} )`
      : String(index + 1);
    out.push(gap);
  }
  if (last < line.length) out.push(document.createTextNode(line.slice(last)));
  return out;
}

const label = (x: number, y: number, value: string, size: number, fill = INK, weight = 600) =>
  `<text x="${x}" y="${y}" font-size="${Math.round(size * 10) / 10}" font-weight="${weight}" text-anchor="middle" fill="${fill}">${escape(value)}</text>`;

export function blanks(v: Exercise, { top, language }: Frame) {
  const { rows, gaps, tiles } = layoutBlanks(v, top, language);
  const blanks = v.blanks ?? [];
  let out = "";
  for (const row of rows) {
    row.placed.forEach(({ atom, x, width: w }, i) => {
      if ("gap" in atom) return;
      if (!("text" in atom)) {
        out += inlineMath(x + w / 2, row.baseline, `${atom.num}/${atom.den}`, row.size);
        return;
      }
      const words = atom.text.trim();
      if (!words) return;
      // The width estimate is generous, so a word is set against the gap beside it, where a
      // hole would show: its end before a gap, its start after one, its middle between two.
      // A real space is about a third of the size: what SVG drops of the run's own spaces.
      const space = row.size * 0.3;
      const before = "gap" in (row.placed[i - 1]?.atom ?? {});
      const after = "gap" in (row.placed[i + 1]?.atom ?? {});
      const lead = (atom.text.length - atom.text.trimStart().length) * space;
      const trail = (atom.text.length - atom.text.trimEnd().length) * space;
      const [at, anchor] = after && !before ? [x + w - trail, "end"]
        : after && before ? [x + (w + lead - trail) / 2, "middle"]
        : before ? [x + lead, "start"]
        : [x + (atom.text.length - atom.text.trimStart().length) * row.size * GLYPH, "start"];
      out += `<text x="${at}" y="${row.baseline}" font-size="${row.size}" font-weight="600" text-anchor="${anchor}">${escape(words)}</text>`;
    });
  }
  for (const box of gaps) {
    const blank = blanks[box.gap];
    const middle = box.y + box.height * 0.76;
    if (box.kind === "choices") {
      const choices = blank.choices ?? [];
      const words = `( ${choices.map((choice) => numericLabel(choice, language)).join(" / ")} )`;
      out += `<text x="${box.x + box.width / 2}" y="${middle}" font-size="${box.size}" font-weight="600" text-anchor="middle" data-gap="${box.gap}">${escape(words)}</text>`;
    } else {
      // A tile goes in a dashed box, as a gap on a worksheet; what is written, in a plain one.
      const dash = box.kind === "tile" ? ' stroke-dasharray="7 5"' : "";
      out += `<rect x="${box.x + 3}" y="${box.y}" width="${box.width - 6}" height="${box.height}" rx="6" fill="none" stroke="${INK}" stroke-width="2"${dash} data-gap="${box.gap}"/>`;
      // Its number, small but never under 14, the smallest the board writes a label.
      const number = Math.min(Math.max(14, box.size * 0.6), box.height * 0.8);
      out += label(box.x + box.width / 2, box.y + box.height / 2 + number * 0.36, String(box.gap + 1), number, GREY);
    }
    if (blank.label) out += label(box.x + box.width / 2, box.y - 5, blank.label, Math.max(14, box.size * 0.45), INK, 400);
  }
  for (const tile of tiles) {
    const shown = numericLabel(tile.text, language);
    out += `<rect x="${tile.x}" y="${tile.y}" width="${tile.width}" height="${tile.height}" rx="10" fill="#fff" stroke="${INK}" stroke-width="2" data-tile="${escape(tile.text)}"/>`;
    const badge = tile.copies > 1 ? width(`×${tile.copies}`, tile.size * 0.7) + tile.size * 0.4 : 0;
    out += label(tile.x + (tile.width - badge) / 2, tile.y + tile.height * 0.66, shown, tile.size);
    if (badge) out += label(tile.x + tile.width - badge / 2 - tile.size * 0.3, tile.y + tile.height * 0.66, `×${tile.copies}`, tile.size * 0.7, GREY);
  }
  return { body: out, description: describeBlanks(v, language) };
}
