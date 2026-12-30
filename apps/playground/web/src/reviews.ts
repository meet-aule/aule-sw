// The family's summaries, separate from profile settings (FIGMA.md D43).
// The guardian-scoped read supplies session summaries and named practice
// suggestions. Memories, skill scores and conversations stay off this screen.
import type { Student } from "./account.ts";
import { call } from "./api.ts";
import { summaries } from "./screens/FamilySummaries/state.ts";
import { current, getAccount, go, need, onAccount, onHide, onShow } from "./screens.ts";

let studentId: string | null = null;
let read = 0;
let cancelCheck: (() => void) | undefined;
const CHECK_AFTER_MS = [2_000, 3_000, 5_000, 10_000, 15_000, 20_000, 30_000];
const studentNow = () => (getAccount().students ?? []).find((student) => student.id === studentId);

need("summaries", () => studentNow() !== undefined);

export function openSummaries(student: Student) {
  studentId = student.id;
  go("summaries");
}

function clear() {
  read += 1;
  cancelCheck?.();
  summaries.set(summaries.initial);
}

// One request at a time. When the timer expires in a background tab, wait
// for the family to return instead of polling while nobody can see the page.
function schedule(delay: number, run: () => void) {
  const resume = () => {
    if (document.hidden) {
      document.addEventListener("visibilitychange", resume);
      return;
    }
    cancelCheck?.();
    run();
  };
  const timer = setTimeout(resume, delay);
  cancelCheck = () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", resume);
    cancelCheck = undefined;
  };
}

export async function load() {
  const student = studentNow();
  if (!student || current() !== "summaries") return;
  clear();
  const attempt = read;
  const id = student.id;
  summaries.set({ name: student.name, phase: "loading" });
  const stillHere = () => attempt === read && current() === "summaries" && studentNow()?.id === id;
  let waiting = false;
  async function check(index: number) {
    if (!stillHere()) return;
    const delay = CHECK_AFTER_MS[index];
    try {
      const known = await call("api/student/known", { student_id: id, scope: "summaries" });
      if (!stillHere()) return;
      const latest = known.sessions[0];
      const previous = summaries.get().sessions[0];
      const updated = latest && (latest.session_id !== previous?.session_id || latest.summary !== previous?.summary);
      // A status outage should neither claim a summary is coming nor stop a
      // review already in progress. Retry one unknown initial status quietly.
      waiting = known.pending ?? waiting;
      const notice = waiting ? (delay ? "summaries_pending" : "summaries_delayed")
        : index && updated ? "summaries_updated" : "";
      summaries.set({
        phase: "ready", notice, sessions: known.sessions,
        reinforce: known.practice?.reinforce ?? [], revisit: known.practice?.revisit ?? [], ongoing: known.practice?.ongoing ?? [],
      });
      if (!waiting && !(known.pending === null && index === 0)) return;
    } catch {
      if (!stillHere()) return;
      if (!index) return summaries.set({ phase: "failed" });
      // A temporary network error keeps previous reviews and any open report in view.
      if (!delay) return summaries.set({ notice: "summaries_delayed" });
    }
    if (delay) schedule(delay, () => void check(index + 1));
  }
  await check(0);
}

onShow("summaries", load);
onHide("summaries", clear);
onAccount((account) => {
  if (account.signed_in === true && studentNow()) return;
  studentId = null;
  clear();
});
