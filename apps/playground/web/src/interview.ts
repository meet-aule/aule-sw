// The home offers the questions only while both interests and the note are empty.
// A draft lives in this visit, so Back can change an answer without saving it.
import type { Student } from "./account.ts";
import type { Tone } from "./contracts/student.ts";
import { store } from "./store.ts";

export const GOALS = ["class", "homework", "ahead", "confidence", "exams"] as const;
export const MAX_GOALS = 2;

type Draft = {
  id: string;
  name: string;
  interests: string[];
  goals: string[];
  tone: Tone;
};

export const interview = store<{ current: Draft | null; saving: boolean }>({ current: null, saving: false });

export function beginInterview(student: Student) {
  const { id, name, tone = "calido" } = student;
  interview.set({ current: { id, name, tone, interests: [], goals: [] }, saving: false });
}

export function choose(changes: Partial<Pick<Draft, "interests" | "goals" | "tone">>) {
  const { current, saving } = interview.get();
  if (current && !saving) interview.set({ current: { ...current, ...changes } });
}
