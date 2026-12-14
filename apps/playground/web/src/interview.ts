// The optional interview belongs to the student chosen on the home for this visit.
import { LIKES } from "./steps.ts";

type Student = { id: string; name: string; grade?: string | null; note?: string; interests?: string[] };
type Draft = { id: string; name: string; grade: string | null; note: string; picked: string[]; typed: string; voice?: boolean };

export const interview: { current: Draft | null } = { current: null };

export function beginInterview(student: Student) {
  const interests = student.interests ?? [];
  const picked = LIKES.filter(like => interests.includes(like.toLowerCase()));
  const typed = interests.filter(interest => !picked.some(like => like.toLowerCase() === interest)).join(", ");
  interview.current = { id: student.id, name: student.name, grade: student.grade ?? null, note: student.note ?? "", picked, typed };
}
