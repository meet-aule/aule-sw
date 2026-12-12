// A statement to read: lines of text with stacked fractions, and the choices
// to answer it with when the tutor offers them.
import { exerciseChoices } from "../choices.ts";
import type { Visual } from "../board-types.ts";
import { blanks } from "./blanks.ts";
import { H, inlineMath, runWidth, runs, W } from "./design.ts";
import type { Frame } from "./types.ts";

export function exercise(v: Visual<"exercise">, frame: Frame) {
  if (v.blanks) return blanks(v, frame);
  const { top, language } = frame;
  // Printed and historical boards keep the choices as readable text.
  const question = v.options && exerciseChoices(v, language);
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
