import type { ExamReply, ExamResult, ExamSheet } from "../../contracts/exam.ts";
import { store } from "../../store.ts";

type ExamState = {
  /** Whose diagnosis it is, or null when no student was chosen. */
  student: { id: string; name: string } | null;
  /** «handover»: a sheet with nothing answered yet, before its first question shows (exam.ts begin). */
  phase: "loading" | "handover" | "ready" | "failed";
  sheet: ExamSheet | null;
  /** The place on the sheet of the question showing, from 0. */
  at: number;
  /** What was just marked or written, before it is kept. */
  draft: ExamReply | null;
  busy: boolean;
  /** The question showing is being read aloud, or about to be. */
  aloud: boolean;
  /** Why the answer was not kept: words of `exam`. */
  notice: "" | "unreadable" | "not_kept";
  result: ExamResult | null;
};

export const exam = store<ExamState>({
  student: null, phase: "loading", sheet: null, at: 0, draft: null, busy: false, aloud: false, notice: "", result: null,
});
