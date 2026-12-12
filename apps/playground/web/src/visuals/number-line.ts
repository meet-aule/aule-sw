// A number line with its ticks, marks and jumps.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { GLYPH, H, INK, line, numericLabel, places, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function numberLine(v: Visual<"number_line">, { top, language }: Frame) {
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
