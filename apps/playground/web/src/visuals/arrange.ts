// Cards to arrange, after Khan Academy's Perseus sorter, orderer, categorizer
// and matcher: put cards in order (sorter), build a row from a bank of cards
// (orderer), sort cards into named boxes (categorizer), or put each card of a
// bottom row under its partner in the top row (matcher).
//
// Each kind is drawn from the visual and an arrangement: the one the tutor
// wrote (what the board shows first, and all the device ever shows, since
// there the student answers by voice) or the student's, which the widget
// (widgets/arrange.ts) draws again on every move. Every card is TARGET units
// across both ways and its touch area HIT more on each side, 44 CSS pixels on
// the phone where the board is drawn smallest (PHONE_SCALE). No text is drawn
// under TYPE.min: a card's label is wrapped on two lines at most, or kept on
// one when it has a stacked fraction, and the agent refuses one that would not
// fit at that size (apps/agent/src/aule_agent/arrange.py, which mirrors `fits`,
// the design system's measure of a text and the widths below). Cards are white
// with a black outline and their text black, so the four greys of the e-ink
// panel read them as well as a screen does.
import type { Legend, Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { escape, GREY, H, INK, inlineMath, lineBox, mathWidth, numericLabel, runs, SPACE, STROKE, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

/** The smallest a card's label is drawn, and the largest. */
export const SMALLEST = TYPE.min;
const LARGEST = TYPE.body;
/** Every card is this wide and high at least; its touch area is HIT larger on every side. */
export const TARGET = 100;
export const HIT = 6;
/** Most cards in a row, as the agent allows, and most in a column (layout vertical). */
export const MOST = 6;
export const MOST_UPRIGHT = 3;
const SIDE = SPACE.edge;
const SPAN = W - 2 * SIDE;
export const GAP = SPACE.gap;
/** A card's text keeps this far from its sides, and VPAD from its top and bottom. */
export const PAD = 6;
const VPAD = 6;
const LINES = 2;
const WIDEST = 240;
const UPRIGHT = 480;
/** Every card of a categorizer, in the bank and in its boxes. */
export const BIN_CARD = 112;
// A timeline's labels sit at the ends of its line, in this much room each.
export const TIMELINE_LABEL = 160;
const REACH = 56;

/** One thing on the drawing the student can touch: a card, a place or a box, with its accessible name. */
export type Spot = { id: string; x: number; y: number; w: number; h: number; label: string };
/** A drawing of cards, what a screen reader is told of it, and what can be touched on it. */
export type Scene = { body: string; description: string; spots: Spot[] };

// --- How a label fits its card ------------------------------------------------

const stacked = (raw: string) => runs(raw).some((run) => "num" in run);

/**
 * A card's label in lines no wider than `room` at `size`: broken between words
 * into two lines at most, or on one line when it has a stacked fraction, which
 * is as tall as two lines of words; null when it does not fit so.
 */
export function cardLines(raw: string, size: number, room: number): string[] | null {
  if (stacked(raw)) return mathWidth(raw, size) <= room ? [raw] : null;
  const lines: string[] = [];
  let current = "";
  for (const word of raw.split(" ").filter(Boolean)) {
    if (mathWidth(word, size) > room) return null;
    const joined = current ? `${current} ${word}` : word;
    if (current && mathWidth(joined, size) > room) {
      lines.push(current);
      current = word;
    } else {
      current = joined;
    }
  }
  if (current) lines.push(current);
  return lines.length <= LINES ? lines : null;
}

/** Whether the agent takes a label for a card `width` wide: whether it fits at the smallest size. */
export const fits = (raw: string, width: number) => cardLines(raw, SMALLEST, width - 2 * PAD) !== null;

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
const LEADING = SPACE.leading - 1;
const blockHeight = (lines: string[], size: number) =>
  lines.reduce((sum, raw) => sum + lineBox(raw, size).up + lineBox(raw, size).down, 0) + (lines.length - 1) * LEADING * size;

type Fitted = { size: number; lines: string[][] };

/**
 * One size for every card of a drawing, the largest from TYPE.body down to
 * TYPE.min at which all their labels fit their width. One size, so that no
 * card looks bigger than another: in a sorter of numbers, a larger figure
 * would read as a larger number.
 */
export function fitCards(labels: string[], width: number): Fitted {
  const room = width - 2 * PAD;
  for (let size = LARGEST; size >= SMALLEST; size -= 1) {
    const lines = labels.map((raw) => cardLines(raw, size, room));
    if (lines.every((l): l is string[] => l !== null && blockHeight(l, size) + 2 * VPAD <= TARGET)) return { size, lines };
  }
  // Only what the agent refuses gets here; it is drawn at the smallest size all the same.
  return { size: SMALLEST, lines: labels.map((raw) => cardLines(raw, SMALLEST, room) ?? [raw]) };
}

function labelLines(cx: number, cy: number, lines: string[], size: number) {
  let y = cy - blockHeight(lines, size) / 2;
  let out = "";
  for (const raw of lines) {
    const { up, down } = lineBox(raw, size);
    const baseline = round(y + up);
    // A line with no fraction is one run, which the browser centres by its real width.
    out += stacked(raw)
      ? inlineMath(round(cx), baseline, raw, size)
      : `<text x="${round(cx)}" y="${baseline}" font-size="${size}" font-weight="600" text-anchor="middle">${escape(raw)}</text>`;
    y += up + down + LEADING * size;
  }
  return out;
}

/** A card: white, outlined in black, its label centred. A card the student has picked up has a bold outline and a grey ring. */
export function card(x: number, y: number, w: number, h: number, lines: string[], size: number, picked = false) {
  const ring = picked
    ? `<rect x="${round(x - 8)}" y="${round(y - 8)}" width="${round(w + 16)}" height="${round(h + 16)}" rx="16" fill="none" stroke="${GREY}" stroke-width="${STROKE.regular}"/>`
    : "";
  return ring +
    `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="12" fill="#fff" stroke="${INK}" stroke-width="${picked ? 2 * STROKE.regular : STROKE.regular}"/>` +
    labelLines(x + w / 2, y + h / 2, lines, size);
}

/** An empty place a card can go: a dashed grey outline. */
export function place(x: number, y: number, w: number, h: number) {
  return `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="12" fill="none" stroke="${GREY}" stroke-width="${STROKE.regular}" stroke-dasharray="10 8"/>`;
}

// A legend's label, a box's name and a row's heading: one line at TYPE.label,
// which the agent keeps short enough for its room.
const LABEL = TYPE.label;
const word = (x: number, y: number, value: string, anchor = "middle") =>
  `<text x="${round(x)}" y="${round(y)}" font-size="${LABEL}" font-weight="600" text-anchor="${anchor}">${escape(value)}</text>`;

const list = (labels: string[]) => labels.join(", ");
const shown = (cards: string[], language?: string) => cards.map((c) => numericLabel(c, language));

// --- The sorter's line -------------------------------------------------------

/** The line along a sorter's cards: from (x1, y1) to (x2, y2), with its caps. An arrow is the board's own marker. */
function legendLine(x1: number, y1: number, x2: number, y2: number, legend: Legend | undefined) {
  const start = legend?.startCap ?? "none";
  const end = legend?.endCap ?? "arrow";
  const markers = (start === "arrow" ? ' marker-start="url(#arrow)"' : "") + (end === "arrow" ? ' marker-end="url(#arrow)"' : "");
  let out = `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" stroke="${INK}" stroke-width="${STROKE.regular}"${markers}/>`;
  // A bar is a short stroke across the line's end.
  const across = (x: number, y: number) => (y1 === y2
    ? `<line x1="${round(x)}" y1="${round(y - 12)}" x2="${round(x)}" y2="${round(y + 12)}" stroke="${INK}" stroke-width="${STROKE.regular}"/>`
    : `<line x1="${round(x - 12)}" y1="${round(y)}" x2="${round(x + 12)}" y2="${round(y)}" stroke="${INK}" stroke-width="${STROKE.regular}"/>`);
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
  const ls = LABEL;
  const legendHeight = legend ? 24 + (labelled ? 14 + 0.92 * ls : 12) : 0;
  const above = legend?.position === "above";
  const blockTop = top + (H - 10 - top - TARGET - legendHeight) / 2;
  const y = above ? blockTop + legendHeight : blockTop;
  let body = "";
  const spots: Spot[] = [];
  for (let p = 0; p < n; p++) {
    const x = x0 + p * (w + GAP);
    body += card(x, y, w, TARGET, fit.lines[p], fit.size, picked === `p${p}`);
    spots.push({ id: `p${p}`, x, y, w, h: TARGET, label: name(p) });
  }
  if (legend) {
    const bar = above ? blockTop + (labelled ? 0.92 * ls + 14 : 12) : y + TARGET + 24;
    body += legendLine(x0, bar, x0 + span, bar, legend);
    const baseline = above ? bar - 14 - 0.2 * ls : bar + 14 + 0.72 * ls;
    if (legend.startLabel) body += word(x0, baseline, legend.startLabel, "start");
    if (legend.endLabel) body += word(x0 + span, baseline, legend.endLabel, "end");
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
  const total = n * TARGET + (n - 1) * GAP;
  const y0 = top + (H - 10 - top - total) / 2;
  let body = "";
  const spots: Spot[] = [];
  for (let p = 0; p < n; p++) {
    const y = y0 + p * (TARGET + GAP);
    body += card(x, y, w, TARGET, fit.lines[p], fit.size, picked === `p${p}`);
    spots.push({ id: `p${p}`, x, y, w, h: TARGET, label: name(p) });
  }
  if (legend) {
    const bar = x - 30;
    body += legendLine(bar, y0, bar, y0 + total, legend);
    for (const [text, y] of [[legend.startLabel, y0 + TARGET / 2], [legend.endLabel, y0 + total - TARGET / 2]] as const) {
      if (!text) continue;
      body += word(bar - 18, y + 0.26 * LABEL, text, "end");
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
  const block = 2 * TARGET + 2 * REACH;
  const line = top + (H - 10 - top - block) / 2 + TARGET + REACH;
  let body = legendLine(a, line, b, line, legend);
  const spots: Spot[] = [];
  for (let p = 0; p < n; p++) {
    const c = centre(p);
    const y = p % 2 === 0 ? line - REACH - TARGET : line + REACH;
    const edge = p % 2 === 0 ? y + TARGET : y;
    body += `<line x1="${round(c)}" y1="${round(edge)}" x2="${round(c)}" y2="${round(line)}" stroke="${INK}" stroke-width="${STROKE.thin}"/>` +
      `<circle cx="${round(c)}" cy="${round(line)}" r="7" fill="${INK}"/>`;
    body += card(c - w / 2, y, w, TARGET, fit.lines[p], fit.size, picked === `p${p}`);
    spots.push({ id: `p${p}`, x: c - w / 2, y, w, h: TARGET, label: name(p) });
  }
  if (legend?.startLabel) {
    body += word(a - 10, line + 0.26 * LABEL, legend.startLabel, "end");
  }
  if (legend?.endLabel) {
    body += word(b + 10, line + 0.26 * LABEL, legend.endLabel, "start");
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
  const h = TARGET;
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
  body += `<rect x="${round(tray.x)}" y="${round(tray.y)}" width="${round(tray.w)}" height="${round(tray.h)}" rx="16" fill="none" stroke="${INK}" stroke-width="${STROKE.thin}"/>`;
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
  const h = TARGET;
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
    body += `<rect x="${round(x)}" y="${round(boxTop)}" width="${round(bw)}" height="${round(boxH)}" rx="14" fill="none" stroke="${INK}" stroke-width="${STROKE.regular}"/>`;
    body += word(x + bw / 2, boxTop + 8 + 0.72 * LABEL, title);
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
  const h = TARGET;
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
    body += word(x0, y0 + 0.72 * LABEL, over, "start");
    body += word(x0, yBottom + h + 12 + 0.72 * LABEL, under, "start");
  }
  for (let p = 0; p < n; p++) {
    const x = x0 + p * (w + GAP);
    body += `<line x1="${round(x + w / 2)}" y1="${round(yTop + h)}" x2="${round(x + w / 2)}" y2="${round(yBottom)}" stroke="${GREY}" stroke-width="${STROKE.regular}"/>`;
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
