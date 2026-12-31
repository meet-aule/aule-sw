// The days a student has class with Aule (FIGMA.md D95): the family chooses them, and the student signs
// that they will study. The platform keeps the days, the hour and the date of the signature; the drawing
// is this browser's alone (signature.ts), and nothing here puts it in a request.

import type { Student } from "./account.ts";
import { call, say } from "./api.ts";
import { clock, hasClassDays } from "./class-days.ts";
import { canNotify, notified, notify, stopNotifying } from "./class-notices.ts";
import { EARLIEST, LATEST, inHours, type ClassPlan } from "./contracts/class-plan.ts";
import { language, t } from "./i18n.ts";
import { addressedStudent, current, getAccount, go, need, onAccount, setAccount } from "./screens.ts";
import { USUAL_TIME, classDays } from "./screens/ClassDays/state.ts";
import { UNSIGNED, forgetSignatures, isSigned, keepSignature, type Signature } from "./signature.ts";

need("schedule", () => hasClassDays(getAccount().students));
need("days", () => classDays.get().student !== null);
need("days-sign", () => classDays.get().plan !== null);

/** Puts a student's days on the screen, as the account has them. False where the platform keeps none. */
function choose({ id, name, mascot, classPlan }: Student) {
  if (classPlan === undefined) return false;
  classDays.set({
    ...classDays.initial, student: { id, name, mascot }, plan: classPlan,
    days: classPlan?.days ?? [], time: classPlan?.time ?? USUAL_TIME, reminders: getAccount().class_reminders,
    notify: canNotify() ? false : undefined,
  });
  if (canNotify()) void notified().catch(() => false).then((on) => on && classDays.get().student?.id === id && classDays.set({ notify: true }));
  return true;
}

// One turn of the switch at a time: turned back while the browser still asks, it ends as it was left.
let turning = Promise.resolve();

/** «Avisarme en este navegador»: the browser asks the guardian then and there. */
export function switchNotices(on: boolean) {
  const { student } = classDays.get();
  const show = (notify: boolean, message = "") => {
    if (classDays.get().student !== student) return;
    classDays.set({ notify });
    if (current() === "days") say(message);
  };
  show(on);
  turning = turning.then(async () => {
    try {
      if (!on) await stopNotifying();
      else if (!await notify()) show(false, t("days.blocked"));
    } catch {
      show(!on, t("common.save_failed"));
    }
  });
}

/** «Elegir días de clase», the student's week on their card or with their plan, or one of their classes on the schedule. */
export function openDays(id: string) {
  const student = getAccount().students?.find((one) => one.id === id);
  if (!student || !choose(student)) return;
  const from = current();
  classDays.set({ from: from === "schedule" || from === "plan" || from === "exam-result" ? from : "home" });
  go("days");
}

export function toggleDay(day: number) {
  const { days } = classDays.get();
  classDays.set({ days: days.includes(day) ? days.filter((one) => one !== day) : [...days, day].sort((a, b) => a - b) });
}

/** The account as the platform just confirmed it, so every screen that shows the student is right at once. */
function keep(id: string, classPlan: ClassPlan | null, reminders = getAccount().class_reminders) {
  const account = getAccount();
  setAccount({
    ...account, ...(reminders === undefined ? {} : { class_reminders: reminders }),
    students: account.students?.map((student) => (student.id === id ? { ...student, classPlan } : student)),
  });
  classDays.set({ plan: classPlan });
}

/** Back to where the days were opened from. */
const leave = () => go(classDays.get().from, { replace: true, fresh: true, direction: "back" });

/**
 * One request at a time from the screen showing. What comes back is for `then` while that screen still
 * shows; the platform kept it all the same.
 */
async function send(path: "api/student/days" | "api/student/days/sign", more: object, then: (id: string, plan: ClassPlan | null, here: boolean) => void) {
  const { student, busy } = classDays.get();
  const from = current();
  if (!student || busy) return;
  const here = () => current() === from && classDays.get().student === student;
  classDays.set({ busy: true });
  say("");
  try {
    const { classPlan } = await call(path, { student_id: student.id, ...more });
    if (getAccount().signed_in) then(student.id, classPlan, here());
  } catch (error) {
    if (!here()) return;
    // The days were removed from another screen: the home reads the account again.
    if ((error as Error).message === "no_days") return go("home", { replace: true, fresh: true, direction: "back" });
    say(t("common.save_failed"));
  } finally {
    if (classDays.get().student === student) classDays.set({ busy: false });
  }
}

/** «Guardar»: the days, then the student's signature while these days have none. No days removes the plan. */
export async function saveDays() {
  const { days, time, reminders, plan } = classDays.get();
  if (!days.length && !plan) return;
  if (days.length && !inHours(time)) {
    return say(t("days.hours", { from: clock(EARLIEST, language()), to: clock(LATEST, language()) }));
  }
  const chosen = days.length ? { days, time, utc_offset_minutes: -new Date().getTimezoneOffset() } : { days };
  // The reminders are the guardian's, for all their students: sent only when they were changed here.
  const changed = reminders === getAccount().class_reminders ? {} : { reminders };
  await send("api/student/days", { ...chosen, ...changed }, (id, kept, here) => {
    keep(id, kept, reminders);
    if (!here) return;
    if (kept && !kept.signedOn) openPromise(true);
    else leave();
  });
}

/** The promise, for the student to sign: after «Guardar», in its place, or from the days while they are unsigned. */
export function openPromise(replace = false) {
  classDays.set({ signature: UNSIGNED, signed: false });
  go("days-sign", { replace });
}

export const draw = (signature: Signature) => classDays.set({ signature });

/** «Firmar»: the platform keeps the date and this browser the drawing. */
export async function sign() {
  const { signature } = classDays.get();
  if (!isSigned(signature)) return;
  await send("api/student/days/sign", {}, (id, plan, here) => {
    keep(id, plan);
    if (plan?.signedOn) keepSignature(id, signature, plan.signedOn);
    if (here) classDays.set({ signed: true });
  });
}

/** «Ahora no» and «Listo». */
export const leavePromise = leave;

// The student named by the address the page was opened at, as an email's «Cambiar los días» does (?page=days&student=).
let addressed = addressedStudent("days");
let hadAccount = false;
onAccount((account) => {
  if (account.signed_in !== true) {
    classDays.set(classDays.initial);
    // Signing out takes the drawings with it. A page that opens signed out has not signed out: the next
    // family in clears what is not theirs, below.
    if (hadAccount) forgetSignatures();
    hadAccount = false;
    return;
  }
  hadAccount = true;
  const { students } = account;
  if (!students) return;
  // A drawing goes with its student, with their days, and when the days are signed again elsewhere.
  forgetSignatures((id, on) => {
    const student = students.find((one) => one.id === id);
    // A profile that could not be read says nothing of its days.
    return student !== undefined && (student.classPlan === undefined || student.classPlan?.signedOn === on);
  });
  const student = addressed && students.find((one) => one.id === addressed);
  addressed = null;
  if (student) choose(student);
});
