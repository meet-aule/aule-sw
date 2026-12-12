// A number line with its ticks, marks and jumps.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, H, INK, line, numericLabel, places, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function numberLine(v: Visual<"number_line">, { top, language }: Frame) {
  // The line sits low enough for its jumps' arcs above it, or in the middle of
  // the board when it has none.
  const y = v.jumps?.length ? top + (H - top) * 0.62 : top + (H - SPACE.edge - top) / 2;
  const span = v.to - v.from;
  if (!(span > 0)) throw new Error("number_line: to must be greater than from");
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
  const values: number[] = [];
  for (let i = 0; i <= count; i += every) values.push(v.from + i * v.step);
  if (v.to - values[values.length - 1] > v.step * 1e-9) values.push(v.to);
  const written = (n: number) => numericLabel(n === v.to ? v.to : Number(n.toFixed(decimals)), language);
  // A few labels are written larger; a long line's at the smallest size, thinned below.
  const labelSize = values.length <= 11 ? TYPE.label + 3 : TYPE.label;
  // The line ends far enough in that the labels at its ends, always written, fit whole.
  const left = Math.max(50, SPACE.edge + textWidth(written(v.from), labelSize) / 2);
  const right = W - Math.max(50, SPACE.edge + textWidth(written(v.to), labelSize) / 2);
  const x = (n: number) => left + ((n - v.from) / span) * (right - left);
  const ticks = values.map((n) => ({ n, x: n === v.to ? right : x(n), label: written(n) }));
  const widest = Math.max(...ticks.map(t => textWidth(t.label, labelSize)));
  const last = ticks.length - 1;
  const distance = last ? ticks[1].x - ticks[0].x : right - left;
  const stride = Math.max(1, Math.ceil((widest + 8) / distance));
  const labels: string[] = [];
  const details: string[] = [];
  let out = line(left, y, right, y, STROKE.regular);
  ticks.forEach((tick, i) => {
    out += line(tick.x, y - 12, tick.x, y + 12);
    // The last gap can be shorter than the rest, so room is measured to the end.
    if (i === 0 || i === last || (i % stride === 0 && ticks[last].x - tick.x >= widest + 8)) {
      labels.push(tick.label);
      out += text(tick.x, y + labelSize + 18, tick.label, {
        size: labelSize, room: 2 * Math.min(tick.x - SPACE.edge, W - SPACE.edge - tick.x),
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
    out += `<circle cx="${x(mark)}" cy="${y}" r="10" fill="${INK}"/>`;
  }
  for (const jump of v.jumps ?? []) {
    const from = Math.max(v.from, Math.min(v.to, jump.from)), to = Math.max(v.from, Math.min(v.to, jump.to));
    const a = x(from), b = x(to);
    const arrow = wordsIn(language, "session.board_jump", { from: place(from), to: place(to) });
    details.push(jump.label ? arrow + " (" + numericLabel(jump.label, language) + ")" : arrow);
    const lift = Math.min(70, 24 + Math.abs(b - a) / 4);
    out += `<path d="M ${a} ${y - 14} Q ${(a + b) / 2} ${y - 14 - lift * 2} ${b} ${y - 14}" fill="none" stroke="${INK}" stroke-width="${STROKE.regular}" marker-end="url(#arrow)"/>`;
    // Over the middle of its arc, moved in from the board's edge when a jump by
    // an end would push it off.
    if (jump.label) {
      const label = numericLabel(jump.label, language);
      const room = Math.min(300, W - 2 * SPACE.edge);
      const half = textWidth(label, fitted(label, TYPE.label, room)) / 2;
      const middle = Math.max(SPACE.edge + half, Math.min(W - SPACE.edge - half, (a + b) / 2));
      out += text(Math.round(middle * 100) / 100, y - 24 - lift, label, { size: TYPE.label, weight: 600, room });
    }
  }
  const description = wordsIn(language, "session.board_number_labels", { labels: labels.join("; ") });
  return { body: out, description: [description, ...details].join(". ") };
}
