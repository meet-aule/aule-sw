// A number line with its ticks, marks and jumps, and the set of numbers an
// inequality names.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, GLYPH, H, INK, line, numericLabel, places, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

// A mark's name is written above its dot; names that would meet go a row higher.
// 28 of 800 is 12.6 CSS pixels on a 360-pixel phone; eight rows still clear a title.
const NAME_SIZE = 28;
const NAME_ROW = 32;
const LEFT = 50;
const RIGHT = W - 50;

/**
 * The line's ticks and the numbers written under them, at its step: where the
 * line runs (`y`, and `x` of a number), the ticks drawn and the labels written,
 * in order, and their markup.
 */
export function scale(v: Visual<"number_line">, { top, language }: Frame) {
  const y = top + (H - top) * 0.62;
  const span = v.to - v.from;
  if (!(span > 0)) throw new Error("number_line: to must be greater than from");
  const x = (n: number) => LEFT + ((n - v.from) / span) * (RIGHT - LEFT);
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
  if (v.to - ticks[ticks.length - 1].n > v.step * 1e-9) ticks.push({ n: v.to, x: RIGHT, label: numericLabel(v.to, language) });
  const labelSize = Number.isInteger(v.step) && Number.isInteger(v.from) ? 16 : 34;
  const widest = Math.max(...ticks.map(t => t.label.length * labelSize * GLYPH));
  const last = ticks.length - 1;
  const distance = last ? ticks[1].x - ticks[0].x : RIGHT - LEFT;
  const stride = Math.max(1, Math.ceil((widest + 8) / distance));
  // Two ticks are labelled whatever else is, and in bold, as Perseus labels
  // and highlights its labelRange: the ends, unless labelRange names others
  // (the agent keeps those on ticks of a line short enough to draw them all).
  const near = (a: number, b: number) => Math.abs(a - b) < v.step * every * 1e-8;
  const anchors = ticks.filter(tick => (v.labelRange ?? [v.from, v.to]).some(n => near(n, tick.n)));
  // Two anchors side by side share the room between them.
  const anchorRoom = anchors.length > 1 ? anchors[anchors.length - 1].x - anchors[0].x - 8 : W;
  const clear = (tick: { x: number }) => anchors.every(anchor => Math.abs(anchor.x - tick.x) >= widest + 8);
  const labels: string[] = [];
  let body = "";
  ticks.forEach((tick, i) => {
    body += line(tick.x, y - 9, tick.x, y + 9);
    const anchor = anchors.includes(tick);
    // The last gap can be shorter than the rest, so room is measured to the end.
    const shown = anchor || v.labelTicks !== false && clear(tick) &&
      (i === 0 || i === last || (i % stride === 0 && ticks[last].x - tick.x >= widest + 8));
    if (shown) {
      labels.push(tick.label);
      const room = 2 * Math.min(tick.x, W - tick.x) - 4;
      body += text(tick.x, y + labelSize + 16, tick.label, {
        size: labelSize, room: anchor ? Math.min(room, anchorRoom) : room, ...(anchor && v.labelRange ? { weight: 700 } : {}),
      });
    }
  });
  return { y, x, ticks, every, labels, body };
}

export function numberLine(v: Visual<"number_line">, frame: Frame) {
  const { language } = frame;
  const { y, x, ticks, every, labels, body } = scale(v, frame);
  const details: string[] = [];
  // The ticks are one group, which the tick controller draws again when the
  // student cuts the line into other parts (widgets/number-line-point.ts).
  let out = line(LEFT, y, RIGHT, y, 3) + `<g data-ticks="">${body}</g>`;
  // Position descriptions let a learner read an unlabelled mark without naming its answer.
  const place = (value: number) => {
    const on = ticks.findIndex(tick => Math.abs(tick.n - value) < v.step * every * 1e-8);
    return on >= 0
      ? wordsIn(language, "session.board_at_tick", { tick: on + 1 })
      : wordsIn(language, "session.board_after_tick", { tick: ticks.filter(tick => tick.n < value).length });
  };
  if (v.inequality) {
    const { body: ray, said } = inequality(v.inequality, x(v.inequality.value), y);
    out += ray;
    details.push(wordsIn(language, said, { place: place(v.inequality.value) }));
  }
  const rows: { left: number; right: number }[][] = [];
  (v.marks ?? []).forEach((mark, i) => {
    if (mark < v.from || mark > v.to) return;
    const cx = x(mark);
    out += `<circle cx="${cx}" cy="${y}" r="8" fill="${INK}"/>`;
    const name = v.names?.[i];
    if (!name) {
      details.push(wordsIn(language, "session.board_mark", { place: place(mark) }));
      return;
    }
    details.push(wordsIn(language, "session.board_named_mark", { name, place: place(mark) }));
    // Centred on its dot, so a name near an end has twice its distance to the edge.
    const room = Math.min(160, 2 * Math.min(cx, W - cx) - 4);
    const half = (fitted(name, NAME_SIZE, room) * name.length * GLYPH) / 2 + 4;
    let row = 0;
    while (rows[row]?.some(taken => cx - half < taken.right && cx + half > taken.left)) row++;
    (rows[row] ??= []).push({ left: cx - half, right: cx + half });
    out += text(cx, y - 18 - row * NAME_ROW, name, { size: NAME_SIZE, weight: 700, room });
  });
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

// The ray of an inequality is much thicker than the axis and its dot larger
// than a mark's, so the set reads in four greys with no colour.
const RAY = 8;
const DOT = 12;
const HEAD = 24;

/**
 * The numbers less than, at most, at least or greater than a value, drawn as
 * Khan Academy's Perseus number line draws its inequality: a dot at the value,
 * open when the value itself is left out (lt, gt) and filled when it is in
 * (le, ge), and a ray from it that goes on past the end of the line.
 */
export function inequality({ rel }: { rel: "lt" | "le" | "ge" | "gt" }, at: number, y: number) {
  const open = rel === "lt" || rel === "gt";
  const toward = rel === "gt" || rel === "ge" ? 1 : -1;
  const tip = toward > 0 ? W - 12 : 12;
  const base = tip - toward * HEAD;
  const start = at + toward * DOT;
  const ray = (toward > 0 ? base > start : base < start)
    ? `<path d="M ${start} ${y} L ${base} ${y}" fill="none" stroke="${INK}" stroke-width="${RAY}"/>`
    : "";
  const head = `<path d="M ${tip} ${y} L ${base} ${y - HEAD * 0.6} L ${base} ${y + HEAD * 0.6} Z" fill="${INK}"/>`;
  // Drawn last, so an open dot stays empty where the ray meets it.
  const dot = open
    ? `<circle cx="${at}" cy="${y}" r="${DOT - 2}" fill="#fff" stroke="${INK}" stroke-width="4"/>`
    : `<circle cx="${at}" cy="${y}" r="${DOT}" fill="${INK}"/>`;
  const said = open
    ? toward > 0 ? "session.board_ray_open_right" : "session.board_ray_open_left"
    : toward > 0 ? "session.board_ray_closed_right" : "session.board_ray_closed_left";
  return { body: ray + head + dot, said };
}
