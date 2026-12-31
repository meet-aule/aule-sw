// The diagnosis as an exam on the screen (FIGMA.md D86): a sheet of questions to mark or type, one
// at a time, and what it says once handed in. The platform keeps each answer as it is given, so a
// sheet left halfway is taken up where it was, on any screen. Going over a question of it with
// Aule is a session, and home.ts asks for it.

import { ask, call } from "./api.ts";
import type { ExamReply, ExamSheet } from "./contracts/exam.ts";
import { hushMusic } from "./exam-music.ts";
import { owe, timeShown } from "./exam-time.ts";
import { playRecording, stopClip } from "./question-voice.ts";
import { exam } from "./screens/Exam/state.ts";
import { addressedStudent, current, go, need, onAccount, onHide } from "./screens.ts";

type Who = { id: string; name: string };

need("exam", () => exam.get().student !== null);
need("exam-result", () => exam.get().student !== null);
need("plan", () => exam.get().student !== null);

// Each opening of a screen is one visit: an answer that arrives after another began is not drawn.
let visit = 0;

/** Whether a reply answers something; an empty one is «No lo sé». */
export const answers = (reply: ExamReply | null | undefined) => Boolean(reply && (reply.choice !== undefined || reply.typed?.trim()));

/** The place of the first question with no reply yet, or the last one's. */
export function firstOpen(sheet: ExamSheet) {
  const place = sheet.questions.findIndex(question => !(question.n in sheet.answers));
  return place < 0 ? sheet.questions.length - 1 : place;
}

/** The student's sheet: a new one, or the one they left. */
export async function startExam(student: Who) {
  const mine = ++visit;
  exam.set({ ...exam.initial, student: { id: student.id, name: student.name } });
  if (current() !== "exam") go("exam");
  try {
    const sheet = await call("api/student/exam/start", { student_id: student.id });
    if (mine !== visit) return;
    // Whoever opens it is often the parent, straight from their own questions: a sheet with no answer
    // yet says first whose turn it is.
    const phase = Object.keys(sheet.answers).length ? "ready" : "handover";
    exam.set({ phase, sheet, at: firstOpen(sheet) });
  } catch (error) {
    if (mine !== visit) return;
    // Handed in from another screen, and too soon for the other form: what it says is there to see.
    if ((error as Error).message === "exam_moved" && current() === "exam") return openResult(student, true);
    exam.set({ phase: "failed" });
  }
}

/** «Empezar», once the student has the screen: the first question. */
export function begin() {
  if (exam.get().phase === "handover") exam.set({ phase: "ready" });
}

/** What the student's latest exam says. */
export function openResult(student: Who, replace = false) {
  const read = readResult(student);
  if (current() !== "exam-result") go("exam-result", { replace });
  return read;
}

/** The plan it leaves (FIGMA.md D97). */
export function openPlan(student: Who) {
  const read = readResult(student);
  if (current() !== "plan") go("plan");
  return read;
}

async function readResult(student: Who) {
  const mine = ++visit;
  exam.set({ ...exam.initial, student: { id: student.id, name: student.name } });
  try {
    const { finished } = await call("api/student/exam", { student_id: student.id });
    if (mine !== visit) return;
    // An old email's link, once what was learned of the student was erased.
    if (!finished && current() === "plan") return go("home", { replace: true, fresh: true });
    exam.set(finished ? { phase: "ready", result: finished } : { phase: "failed" });
  } catch {
    if (mine === visit) exam.set({ phase: "failed" });
  }
}

export function retryExam() {
  const { student } = exam.get();
  if (student) void (current() === "exam" ? startExam(student) : readResult(student));
}

export function mark(choice: number) {
  if (!exam.get().busy) exam.set({ draft: { choice }, notice: "" });
}

export function write(typed: string) {
  if (!exam.get().busy) exam.set({ draft: { typed }, notice: "" });
}

/**
 * «Escuchar la pregunta»: the question showing read aloud, from the recording the platform keeps of
 * it. A tap while it sounds stops it. One that cannot be had or played says nothing: the question
 * is whole on the screen.
 */
export function listen() {
  const { student, sheet, at, aloud } = exam.get();
  const question = sheet?.questions[at];
  stopClip();
  if (aloud || !student || !sheet || !question?.audio) return;
  exam.set({ aloud: true });
  hushMusic(true);
  playRecording(
    () => ask("api/student/exam/audio", { student_id: student.id, exam_id: sheet.id, question: question.n }),
    () => {
      exam.set({ aloud: false });
      hushMusic(false);
    },
  );
}

// It is the question's: it stops when another one shows and when the sheet is left, «Pausa» included.
onHide("exam", stopClip);

/** «Pregunta anterior»: its reply is kept, and can be changed. */
export function previous() {
  const { at, busy } = exam.get();
  if (at === 0 || busy) return;
  stopClip();
  exam.set({ at: at - 1, draft: null, notice: "" });
}

/** «Siguiente», or «Terminar» on the last one: keeps what is marked or written and goes on. */
export function next() {
  const { sheet, at, draft } = exam.get();
  const reply = draft ?? sheet?.answers[sheet.questions[at].n];
  if (reply) void keep(reply);
}

/** «No lo sé»: no answer, which is one to keep too. */
export const unknown = () => void keep({});

const same = (one: ExamReply | undefined, other: ExamReply) => one !== undefined && one.choice === other.choice && one.typed === other.typed;

async function keep(sent: ExamReply) {
  const { student, sheet, at, busy } = exam.get();
  if (!student || !sheet || busy) return;
  const mine = visit;
  const { n } = sheet.questions[at];
  const reply = sent.typed === undefined ? sent : { typed: sent.typed.trim() };
  stopClip();
  exam.set({ busy: true, notice: "" });
  try {
    // With the answer goes how long its question was in front of the student, which no screen says
    // (exam-time.ts). An answer passed again as it was goes for that alone: the sheet goes on without it.
    const again = same(sheet.answers[n], reply);
    const shown_ms = timeShown(sheet.id, n);
    if (!again || shown_ms) {
      const body = { student_id: student.id, exam_id: sheet.id, question: n, reply, shown_ms };
      await call("api/student/exam/answer", body).catch((error: unknown) => {
        owe(sheet.id, n, shown_ms);
        if (!again) throw error;
      });
      if (mine !== visit) return;
    }
    const answered = { ...sheet, answers: { ...sheet.answers, [n]: reply } };
    if (at + 1 < sheet.questions.length) return exam.set({ sheet: answered, at: at + 1, draft: null, busy: false });
    exam.set({ sheet: answered, draft: null });
    const result = await call("api/student/exam/finish", { student_id: student.id, exam_id: sheet.id });
    if (mine !== visit) return;
    exam.set({ busy: false, result });
    // The sheet is over: Back does not go into it.
    if (current() === "exam") go("exam-result", { replace: true, fresh: true });
  } catch (error) {
    if (mine !== visit) return;
    const { message } = error as Error;
    // Changed from another screen: the sheet as it is now, or what it says.
    if (message === "exam_moved") return startExam(student);
    exam.set({ busy: false, notice: message === "unreadable" ? "unreadable" : "not_kept" });
  }
}

/** «Pausa»: back to the home. What was marked and not sent yet is sent on the way. */
export function pause() {
  const { student, sheet, at, draft, busy } = exam.get();
  if (student && sheet && !busy && draft && answers(draft)) {
    const { n } = sheet.questions[at];
    const shown_ms = timeShown(sheet.id, n);
    void call("api/student/exam/answer", { student_id: student.id, exam_id: sheet.id, question: n, reply: draft, shown_ms })
      // It is asked again when the sheet is taken up.
      .catch(() => owe(sheet.id, n, shown_ms));
  }
  visit++;
  go("home", { replace: true, fresh: true, direction: "back" });
}

// The student whose plan the address the page was opened at names, as the exam's email does (?page=plan&student=).
let addressed = addressedStudent("plan");
onAccount((account) => {
  if (account.signed_in !== true) {
    visit++;
    return exam.set(exam.initial);
  }
  if (!account.students) return;
  const student = addressed && account.students.find((one) => one.id === addressed);
  addressed = null;
  if (student) void readResult(student);
});
