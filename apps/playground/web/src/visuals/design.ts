// The board's design system: what every kind of drawing is built from, so that
// every kind looks the same, reads on a phone, and a change of look is made
// once. Sizes are units of the 800 × 480 viewBox, which is the device's e-ink
// panel pixel for pixel; the page scales it to the room it has.
import type { RenderOptions } from "../board-types.ts";
import { NAMED, PAGE, type BarColour } from "./bar-colours.ts";

// The device's e-ink panel is 800x480 (Good Display GDEY075T7); drawing at
// that aspect so a layout here translates one-to-one to the device. W and H are
// the single source: fitted(), positions and the viewBox all follow them.
export const W = 800;
export const H = 480;
export const INK = "#111";
// The 7.5" panel shows four greys, so a second group of things can be a real
// grey — clearer than an outline, and it still tells apart from the black ones.
export const GREY = "#8a8a8a";
export const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";

// --- Sizes ---------------------------------------------------------------------

/**
 * How large the board is drawn on the smallest phone the page supports, as a
 * share of its 800 × 480: measured with evals/board/session-layout.ts in
 * Chromium, a 360 × 740 phone gives the drawing the screen's width less its
 * margins at the board's shape (326 × 196 CSS px, height-bound at 0.396), and
 * a 390 × 844 one 0.394. Every minimum below follows from it.
 */
export const PHONE_SCALE = 0.396;

/**
 * A finger's band, in drawing units: 44 CSS px on that phone (112 units). What
 * a finger taps or drags on a drawing is at least this across, wherever its
 * ink is smaller.
 */
export const FINGER = Math.ceil(44 / PHONE_SCALE);

/** The smallest text a child should have to read on a phone, in CSS px. */
const READABLE_PX = 13;

/**
 * The type scale. `min` is the smallest any text is drawn at when the drawing
 * has the room (13 px on the phone above); a kind first wraps, thins its labels
 * or lays itself out another way before it goes smaller. Only when the contract
 * allows more text than fits at `min` (six lines of sixty characters, a table of
 * thirty cells) does a text shrink, and never under `floor`.
 */
export const TYPE = {
  min: Math.ceil(READABLE_PX / PHONE_SCALE),
  label: Math.ceil(READABLE_PX / PHONE_SCALE),
  body: 40,
  title: 40,
  display: 64,
  floor: 20,
} as const;

/** Stroke widths, from a grid's hairline to a clock's hand. */
export const STROKE = { hair: 1.5, thin: 2, regular: 3, bold: 4 } as const;

/** Room kept clear at the board's edges, and between one block and the next. */
export const SPACE = { edge: 16, gap: 16, leading: 1.25 } as const;
/** A protractor's radius, Perseus's own (measurer.ts): a polygon that has one on a corner leaves it room (polygon.ts). */
export const PROTRACTOR_RADIUS = 200;

// --- Text ------------------------------------------------------------------------

export const escape = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

// The width of each character of Source Serif 4, the font the page sets the board in, as
// a share of the font size: measured in Chromium, the widest of weights 400,
// 600 and 700. A character not listed (an emoji, another script) counts as one
// em, wider than any listed.
const ADVANCES: [string, number][] = [
  ["\u202f", 0.12], ["\u2009", 0.13], [" '", 0.24], [".,:·;", 0.31], ["j", 0.33], ["ií!¡°", 0.34], ["l-", 0.35],
  ["t[]f", 0.38], ["/", 0.39], ["IÍ²³", 0.4], ["()J", 0.41], ["?¿", 0.45], ['"', 0.47], ["s", 0.49], ["r", 0.5],
  ["z", 0.51], ["–c", 0.54], ["eé", 0.55], ["$−+×÷=<>€", 0.56], ["17aá52368904", 0.57], ["S", 0.58],
  ["vg", 0.59], ["xyoóZ", 0.6], ["F", 0.61], ["L", 0.62], ["q", 0.63], ["kEÉbd", 0.64], ["uúüp", 0.65],
  ["hnñP", 0.66], ["TYC", 0.67], ["BX", 0.69], ["AVÁ", 0.71], ["RG", 0.73], ["DKOÓQ", 0.75], ["UÚ", 0.76],
  ["NÑ", 0.77], ["H", 0.81], ["—", 0.84], ["w", 0.87], ["…", 0.88], ["M", 0.94], ["m%", 0.97], ["W", 1.04],
];
const ADVANCE = new Map(ADVANCES.flatMap(([chars, width]) => [...chars].map((c) => [c, width] as const)));

/** How wide `value` is when written at `size`. */
export function textWidth(value: unknown, size: number) {
  let ems = 0;
  for (const c of String(value)) ems += ADVANCE.get(c) ?? 1;
  return ems * size;
}

// An older, coarser estimate kept for callers that still size by it.
export const GLYPH = 0.58;

/** The largest size, up to `size`, at which `value` fits in `room`; never under `least`. */
export function fitted(value: unknown, size: number, room: number, least = 8) {
  const width = textWidth(value, 1);
  return Math.round(Math.max(least, Math.min(size, room / Math.max(width, 0.01))) * 10) / 10;
}

type TextOptions = { size?: number; anchor?: "start" | "middle" | "end"; weight?: number; room?: number; least?: number; role?: string };

/**
 * One line of text, shrunk (down to `least`) until it fits `room`; nothing is
 * ever cut off. `role` names what the line is for, as a class the page can style.
 */
export const text = (x: number, y: number, value: string | number, { size = TYPE.label, anchor = "middle", weight = 400, room = W - 40, least = 8, role }: TextOptions = {}) =>
  `<text${role ? ` class="${role}"` : ""} x="${x}" y="${y}" font-size="${fitted(value, size, room, least)}" font-weight="${weight}" text-anchor="${anchor}">${escape(value)}</text>`;

/**
 * `value` broken at its spaces into lines no wider than `room` at `size`. A
 * word longer than the room keeps a line of its own, which the caller then fits.
 */
export function wrap(value: string, size: number, room: number, measure: (value: string, size: number) => number = textWidth) {
  const lines: string[] = [];
  let line = "";
  for (const word of value.split(" ").filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, size) > room) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

/**
 * `value` wrapped as `wrap` does, but into lines of even length: the same number
 * of lines in the narrowest room that still holds them, so a long line does not
 * leave one word alone under it.
 */
export function balance(value: string, size: number, room: number, measure: (value: string, size: number) => number = textWidth) {
  const greedy = wrap(value, size, room, measure);
  if (greedy.length < 2) return greedy;
  let lo = Math.max(...value.split(" ").filter(Boolean).map((word) => measure(word, size)));
  let hi = room;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (wrap(value, size, mid, measure).length <= greedy.length) hi = mid;
    else lo = mid;
  }
  return wrap(value, size, hi, measure);
}

/**
 * The largest size from `size` down to `least` at which `value` wraps into at
 * most `most` balanced lines of `room`, with those lines; at `least` it takes
 * the lines it needs, each still fitted to the room.
 */
export function fitLines(value: string, { size, room, most, least = TYPE.min }: { size: number; room: number; most: number; least?: number }) {
  for (let s = size; s >= least; s -= 1) {
    const lines = balance(value, s, room);
    if (lines.length <= most && lines.every((line) => textWidth(line, s) <= room)) return { size: s, lines };
  }
  const lines = wrap(value, least, room).slice(0, most);
  // What did not fit in `most` lines joins the last one, which is then shrunk to fit.
  const rest = wrap(value, least, room).slice(most).join(" ");
  if (rest) lines[lines.length - 1] += ` ${rest}`;
  return { size: least, lines };
}

// --- Numbers ---------------------------------------------------------------------

// Between groups of three digits in Spanish, a thin space (U+2009), as the RAE
// and Peru's MINEDU write "120 000"; the board's wrapping never breaks at it.
const THIN = "\u2009";

function grouped(digits: string, language: string | undefined) {
  if (language === "en") return digits.length >= 4 ? digits.replace(/\B(?=(\d{3})+$)/g, ",") : digits;
  // In Spanish a four-digit number stays whole ("1250"); from five digits on it is grouped.
  return digits.length >= 5 ? digits.replace(/\B(?=(\d{3})+$)/g, THIN) : digits;
}

/**
 * A label that is a number (a sign, decimals, and a unit or a percent sign
 * after it) written as the session's language writes numbers: a decimal comma
 * and thin-space thousands in Spanish ("12 345,5 m"), a decimal point and comma
 * thousands in English ("12,345.5 m"). Any other label (words, a fraction, a
 * price written out) and pixel coordinates or code keep their spelling.
 */
export function numericLabel(value: string | number, language?: string) {
  const raw = String(value);
  const match = raw.match(/^([+−-]?)(\d+)(?:\.(\d+))?(\s*(?:%|[A-Za-z²³]+))?$/);
  if (!match) return raw;
  const [, sign, whole, decimals, unit = ""] = match;
  return sign + grouped(whole, language) + (decimals === undefined ? "" : (language === "en" ? "." : ",") + decimals) + unit;
}

// --- Shapes ----------------------------------------------------------------------

export const line = (x1: number, y1: number, x2: number, y2: number, width: number = STROKE.thin) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${INK}" stroke-width="${width}"/>`;

/**
 * Says which tone of the page a bar takes, by its colour (bar-colours.ts): 1 to
 * 4 for the four given in order, from 5 for those a bar is named after, and
 * nothing for one in the drawing's own ink. The drawing itself
 * stays in ink; the page paints it (screens/LiveSession/Notebook.module.css).
 */
export const tone = (colour: BarColour) => {
  const place = [...PAGE, ...NAMED].findIndex((each) => each === colour);
  return place < 0 ? "" : ` data-tone="${place + 1}"`;
};

/** What a solid bar is drawn in, whatever tone the page gives it: ink, or grey or nothing for one named grey or white. */
export const inkOf = (colour: BarColour) => (colour === "grey" ? GREY : colour === "white" ? "none" : INK);
/** The same for two groups: the first in ink and the second in grey, unless one's name says which. */
export function inksOf(colours: readonly BarColour[]) {
  const own: (string | undefined)[] = colours.map((colour) => (["black", "white", "grey"].includes(colour) ? inkOf(colour) : undefined));
  const left: string[] = [INK, GREY].filter((ink) => !own.includes(ink));
  return own.map((ink) => ink ?? left.shift() ?? INK);
}

/** A box; one of several bars to tell apart also gives its colour. */
export const rect = (x: number, y: number, w: number, h: number, fill = "none", colour: BarColour = "ink") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${INK}" stroke-width="2"${tone(colour)}/>`;

// Limit the precision of SVG coordinates.
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const rounded = (n: number) => String(round2(n));

// How many decimals a number is written with: 0.25 has 2 and 1e-7 has 7.
export function places(n: number) {
  const [digits, exponent = "0"] = String(n).split("e");
  return Math.max(0, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
}

// --- Lines with fractions ----------------------------------------------------------

// A tight a/b token like 3/4 is a fraction to stack. A division written with
// spaces ("12 / 4") keeps its slash and stays plain text, so the two read apart.
const FRACTION = /(\d+)\/(\d+)/g;

// A line split into runs: plain text, and {num, den} fractions, left to right.
export type Run = { text: string } | { num: string; den: string };
export function runs(raw: string, stacked = true): Run[] {
  if (!stacked) return [{ text: raw }];
  const parts: Run[] = [];
  let last = 0;
  for (const match of raw.matchAll(FRACTION)) {
    if (match.index > last) parts.push({ text: raw.slice(last, match.index) });
    parts.push({ num: match[1], den: match[2] });
    last = match.index + match[0].length;
  }
  if (last < raw.length) parts.push({ text: raw.slice(last) });
  return parts.length ? parts : [{ text: raw }];
}

// Numerator and denominator are a little smaller than the text around them,
// but never under the smallest size: a fraction in a line at the smallest size
// is written in digits as large as the line's.
const DIGIT = 0.78;
export const digitSize = (size: number) =>
  Math.round(Math.max(Math.min(size, size >= TYPE.min ? TYPE.min : TYPE.floor), size * DIGIT) * 10) / 10;

// The air on each side of a fraction's bar, and a space between a fraction and a word.
const PAD = 0.12;
const SPACE_EM = 0.3;

// A run's words without the spaces at its ends, which are drawn as room instead:
// an SVG text drops its outer spaces.
const ends = (value: string) => ({ before: /^\s/.test(value), words: value.trim(), after: /\s$/.test(value) });

/** How wide a run is at `size`: a stacked fraction is as wide as its longer number, plus its bar's overhang. */
export function runWidth(run: Run, size: number) {
  if ("text" in run) {
    const { before, words, after } = ends(run.text);
    return textWidth(words, size) + (Number(before) + Number(after)) * SPACE_EM * size;
  }
  return Math.max(textWidth(run.num, digitSize(size)), textWidth(run.den, digitSize(size))) + 2 * PAD * size;
}

/** How far a line of `raw` at `size` reaches above its baseline and below it. */
export function lineBox(raw: string, size: number, stacked = true) {
  if (!runs(raw, stacked).some((run) => "num" in run)) return { up: 0.72 * size, down: 0.2 * size };
  const small = digitSize(size);
  return { up: 0.42 * size + 0.72 * small, down: 1.15 * small - 0.3 * size };
}

export const mathWidth = (raw: string, size: number, stacked = true) => runs(raw, stacked).reduce((sum, run) => sum + runWidth(run, size), 0);

/**
 * Draws a line of text with any a/b written as a stacked fraction, placed by
 * `anchor` at x with its text baseline at y. Words are hung on the fraction
 * beside them (the words before one end where it starts), so a mistake in the
 * width estimate moves the ends of the line, never the gap between a fraction
 * and its words: «regala 1/3.» keeps its full stop by the fraction. With
 * `stacked: false` the line is written as it comes, a/b and all, for a board
 * too full for fractions two lines tall.
 */
export function inlineMath(x: number, y: number, raw: string, size: number,
  { anchor = "middle", weight = 600, stacked = true }: { anchor?: "start" | "middle" | "end"; weight?: number; stacked?: boolean } = {}) {
  const parts = runs(raw, stacked);
  const total = parts.reduce((sum, run) => sum + runWidth(run, size), 0);
  let left = anchor === "start" ? x : anchor === "end" ? x - total : x - total / 2;
  let out = "";
  const space = SPACE_EM * size;
  parts.forEach((run, i) => {
    const w = runWidth(run, size);
    if ("text" in run) {
      const { before, words, after } = ends(run.text);
      const next = parts[i + 1];
      if (words && next && "num" in next) {
        out += `<text x="${round2(left + w - (after ? space : 0))}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="end">${escape(words)}</text>`;
      } else if (words) {
        out += `<text x="${round2(left + (before ? space : 0))}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="start">${escape(words)}</text>`;
      }
    } else {
      const cx = round2(left + w / 2);
      const small = digitSize(size);
      const bar = y - size * 0.3;
      const half = w / 2 - PAD * size * 0.5;
      out +=
        `<text x="${cx}" y="${round2(bar - size * 0.12)}" font-size="${small}" font-weight="${weight}" text-anchor="middle">${escape(run.num)}</text>` +
        line(round2(cx - half), round2(bar), round2(cx + half), round2(bar), STROKE.thin) +
        `<text x="${cx}" y="${round2(bar + small * 0.95)}" font-size="${small}" font-weight="${weight}" text-anchor="middle">${escape(run.den)}</text>`;
    }
    left += w;
  });
  return out;
}

// --- Parts a child can tap ------------------------------------------------------------

// Transparent hit areas share the exact geometry of the ink underneath them.
// The light and dark outlines remain legible over either a filled or an empty cell.
export function target(id: string, label: string, shape: string, board: RenderOptions) {
  return `<g role="button" tabindex="0" data-part="${id}" aria-label="${escape(label)}" aria-pressed="${board.point === id}" data-marked="${board.mark === id}">` +
    `<${shape} class="board-hit"/><${shape} class="board-outline"/><${shape} class="board-trace"/></g>`;
}
