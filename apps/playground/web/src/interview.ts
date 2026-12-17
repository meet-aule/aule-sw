// Continue where the family was headed, whether they answer or skip.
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

type Proceed = () => void | Promise<void>;
export const interview = store<{ current: Draft | null; saving: boolean; proceed: Proceed | null }>({
  current: null, saving: false, proceed: null,
});

export function beginInterview(student: Student, proceed: Proceed) {
  const { id, name, tone = "calido" } = student;
  interview.set({ current: { id, name, tone, interests: [], goals: [] }, saving: false, proceed });
}

export async function finishInterview() {
  const { current, proceed } = interview.get();
  if (!proceed) return;
  // Retire these steps from Back now, but keep the answers on screen while study loads.
  interview.set({ saving: true, proceed: null });
  try {
    await proceed();
  } finally {
    if (interview.get().current === current) interview.set(interview.initial);
  }
}

export function choose(changes: Partial<Pick<Draft, "interests" | "goals" | "tone">>) {
  const { current, saving } = interview.get();
  if (current && !saving) interview.set({ current: { ...current, ...changes } });
}
