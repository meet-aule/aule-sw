// How long each question of a sheet was in front of the student. No screen shows it or says it
// (FIGMA.md D86: the sheet has no clock): it goes to the platform with the question's answer, which
// keeps it for the team to tell the questions that take long from those answered unread. It counts
// while the question is the one on the screen, in a tab that is seen: not while its answer is being
// kept, nor with the sheet paused or left, the tab hidden or the phone's screen off.

import type { ExamShown } from "./contracts/exam.ts";
import { exam } from "./screens/Exam/state.ts";
import { onAccount, onHide, onShow } from "./screens.ts";

// What each question took that was not sent yet, in milliseconds, by its sheet and number.
const unsent = new Map<string, number>();
// The question being counted, and since when on the page's own clock: the device's hour can change, it cannot.
let counting: { key: string; since: number } | null = null;
// Whether the sheet's screen is the one showing.
let onSheet = false;

const keyOf = (sheet: string, n: number) => `${sheet} ${n}`;

/** The question in front of the student now, or null. */
function inFront() {
  if (!onSheet || document.visibilityState !== "visible") return null;
  const { phase, sheet, at, busy, result } = exam.get();
  const question = phase === "ready" && !busy && !result ? sheet?.questions[at] : undefined;
  return sheet && question ? keyOf(sheet.id, question.n) : null;
}

/** Adds what the question being counted took until now, and goes on with the one in front. */
function count() {
  const now = performance.now();
  if (counting) unsent.set(counting.key, (unsent.get(counting.key) ?? 0) + now - counting.since);
  const key = inFront();
  counting = key === null ? null : { key, since: now };
}

exam.subscribe(count);
onShow("exam", () => {
  onSheet = true;
  document.addEventListener("visibilitychange", count);
  count();
});
onHide("exam", () => {
  onSheet = false;
  document.removeEventListener("visibilitychange", count);
  count();
});
// What a family's questions took is not kept past its signing out.
onAccount((account) => {
  if (account.signed_in !== true) unsent.clear();
});

/**
 * What a question took and was not sent yet, in whole milliseconds, or undefined for none. It is
 * taken: it goes with the answer being sent, and `owe` gives it back if that answer was not kept.
 */
export function timeShown(sheet: string, n: number): ExamShown | undefined {
  count();
  const key = keyOf(sheet, n);
  const ms = Math.round(unsent.get(key) ?? 0);
  unsent.delete(key);
  return ms > 0 ? ms : undefined;
}

/** A time that was taken and not kept: it goes with the question's next answer. */
export function owe(sheet: string, n: number, ms: ExamShown | undefined) {
  const key = keyOf(sheet, n);
  if (ms) unsent.set(key, (unsent.get(key) ?? 0) + ms);
}
