// Cards to arrange, after Khan Academy's Perseus sorter, orderer, categorizer
// and matcher: put cards in order (sorter), build a row from a bank of cards
// (orderer), sort cards into named boxes (categorizer), or put each card of a
// bottom row under its partner in the top row (matcher).
//
// Each kind is drawn from the visual and an arrangement: the one the tutor
// wrote (what the board shows first, and all the device ever shows, since
// there the student answers by voice) or the student's, which the widget
// (widgets/arrange.ts) draws again on every move. Every card, place and box
// the student can touch is at least TARGET units across both ways, 44 CSS
// pixels when the board is 360 pixels wide, so no text is shrunk to fit:
// a card's label is wrapped on two lines at most, and the agent refuses one
// that would not fit at SMALLEST (apps/agent/src/aule_agent/arrange.py, which
// mirrors `fits` and the widths below). Cards are white with a black outline
// and their text black, so the four greys of the e-ink panel read them as
// well as a screen does.
import type { Legend, Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, GLYPH, GREY, H, INK, inlineMath, numericLabel, runs, runWidth, W } from "./design.ts";
import type { Frame } from "./types.ts";

/** The smallest text drawn, in drawing units: 13 CSS pixels on a 360-pixel phone. */
export const SMALLEST = 30;
const LARGEST = 44;
/** A card or box the student touches is at least this wide and high: 44 CSS pixels on a 360-pixel phone. */
export const TARGET = 100;
/** Most cards in a row, as the agent allows, and most in a column (layout vertical). */
export const MOST = 6;
export const MOST_UPRIGHT = 3;
const SIDE = 20;
const SPAN = W - 2 * SIDE;
export const GAP = 10;
/** A card's text keeps this far from its sides, and VPAD from its top and bottom. */
export const PAD = 10;
const VPAD = 6;
const LINES = 2;
// Two lines of stacked fractions at SMALLEST and their padding: the tallest card.
const TALLEST = 116;
const WIDEST = 240;
const UPRIGHT = 480;
/** Every card of a categorizer, in the bank and in its boxes. */
export const BIN_CARD = 112;
const LEGEND_SIZE = 34;
// A timeline's labels sit at the ends of its line, in this much room each.
export const TIMELINE_LABEL = 140;
const REACH = 56;

/** One thing on the drawing the student can touch: a card, a place or a box, with its accessible name. */
export type Spot = { id: string; x: number; y: number; w: number; h: number; label: string };
/** A drawing of cards, what a screen reader is told of it, and what can be touched on it. */
export type Scene = { body: string; description: string; spots: Spot[] };

// --- How a label fits its card ------------------------------------------------

const widthAt = (raw: string, size: number) => runs(raw).reduce((sum, run) => sum + runWidth(run, size), 0);

/** A card's label in lines no wider than `room` at `size`, broken between words; null when it takes more than two. */
export function wrap(raw: string, size: number, room: number, measure = widthAt): string[] | null {
  const lines: string[] = [];
  let current = "";
  for (const word of raw.split(" ").filter(Boolean)) {
    if (measure(word, size) > room) return null;
    const joined = current ? `${current} ${word}` : word;
    if (current && measure(joined, size) > room) {
      lines.push(current);
      current = word;
    } else {
      current = joined;
    }
  }
  if (current) lines.push(current);
  return lines.length <= LINES ? lines : null;
}

// The agent's estimate: every character as wide as a plain one, so a stacked
// fraction (narrower) never makes a label it accepted take more room here.
const plainWidth = (raw: string, size: number) => raw.length * size * GLYPH;

/** Whether the agent takes a label for a card `width` wide: two lines at most at SMALLEST, by the plain estimate. */
export const fits = (raw: string, width: number) => wrap(raw, SMALLEST, width - 2 * PAD, plainWidth) !== null;

/** How wide each card of a row of `count` is. */
export const rowWidth = (count: number) => Math.min(WIDEST, (SPAN - (count - 1) * GAP) / count);
/** Where a timeline's line runs, from a to b: its labels sit beyond its ends. */
export function timelineEnds(legend?: Legend) {
  return { a: SIDE + (legend?.startLabel ? TIMELINE_LABEL : 0), b: W - SIDE - (legend?.endLabel ? TIMELINE_LABEL : 0) };
}
// The first and last cards' centres: on the line clear of its caps (an arrow
// is 24 long), and the cards on the board.
const CAPS = 30;
function timelineSpread(w: number, legend?: Legend) {
  const { a, b } = timelineEnds(legend);
  return { first: Math.max(a + CAPS, SIDE + w / 2), last: Math.min(b - CAPS, W - SIDE - w / 2) };
}
/**
 * How wide each card of a sorter's timeline is, in whole units: the widest at
 * which two cards on the same side of the line, two places apart, keep GAP
 * between them.
 */
export function timelineWidth(count: number, legend?: Legend) {
  if (count < 3) return WIDEST;
  for (let w = WIDEST; w > TARGET; w--) {
    const { first, last } = timelineSpread(w, legend);
    if ((2 * (last - first)) / (count - 1) >= w + GAP) return w;
  }
  return TARGET;
}
/** How wide each card of a sorter is with layout vertical. */
export const UPRIGHT_WIDTH = UPRIGHT;
const TRAY_PAD = 10;
/** How wide each card of an orderer is, in its bank and in the row it builds: six in a row, or three in a column. */
export const ordererWidth = (layout?: "horizontal" | "vertical") =>
  layout === "vertical" ? (SPAN - GAP - 2 * TRAY_PAD) / 2 : (SPAN - 2 * TRAY_PAD - (MOST - 1) * GAP) / MOST;
/** How wide a categorizer's box is, and how many cards it holds a row: three in one of two, two in one of three. */
export const binWidth = (bins: number) => (SPAN - (bins - 1) * GAP) / bins;
const BIN_PAD = 4;
export const binColumns = (bins: number) => Math.floor((binWidth(bins) - 2 * BIN_PAD + BIN_PAD) / (BIN_CARD + BIN_PAD));
/** How many cards a categorizer's box holds: two rows. */
export const binHolds = (bins: number) => 2 * binColumns(bins);
/** The room for a label beside the line of a vertical sorter, and for one at an end of a timeline. */
export const UPRIGHT_LABEL = W - SIDE - UPRIGHT - 30 - 18 - SIDE;
export const TIMELINE_LABEL_ROOM = TIMELINE_LABEL - 12;

// --- Drawing a card ---------------------------------------------------------

const round = (n: number) => Math.round(n * 100) / 100;

// Where a line of text reaches above and below its baseline: stacked fractions
// reach further both ways (inlineMath).
function reach(raw: string, size: number) {
  return runs(raw).some((run) => "num" in run) ? { above: 0.98 * size, below: 0.6 * size } : { above: 0.72 * size, below: 0.2 * size };
}
const LEADING = 0.25;
function blockHeight(lines: string[], size: number) {
  return lines.reduce((sum, raw) => sum + reach(raw, size).above + reach(raw, size).below, 0) + (lines.length - 1) * LEADING * size;
}

type Fitted = { size: number; lines: string[][]; h: number };

/** One size for every card of a drawing, the largest at which all their labels fit their width. */
export function fitCards(labels: string[], width: number): Fitted {
  const room = width - 2 * PAD;
  for (let size = LARGEST; size >= SMALLEST; size -= 1) {
    const lines = labels.map((raw) => wrap(raw, size, room));
    if (lines.every((l): l is string[] => l !== null && blockHeight(l, size) + 2 * VPAD <= TALLEST)) {
      return { size, lines, h: Math.max(TARGET, ...lines.map((l) => round(blockHeight(l, size) + 2 * VPAD))) };
    }
  }
  // Only what the agent refuses gets here; it is drawn at the smallest size all the same.
  const lines = labels.map((raw) => wrap(raw, SMALLEST, room) ?? [raw]);
  return { size: SMALLEST, lines, h: TALLEST };
}

function labelLines(cx: number, cy: number, lines: string[], size: number) {
  let y = cy - blockHeight(lines, size) / 2;
  let out = "";
  for (const raw of lines) {
    const { above, below } = reach(raw, size);
    const baseline = round(y + above);
    // inlineMath places each run from an estimate of its width; a line with no
    // fraction is one run, which the browser centres by its real width.
    out += runs(raw).some((run) => "num" in run)
      ? inlineMath(round(cx), baseline, raw, size)
      : `<text x="${round(cx)}" y="${baseline}" font-size="${size}" font-weight="600" text-anchor="middle">${escape(raw)}</text>`;
    y += above + below + LEADING * size;
  }
  return out;
}

/** A card: white, outlined in black, its label centred. A card the student has picked up has a thicker outline and a grey ring. */
export function card(x: number, y: number, w: number, h: number, lines: string[], size: number, picked = false) {
  const ring = picked
    ? `<rect x="${round(x - 8)}" y="${round(y - 8)}" width="${round(w + 16)}" height="${round(h + 16)}" rx="16" fill="none" stroke="${GREY}" stroke-width="3"/>`
    : "";
  return ring +
    `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="12" fill="#fff" stroke="${INK}" stroke-width="${picked ? 6 : 3}"/>` +
    labelLines(x + w / 2, y + h / 2, lines, size);
}

/** An empty place a card can go: a dashed grey outline. */
export function place(x: number, y: number, w: number, h: number) {
  return `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="12" fill="none" stroke="${GREY}" stroke-width="3" stroke-dasharray="10 8"/>`;
}

// The largest size up to `size` at which a line of text fits `room`, never under SMALLEST.
const wordSize = (value: string, room: number, size = LEGEND_SIZE) =>
  Math.max(SMALLEST, Math.min(size, Math.floor(room / Math.max(1, value.length * GLYPH))));
const word = (x: number, y: number, value: string, size: number, anchor = "middle") =>
  `<text x="${round(x)}" y="${round(y)}" font-size="${size}" font-weight="600" text-anchor="${anchor}">${escape(value)}</text>`;

const list = (labels: string[]) => labels.join(", ");
const shown = (cards: string[], language?: string) => cards.map((c) => numericLabel(c, language));

// --- The sorter's line -------------------------------------------------------

/** The line along a sorter's cards: from (x1, y1) to (x2, y2), with its caps. An arrow is the board's own marker. */
function legendLine(x1: number, y1: number, x2: number, y2: number, legend: Legend | undefined) {
  const start = legend?.startCap ?? "none";
  const end = legend?.endCap ?? "arrow";
  const markers = (start === "arrow" ? ' marker-start="url(#arrow)"' : "") + (end === "arrow" ? ' marker-end="url(#arrow)"' : "");
  let out = `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" stroke="${INK}" stroke-width="3"${markers}/>`;
  // A bar is a short stroke across the line's end.
  const across = (x: number, y: number) => (y1 === y2
    ? `<line x1="${round(x)}" y1="${round(y - 12)}" x2="${round(x)}" y2="${round(y + 12)}" stroke="${INK}" stroke-width="3"/>`
    : `<line x1="${round(x - 12)}" y1="${round(y)}" x2="${round(x + 12)}" y2="${round(y)}" stroke="${INK}" stroke-width="3"/>`);
  if (start === "bar") out += across(x1, y1);
  if (end === "bar") out += across(x2, y2);
  return out;
}

function orderDescription(v: Visual<"sorter">, labels: string[], language?: string) {
  const cards = wordsIn(language, "session.board_cards", { cards: list(labels) });
  const ends = v.legend?.startLabel && v.legend.endLabel
    ? wordsIn(language, "session.board_order_ends", { start: v.legend.startLabel, end: v.legend.endLabel })
    : wordsIn(language, "session.board_order");
  return `${cards}. ${ends}`;
}

// What a kind's renderer gives the board: the cards as first arranged, in a
// group of their own that the widget hides while it draws the student's.
export const ARRANGED = "board-arrange";
const drawn = ({ body, description }: Scene) => ({ body: `<g class="${ARRANGED}">${body}</g>`, description });

// --- sorter --------------------------------------------------------------------

/** The cards in the order shown, as positions of `v.cards`: the tutor's, or the student's. */
export const firstOrder = (count: number) => Array.from({ length: count }, (_, i) => i);

/**
 * A sorter: the cards at their places in `order` (order[p] is the card at
 * place p), and the line that says which way the order goes. The spots are
 * the places, "p0" first, named by the card on each.
 */
export function sorterScene(v: Visual<"sorter">, { top, language }: Frame, order = firstOrder(v.cards.length), picked: string | null = null): Scene {
  const labels = shown(v.cards, language);
  const at = order.map((i) => labels[i]);
  const name = (p: number) => wordsIn(language, "session.board_place", { place: p + 1, total: order.length, card: at[p] });
  const description = orderDescription(v, labels, language);
  if (v.variant === "timeline") return timeline(v, top, at, picked, name, description);
  if (v.layout === "vertical") return upright(v, top, at, picked, name, description);
  const n = at.length;
  const w = rowWidth(n);
  const fit = fitCards(at, w);
  const span = n * w + (n - 1) * GAP;
  const x0 = (W - span) / 2;
  const legend = v.legend;
  const labelled = Boolean(legend?.startLabel || legend?.endLabel);
  const half = span / 2 - 8;
  const ls = Math.min(wordSize(legend?.startLabel ?? "", half), wordSize(legend?.endLabel ?? "", half));
  const legendHeight = legend ? 24 + (labelled ? 14 + 0.92 * ls : 12) : 0;
  const above = legend?.position === "above";
  const blockTop = top + (H - 10 - top - fit.h - legendHeight) / 2;
  const y = above ? blockTop + legendHeight : blockTop;
  let body = "";
  const spots: Spot[] = [];
  for (let p = 0; p < n; p++) {
    const x = x0 + p * (w + GAP);
    body += card(x, y, w, fit.h, fit.lines[p], fit.size, picked === `p${p}`);
    spots.push({ id: `p${p}`, x, y, w, h: fit.h, label: name(p) });
  }
  if (legend) {
    const bar = above ? blockTop + (labelled ? 0.92 * ls + 14 : 12) : y + fit.h + 24;
    body += legendLine(x0, bar, x0 + span, bar, legend);
    const baseline = above ? bar - 14 - 0.2 * ls : bar + 14 + 0.72 * ls;
    if (legend.startLabel) body += word(x0, baseline, legend.startLabel, ls, "start");
    if (legend.endLabel) body += word(x0 + span, baseline, legend.endLabel, ls, "end");
  }
  return { body, description, spots };
}

// One card under another, for longer labels; the line runs down their left.
function upright(v: Visual<"sorter">, top: number, at: string[], picked: string | null, name: (p: number) => string, description: string): Scene {
  const n = at.length;
  const w = UPRIGHT;
  const fit = fitCards(at, w);
  const legend = v.legend;
  const x = legend ? W - SIDE - w : (W - w) / 2;
  const total = n * fit.h + (n - 1) * GAP;
  const y0 = top + (H - 10 - top - total) / 2;
  let body = "";
  const spots: Spot[] = [];
  for (let p = 0; p < n; p++) {
    const y = y0 + p * (fit.h + GAP);
    body += card(x, y, w, fit.h, fit.lines[p], fit.size, picked === `p${p}`);
    spots.push({ id: `p${p}`, x, y, w, h: fit.h, label: name(p) });
  }
  if (legend) {
    const bar = x - 30;
    body += legendLine(bar, y0, bar, y0 + total, legend);
    for (const [text, y] of [[legend.startLabel, y0 + fit.h / 2], [legend.endLabel, y0 + total - fit.h / 2]] as const) {
      if (!text) continue;
      const size = wordSize(text, UPRIGHT_LABEL);
      body += word(bar - 18, y + 0.26 * size, text, size, "end");
    }
  }
  return { body, description, spots };
}

// Cards above and below a line, by turns, each joined to its place on it; the
// labels sit at the line's ends, and the first card is above.
function timeline(v: Visual<"sorter">, top: number, at: string[], picked: string | null, name: (p: number) => string, description: string): Scene {
  const n = at.length;
  const legend = v.legend;
  const w = timelineWidth(n, legend);
  const fit = fitCards(at, w);
  const { a, b } = timelineEnds(legend);
  const { first, last } = timelineSpread(w, legend);
  const centre = (p: number) => first + (p * (last - first)) / (n - 1);
  const block = 2 * fit.h + 2 * REACH;
  const line = top + (H - 10 - top - block) / 2 + fit.h + REACH;
  let body = legendLine(a, line, b, line, legend);
  const spots: Spot[] = [];
  for (let p = 0; p < n; p++) {
    const c = centre(p);
    const y = p % 2 === 0 ? line - REACH - fit.h : line + REACH;
    const edge = p % 2 === 0 ? y + fit.h : y;
    body += `<line x1="${round(c)}" y1="${round(edge)}" x2="${round(c)}" y2="${round(line)}" stroke="${INK}" stroke-width="2"/>` +
      `<circle cx="${round(c)}" cy="${round(line)}" r="7" fill="${INK}"/>`;
    body += card(c - w / 2, y, w, fit.h, fit.lines[p], fit.size, picked === `p${p}`);
    spots.push({ id: `p${p}`, x: c - w / 2, y, w, h: fit.h, label: name(p) });
  }
  if (legend?.startLabel) {
    const size = wordSize(legend.startLabel, TIMELINE_LABEL_ROOM);
    body += word(a - 10, line + 0.26 * size, legend.startLabel, size, "end");
  }
  if (legend?.endLabel) {
    const size = wordSize(legend.endLabel, TIMELINE_LABEL_ROOM);
    body += word(b + 10, line + 0.26 * size, legend.endLabel, size, "start");
  }
  return { body, description, spots };
}

export const sorter = (v: Visual<"sorter">, frame: Frame) => drawn(sorterScene(v, frame));

// --- orderer -------------------------------------------------------------------

/**
 * An orderer: the bank of cards, each once, and under it (or beside it, when
 * vertical) the row the student builds from them, `row` holding bank indexes,
 * a card as often as it is used. Spots: "b0"… for the bank, "r0"… for the
 * row's cards and, while it has room, the empty place after them.
 */
export function ordererScene(v: Visual<"orderer">, { top, language }: Frame, row: number[] = [], picked: string | null = null): Scene {
  const labels = shown(v.cards, language);
  const upright = v.layout === "vertical";
  const most = upright ? MOST_UPRIGHT : MOST;
  const w = ordererWidth(v.layout);
  const fit = fitCards(labels, w);
  const h = fit.h;
  const spots: Spot[] = [];
  let body = "";
  // Bank and row: two rows across, or two columns side by side.
  const column = most * h + (most - 1) * GAP;
  const bankSpan = labels.length * w + (labels.length - 1) * GAP;
  const height = upright ? column + 2 * TRAY_PAD : 2 * h + 2 * TRAY_PAD + 36;
  const y0 = top + (H - 10 - top - height) / 2;
  const bankAt = (i: number) => (upright
    ? { x: SIDE, y: y0 + TRAY_PAD + i * (h + GAP) }
    : { x: (W - bankSpan) / 2 + i * (w + GAP), y: y0 });
  labels.forEach((_, i) => {
    const { x, y } = bankAt(i);
    body += card(x, y, w, h, fit.lines[i], fit.size, picked === `b${i}`);
    spots.push({ id: `b${i}`, x, y, w, h, label: wordsIn(language, "session.board_bank_card", { card: labels[i] }) });
  });
  // The tray the row is built in: as long as the longest row, so its length says nothing of the answer's.
  const tray = upright
    ? { x: W - SIDE - w - 2 * TRAY_PAD, y: y0, w: w + 2 * TRAY_PAD, h: column + 2 * TRAY_PAD }
    : { x: SIDE, y: y0 + h + 36, w: SPAN, h: h + 2 * TRAY_PAD };
  body += `<rect x="${round(tray.x)}" y="${round(tray.y)}" width="${round(tray.w)}" height="${round(tray.h)}" rx="16" fill="none" stroke="${INK}" stroke-width="2"/>`;
  const rowAt = (p: number) => (upright
    ? { x: tray.x + TRAY_PAD, y: tray.y + TRAY_PAD + p * (h + GAP) }
    : { x: tray.x + TRAY_PAD + p * (w + GAP), y: tray.y + TRAY_PAD });
  const used = row.slice(0, most);
  used.forEach((i, p) => {
    const { x, y } = rowAt(p);
    body += card(x, y, w, h, fit.lines[i], fit.size, picked === `r${p}`);
    spots.push({ id: `r${p}`, x, y, w, h, label: wordsIn(language, "session.board_place", { place: p + 1, total: used.length, card: labels[i] }) });
  });
  if (used.length < most) {
    const { x, y } = rowAt(used.length);
    body += place(x, y, w, h);
    spots.push({ id: `r${used.length}`, x, y, w, h, label: wordsIn(language, "session.board_row_next", { place: used.length + 1 }) });
  }
  const bank = wordsIn(language, "session.board_bank", { cards: list(labels) });
  const built = used.length
    ? wordsIn(language, "session.board_row", { cards: list(used.map((i) => labels[i])) })
    : wordsIn(language, "session.board_row_empty");
  return { body, description: `${bank}. ${built}`, spots };
}

export const orderer = (v: Visual<"orderer">, frame: Frame) => drawn(ordererScene(v, frame));

// --- categorizer -----------------------------------------------------------------

// Robert Jenkins' 32-bit integer hash as a generator of numbers in [0, 1), as
// Khan Academy's Perseus seeds its shuffles (seededRNG in perseus-core).
function seeded(seed: number) {
  let state = seed;
  return () => {
    let s = state;
    s = (s + 0x7ed55d16 + (s << 12)) & 0xffffffff;
    s = (s ^ 0xc761c23c ^ (s >>> 19)) & 0xffffffff;
    s = (s + 0x165667b1 + (s << 5)) & 0xffffffff;
    s = ((s + 0xd3a2646c) ^ (s << 9)) & 0xffffffff;
    s = (s + 0xfd7046c5 + (s << 3)) & 0xffffffff;
    s = (s ^ 0xb55a4f09 ^ (s >>> 16)) & 0xffffffff;
    return (state = s & 0xfffffff) / 0x10000000;
  };
}

/**
 * The order a categorizer's bank shows its cards in: as written, or with
 * `shuffle` mixed as Perseus's randomizeItems mixes them (a Fisher–Yates
 * shuffle), seeded by the cards themselves so every screen and every redraw
 * shows the same order.
 */
export function bankOrder(v: Pick<Visual<"categorizer">, "cards" | "shuffle">) {
  const order = firstOrder(v.cards.length);
  if (!v.shuffle) return order;
  let seed = 0;
  for (const c of v.cards.join("\u0000")) seed = (Math.imul(seed, 31) + c.codePointAt(0)!) | 0;
  const random = seeded(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [order[i], order[k]] = [order[k], order[i]];
  }
  return order;
}

/**
 * A categorizer: the bank on top, each card at its own place there until it
 * goes into a box, and the boxes side by side under it. `bin[i]` is the box of
 * card i (of `v.cards`), or null while it is in the bank. Spots: "c0"… for the
 * cards, wherever they are, and "x0"… for the boxes.
 */
export function categorizerScene(v: Visual<"categorizer">, { top, language }: Frame, bin: (number | null)[] = v.cards.map(() => null), picked: string | null = null): Scene {
  const labels = shown(v.cards, language);
  const k = v.bins.length;
  const w = BIN_CARD;
  const fit = fitCards(labels, w);
  const h = fit.h;
  const order = bankOrder(v);
  const bankSpan = order.length * w + (order.length - 1) * GAP;
  const heading = 40;
  const pad = BIN_PAD;
  const columns = binColumns(k);
  const boxH = heading + pad + 2 * h + pad + pad;
  const height = h + 10 + boxH;
  const y0 = top + (H - 10 - top - height) / 2;
  const bw = binWidth(k);
  let body = "";
  const spots: Spot[] = [];
  const name = (i: number) => {
    const where = bin[i];
    return where === null || where === undefined
      ? wordsIn(language, "session.board_loose_card", { card: labels[i] })
      : wordsIn(language, "session.board_card_in", { card: labels[i], bin: v.bins[where] });
  };
  order.forEach((i, slot) => {
    const x = (W - bankSpan) / 2 + slot * (w + GAP);
    if (bin[i] === null || bin[i] === undefined) {
      body += card(x, y0, w, h, fit.lines[i], fit.size, picked === `c${i}`);
      spots.push({ id: `c${i}`, x, y: y0, w, h, label: name(i) });
    }
  });
  const boxTop = y0 + h + 10;
  // The bank's row, where a card taken out of a box goes back.
  spots.push({ id: "bank", x: (W - bankSpan) / 2, y: y0, w: bankSpan, h, label: wordsIn(language, "session.board_bank_area") });
  v.bins.forEach((title, b) => {
    const x = SIDE + b * (bw + GAP);
    body += `<rect x="${round(x)}" y="${round(boxTop)}" width="${round(bw)}" height="${round(boxH)}" rx="14" fill="none" stroke="${INK}" stroke-width="3"/>`;
    const size = wordSize(title, bw - 2 * PAD, 32);
    body += word(x + bw / 2, boxTop + 8 + 0.72 * size, title, size);
    const inside = order.filter((i) => bin[i] === b);
    const gridW = columns * w + (columns - 1) * pad;
    inside.forEach((i, n) => {
      const cx = x + (bw - gridW) / 2 + (n % columns) * (w + pad);
      const cy = boxTop + heading + pad + Math.floor(n / columns) * (h + pad);
      body += card(cx, cy, w, h, fit.lines[i], fit.size, picked === `c${i}`);
      spots.push({ id: `c${i}`, x: cx, y: cy, w, h, label: name(i) });
    });
    const held = inside.length
      ? wordsIn(language, "session.board_bin", { bin: title, cards: list(inside.map((i) => labels[i])) })
      : wordsIn(language, "session.board_bin_empty", { bin: title });
    spots.push({ id: `x${b}`, x, y: boxTop, w: bw, h: boxH, label: held });
  });
  const unsorted = order.filter((i) => bin[i] === null || bin[i] === undefined).map((i) => labels[i]);
  const parts = [
    unsorted.length ? wordsIn(language, "session.board_cards", { cards: list(unsorted) }) : "",
    wordsIn(language, "session.board_bins", { bins: list(v.bins) }),
    ...v.bins.map((title, b) => {
      const inside = order.filter((i) => bin[i] === b).map((i) => labels[i]);
      return inside.length ? wordsIn(language, "session.board_bin", { bin: title, cards: list(inside) }) : "";
    }),
  ];
  return { body, description: parts.filter(Boolean).join(". "), spots };
}

export const categorizer = (v: Visual<"categorizer">, frame: Frame) => drawn(categorizerScene(v, frame));

// --- matcher ---------------------------------------------------------------------

/**
 * A matcher: the pairs stand as columns, `left` in the top row and `right`
 * under it, so six fit across a phone (Perseus draws two columns side by
 * side, which hold three there). `top[p]` and `bottom[p]` are the cards at
 * place p of each row. A thin grey line joins each pair's places. Spots:
 * "t0"… for the top row (only when orderMatters, which lets it move) and
 * "u0"… for the bottom row.
 */
export function matcherScene(v: Visual<"matcher">, { top, language }: Frame, upper = firstOrder(v.left.length), lower = firstOrder(v.right.length), picked: string | null = null): Scene {
  const left = shown(v.left, language);
  const right = shown(v.right, language);
  const n = Math.min(left.length, right.length);
  const w = rowWidth(n);
  const fit = fitCards([...left, ...right], w);
  const h = fit.h;
  const between = 34;
  const headings = v.headings;
  const caption = headings ? 44 : 0;
  const height = caption + h + between + h + caption;
  const y0 = top + (H - 10 - top - height) / 2;
  const span = n * w + (n - 1) * GAP;
  const x0 = (W - span) / 2;
  const yTop = y0 + caption;
  const yBottom = yTop + h + between;
  let body = "";
  const spots: Spot[] = [];
  const [over, under] = headings ?? [wordsIn(language, "session.board_top_row"), wordsIn(language, "session.board_bottom_row")];
  if (headings) {
    const size = Math.min(wordSize(over, span), wordSize(under, span));
    body += word(x0, y0 + 0.72 * size, over, size, "start");
    body += word(x0, yBottom + h + 12 + 0.72 * size, under, size, "start");
  }
  for (let p = 0; p < n; p++) {
    const x = x0 + p * (w + GAP);
    body += `<line x1="${round(x + w / 2)}" y1="${round(yTop + h)}" x2="${round(x + w / 2)}" y2="${round(yBottom)}" stroke="${GREY}" stroke-width="3"/>`;
    const a = upper[p], b = lower[p];
    body += card(x, yTop, w, h, fit.lines[a], fit.size, picked === `t${p}`);
    body += card(x, yBottom, w, h, fit.lines[left.length + b], fit.size, picked === `u${p}`);
    if (v.orderMatters) spots.push({ id: `t${p}`, x, y: yTop, w, h, label: wordsIn(language, "session.board_pair_top", { place: p + 1, card: left[a], row: over }) });
    spots.push({ id: `u${p}`, x, y: yBottom, w, h, label: wordsIn(language, "session.board_pair_bottom", { place: p + 1, card: right[b], partner: left[a], row: under }) });
  }
  const description = [
    wordsIn(language, "session.board_row_of", { row: over, cards: list(upper.slice(0, n).map((i) => left[i])) }),
    wordsIn(language, "session.board_row_of", { row: under, cards: list(lower.slice(0, n).map((i) => right[i])) }),
  ].join(". ");
  return { body, description, spots };
}

export const matcher = (v: Visual<"matcher">, frame: Frame) => drawn(matcherScene(v, frame));
