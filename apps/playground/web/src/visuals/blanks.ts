// An exercise whose statement has gaps to fill, as Khan Academy's Perseus
// dropdown and fill-in-the-blank, drawn as a worksheet prints them: a
// drop-down writes its choices in the sentence, ( < / > / = ), so they are read
// on paper, on the e-ink device and aloud alike; a gap for a tile is a dashed
// box and one to write in a plain box, numbered in a ring over it when there are
// two or more, never in it, where a number reads as the answer; the word bank sits under the statement. A gap is as wide as the widest thing it
// may hold, never as its answer, as Perseus sizes a blank by its widest tile.
// As the design system asks (design.ts), a long line wraps at its spaces, a
// gap never split, before anything is drawn under TYPE.min; only a statement
// as long as the contract allows comes down further, never under TYPE.floor.
// The live board shows the exercise as the page's card instead, its gaps the
// answer widget's controls (statementOf, widgets/exercise-blanks.ts).

import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { balance, escape, GREY, H, INK, inlineMath, lineBox, mathWidth, numericLabel, SPACE, STROKE, TYPE, textWidth, W } from "./design.ts";
import type { Frame } from "./types.ts";

type Exercise = Visual<"exercise">;
export type Blank = NonNullable<Exercise["blanks"]>[number];
export type BlankKind = "choices" | "number" | "text" | "tile";

/** A gap in a line of the statement: [[1]], [[2]]…, in order. */
export const GAP = /\[\[(\d+)\]\]/g;
const ROOM = W - 2 * SPACE.edge;
// The statement starts large and comes down to the smallest size that fits, as an exercise's does.
const LARGEST = 48;
// Characters the agent counts a typed gap as (board_choices.TYPED_WIDTH), and
// how wide it is drawn: five digits, nine letters, whatever is written in it.
const TYPED = { number: 5, text: 9 } as const;
const TYPED_EMS = { number: textWidth("00000", 1), text: textWidth("abcdeoxyz", 1) } as const;
// The air inside a gap's box, on each side, as a share of the size.
const PAD = 0.35;
// A raised or lowered gap moves this share of the size off the line.
const SHIFT = 0.3;

export function blankKind(blank: Blank): BlankKind {
  return blank.choices ? "choices" : blank.typed ?? "tile";
}

/**
 * Whether the gaps to fill are numbered: only when there are two or more, so
 * the tutor can say which; a lone gap needs no name. A drop-down never is: its
 * choices are written in it.
 */
export function numbered(blanks: readonly Blank[]) {
  return blanks.filter((blank) => blankKind(blank) !== "choices").length > 1;
}

/** How many characters wide the agent counts a gap (board_choices.drawn_length), its budget for a line. */
export function gapChars(blank: Blank, tiles: readonly string[]) {
  const kind = blankKind(blank);
  if (kind === "choices") return (blank.choices ?? []).reduce((sum, choice) => sum + choice.length, 0) + 3 * (blank.choices ?? []).length + 1;
  if (kind === "tile") return Math.max(1, ...tiles.map((tile) => tile.length)) + 2;
  return TYPED[kind];
}

/** A drop-down as the sentence writes it: «( < / > / = )». */
const written = (blank: Blank, language?: string) => `( ${(blank.choices ?? []).map((choice) => numericLabel(choice, language)).join(" / ")} )`;

/** How wide a gap is drawn at `size`: as wide as what it may hold, never as its answer. */
export function gapWidth(blank: Blank, tiles: readonly string[], size: number, language?: string) {
  const kind = blankKind(blank);
  if (kind === "choices") return textWidth(written(blank, language), size);
  const inside = kind === "tile" ? Math.max(0.6, ...tiles.map((tile) => textWidth(numericLabel(tile, language), 1))) : TYPED_EMS[kind];
  return (inside + 2 * PAD) * size;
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

/** A line's words (with stacked fractions) and its gaps, left to right; a mark with no gap behind it is text. */
type Piece = { text: string } | { gap: number };
function pieces(line: string, gaps: number): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const match of line.matchAll(GAP)) {
    const gap = Number(match[1]) - 1;
    if (gap >= gaps) continue;
    if (match.index > last) out.push({ text: line.slice(last, match.index) });
    out.push({ gap });
    last = match.index + match[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}

/** Where a gap is drawn: its box, and the size of the text in it. */
export type GapBox = { gap: number; kind: BlankKind; x: number; y: number; width: number; height: number; size: number };
/** Where one tile of the bank is. */
export type TileBox = { text: string; copies: number; x: number; y: number; width: number; height: number; size: number };

type Row = { pieces: { piece: Piece; x: number; width: number }[]; baseline: number; up: number; down: number };

// The ring round a gap's number, as a share of its size, small(): a picture's markers' (label-image.ts).
const RING = 0.67;
/** The size of a gap's number, a name over it and a tile: TYPE.min when the statement is at least that. */
const small = (size: number) => Math.max(TYPE.floor, Math.min(TYPE.min, size));

/**
 * The statement's layout at the largest size that fits the board, from `top`
 * down: its rows (a long line wrapped at its spaces), every gap's box and
 * every tile of the bank.
 */
export function layoutBlanks(v: Exercise, top: number, language?: string) {
  const blanks = v.blanks ?? [];
  const counted = numbered(blanks);
  const tiles = v.tiles ?? [];
  const width = (piece: Piece, size: number) =>
    "gap" in piece ? gapWidth(blanks[piece.gap], tiles, size, language) : mathWidth(piece.text, size);
  const measure = (raw: string, size: number) => pieces(raw, blanks.length).reduce((sum, piece) => sum + width(piece, size), 0);
  const room = H - SPACE.edge - top;

  function rowsAt(size: number) {
    const parts = v.lines.flatMap((line) => balance(line, size, ROOM, measure).map((raw, i) => ({ raw, first: i === 0 })));
    const rows = parts.map(({ raw, first }) => {
      const list = pieces(raw, blanks.length);
      const words = list.map((piece) => ("text" in piece ? piece.text : "")).join("");
      const box = lineBox(words, size);
      let up = Math.max(box.up, 0.95 * size), down = Math.max(box.down, 0.3 * size);
      for (const piece of list) {
        if (!("gap" in piece)) continue;
        const blank = blanks[piece.gap];
        if (blank.script === "super") up = Math.max(up, (0.95 + SHIFT) * size);
        if (blank.script === "sub") down = Math.max(down, (0.3 + SHIFT) * size);
        // A gap's name, or else its number in a ring, sits over it.
        const over = blank.label ? 1.05 * small(size) : counted && blankKind(blank) !== "choices" ? 2 * RING * small(size) + 4 : 0;
        if (over) up = Math.max(up, (0.95 + (blank.script === "super" ? SHIFT : 0)) * size + over);
      }
      return { raw, first, list, up, down, wide: measure(raw, size) };
    });
    const gap = (first: boolean) => (first ? 0.45 : 0.2) * size;
    const statement = rows.reduce((sum, row, i) => sum + row.up + row.down + (i ? gap(row.first) : 0), 0);
    const tile = small(size);
    const shown = bank(tiles, language).map((t) => {
      const badge = t.copies > 1 ? textWidth(`×${t.copies}`, tile) + 0.3 * tile : 0;
      return { ...t, width: textWidth(numericLabel(t.text, language), tile) + 2 * PAD * tile + badge, badge };
    });
    const bankRows: (typeof shown)[] = [];
    let used = Infinity;
    for (const t of shown) {
      if (used + SPACE.gap + t.width > ROOM) {
        bankRows.push([t]);
        used = t.width;
      } else {
        bankRows[bankRows.length - 1].push(t);
        used += SPACE.gap + t.width;
      }
    }
    const tileHeight = 1.45 * tile;
    const bankHeight = bankRows.length ? 1.5 * SPACE.gap + bankRows.length * tileHeight + (bankRows.length - 1) * SPACE.gap / 2 : 0;
    const fits = rows.every((row) => row.wide <= ROOM) && statement + bankHeight <= room;
    return { size, rows, gap, statement, tile, tileHeight, bankRows, bankHeight, fits };
  }

  let laid = rowsAt(LARGEST);
  for (let size = LARGEST; size >= TYPE.floor && !laid.fits; size -= 1) laid = rowsAt(size);
  const { size, rows, gap, statement, tile, tileHeight, bankRows, bankHeight } = laid;
  let y = top + Math.max(0, (room - statement - bankHeight) / 2);
  const placed: Row[] = [];
  const gaps: GapBox[] = [];
  rows.forEach((row, i) => {
    y += (i ? gap(row.first) : 0) + row.up;
    const baseline = Math.round(y * 10) / 10;
    let x = (W - row.wide) / 2;
    const cells = row.list.map((piece) => {
      const w = width(piece, size);
      const cell = { piece, x, width: w };
      if ("gap" in piece) {
        const blank = blanks[piece.gap];
        const shift = blank.script === "super" ? -SHIFT * size : blank.script === "sub" ? SHIFT * size : 0;
        gaps.push({ gap: piece.gap, kind: blankKind(blank), x, y: baseline + shift - 0.95 * size, width: w, height: 1.25 * size, size });
      }
      x += w;
      return cell;
    });
    placed.push({ pieces: cells, baseline, up: row.up, down: row.down });
    y += row.down;
  });
  const tileBoxes: TileBox[] = [];
  let rowTop = y + 1.5 * SPACE.gap;
  for (const bankRow of bankRows) {
    let left = (W - bankRow.reduce((sum, t) => sum + t.width, 0) - SPACE.gap * (bankRow.length - 1)) / 2;
    for (const t of bankRow) {
      tileBoxes.push({ text: t.text, copies: t.copies, x: left, y: rowTop, width: t.width, height: tileHeight, size: tile });
      left += t.width + SPACE.gap;
    }
    rowTop += tileHeight + SPACE.gap / 2;
  }
  return { size, rows: placed, gaps, tiles: tileBoxes };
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
  const sentence = v.lines.map((line) => line.replace(GAP, (_: string, n: string) => {
    const blank = blanks[Number(n) - 1];
    if (!blank) return `[[${n}]]`;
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
 * and each gap as an element the answer widget fills in place, empty until
 * filled, a drop-down with its choices written in, as on the drawing.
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
    gap.style.minWidth = `${Math.round(gapWidth(blank, v.tiles ?? [], 1, language) * 100) / 100}em`;
    // A gap to fill is empty: a number in it reads as its answer, and its control is named for a screen reader.
    gap.textContent = kind === "choices"
      ? `( ${(blank.choices ?? []).map((choice) => numericLabel(choice, language)).join(" / ")} )`
      : "\u2003";
    out.push(gap);
  }
  if (last < line.length) out.push(document.createTextNode(line.slice(last)));
  return out;
}

const label = (x: number, y: number, value: string, size: number, fill = INK, weight = 600) =>
  `<text x="${Math.round(x * 10) / 10}" y="${Math.round(y * 10) / 10}" font-size="${Math.round(size * 10) / 10}" font-weight="${weight}" text-anchor="middle" fill="${fill}">${escape(value)}</text>`;

export function blanks(v: Exercise, { top, language }: Frame) {
  const { size, rows, gaps, tiles } = layoutBlanks(v, top, language);
  const blanks = v.blanks ?? [];
  const counted = numbered(blanks);
  let out = "";
  for (const row of rows) {
    row.pieces.forEach(({ piece, x, width }, i) => {
      if ("gap" in piece || !piece.text.trim()) return;
      // Words are set against the gap beside them: their end before a gap, their
      // start after one, their middle between two, so no hole shows by a gap.
      const before = "gap" in (row.pieces[i - 1]?.piece ?? {});
      const after = "gap" in (row.pieces[i + 1]?.piece ?? {});
      const [at, anchor] = after && !before ? [x + width, "end" as const]
        : after && before ? [x + width / 2, "middle" as const]
        : [x, "start" as const];
      out += inlineMath(Math.round(at * 10) / 10, row.baseline, piece.text, size, { anchor });
    });
  }
  for (const box of gaps) {
    const blank = blanks[box.gap];
    const middle = box.y + box.height * 0.76;
    if (box.kind === "choices") {
      out += `<text x="${Math.round((box.x + box.width / 2) * 10) / 10}" y="${Math.round(middle * 10) / 10}" font-size="${box.size}" font-weight="600" text-anchor="middle" data-gap="${box.gap}">${escape(written(blank, language))}</text>`;
    } else {
      // A tile goes in a dashed box, as a gap on a worksheet; what is written, in a plain one.
      const dash = box.kind === "tile" ? ' stroke-dasharray="7 5"' : "";
      out += `<rect x="${Math.round((box.x + 3) * 10) / 10}" y="${Math.round(box.y * 10) / 10}" width="${Math.round((box.width - 6) * 10) / 10}" height="${Math.round(box.height * 10) / 10}" rx="6" fill="none" stroke="${INK}" stroke-width="${STROKE.thin}"${dash} data-gap="${box.gap}"/>`;
    }
    if (blank.label) out += label(box.x + box.width / 2, box.y - 0.3 * small(box.size), blank.label, small(box.size), INK, 400);
    else if (counted && box.kind !== "choices") {
      // Its number over it in a ring, as a picture's markers are (label-image.ts), never in it:
      // a number in an empty box reads as its answer («Un triángulo tiene [3] lados»).
      const digits = small(box.size), r = RING * digits;
      const cx = Math.round((box.x + box.width / 2) * 10) / 10, cy = Math.round((box.y - r - 3) * 10) / 10;
      out += `<circle cx="${cx}" cy="${cy}" r="${Math.round(r * 10) / 10}" fill="#fff" stroke="${GREY}" stroke-width="${STROKE.thin}"/>` +
        label(cx, cy + 0.35 * digits, String(box.gap + 1), digits, GREY);
    }
  }
  for (const tile of tiles) {
    const shown = numericLabel(tile.text, language);
    out += `<rect x="${Math.round(tile.x * 10) / 10}" y="${Math.round(tile.y * 10) / 10}" width="${Math.round(tile.width * 10) / 10}" height="${Math.round(tile.height * 10) / 10}" rx="10" fill="#fff" stroke="${INK}" stroke-width="${STROKE.thin}" data-tile="${escape(tile.text)}"/>`;
    const badge = tile.copies > 1 ? textWidth(`×${tile.copies}`, tile.size) + 0.3 * tile.size : 0;
    const baseline = tile.y + tile.height / 2 + 0.36 * tile.size;
    out += label(tile.x + PAD * tile.size + textWidth(shown, tile.size) / 2, baseline, shown, tile.size);
    if (badge) out += label(tile.x + tile.width - PAD * tile.size - (badge - 0.3 * tile.size) / 2, baseline, `×${tile.copies}`, tile.size, GREY);
  }
  return { body: out, description: describeBlanks(v, language) };
}
