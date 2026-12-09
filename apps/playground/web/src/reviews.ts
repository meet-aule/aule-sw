// The family's summaries, separate from profile settings (FIGMA.md D43).
// The guardian-scoped read supplies session summaries and named practice
// suggestions. Memories, skill scores and conversations stay off this screen.
import type { Student } from "./account.ts";
import { call } from "./api.ts";
import { summaries } from "./screens/FamilySummaries/state.ts";
import { current, getAccount, go, need, onAccount, onHide, onShow } from "./screens.ts";

let studentId: string | null = null;
let read = 0;
const studentNow = () => (getAccount().students ?? []).find((student) => student.id === studentId);

need("summaries", () => studentNow() !== undefined);

export function openSummaries(student: Student) {
  studentId = student.id;
  go("summaries");
}

function clear() {
  read += 1;
  summaries.set(summaries.initial);
}

export async function load() {
  const student = studentNow();
  if (!student || current() !== "summaries") return;
  clear();
  const attempt = read;
  summaries.set({ name: student.name, phase: "loading" });
  const stillHere = () => attempt === read && current() === "summaries" && studentNow()?.id === student.id;
  try {
    const known = await call("api/student/known", { student_id: student.id });
    if (!stillHere()) return;
    summaries.set({ phase: "ready", sessions: known.sessions, revisit: known.practice?.revisit ?? [], ongoing: known.practice?.ongoing ?? [] });
  } catch {
    if (stillHere()) summaries.set({ phase: "failed" });
  }
}

onShow("summaries", load);
onHide("summaries", clear);
onAccount((account) => {
  if (account.signed_in === true && studentNow()) return;
  studentId = null;
  clear();
});
