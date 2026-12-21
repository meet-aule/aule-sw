// A signed-in family: its students (the home, built from v8's Fila/Alumno
// 161:2110 and Acción/Pequeña 161:2104), a student's settings, the hand-off
// to a child just made (a02, after A02 ¿Eres tú?, now deleted from the Figma), and what a session
// is for, asked the way the device asks it (SE00 ¿Qué hacemos hoy? · Aparato
// 974:818). The session itself is app.js's; this builds the request it is
// asked with, and says whether it is the student's first run.

import type { Account, Student } from "./account.ts";
import type { SessionFacts } from "./contracts/student.ts";
import type { TeachingResource } from "./teaching-resources.ts";
import { SUBJECTS, call, clearEditor, gradeName, editingStudent, openEditor, sessionClosed } from "./students.ts";
import { OWN_SUBJECT, objectiveFor, planLine, sessionZero } from "./steps.ts";
import { back, current, getAccount, go, landing, need, onAccount, onHide, onShow, readdress, sessionNamed, setAccount } from "./screens.ts";
import { languageOf } from "./first-steps.ts";
import { familyHome } from "./screens/FamilyHome/state.ts";
import { homeHeading } from "./screens/FamilyHome/heading.ts";
import { openSummaries } from "./reviews.ts";
import teachingContent from "./teaching-content.js";
import { linkedPractice, matchesPractice } from "./practice-intent.ts";
import { t } from "./i18n.ts";
import { beginInterview } from "./interview.ts";
import { prepareQuestions } from "./question-voice.ts";

export { gradeName, edit, handoffStudent, openSummaries };

// The student a session is for, and what for: undefined until a tile is
// chosen, "" when it is left to Aule, else the kind.
let chosen: Student | null = null;
let kind: string | undefined;
type SessionRequest = {
  student_id: string; language: string; objective?: NonNullable<ReturnType<typeof objectiveFor>>; practice?: string;
};
// What the next session is asked with; null until it is known.
let request: SessionRequest | null = null;
const takePractice = linkedPractice(window, teachingContent);
let offeredSheet: TeachingResource | null = null;
let usingSheet = false;
let hadAccount = false;
// The student whose session a reload left open, or null. Choosing them goes
// straight to A05, which offers to carry on with it (app.js), instead of
// asking again what a session that already has its purpose is for. Starting
// another from there has no purpose yet, so SE00 asks it then (purposeAsked).
let resumable: string | null = null;
let recovery: Promise<void>;
// A family can decline all choices. Remember that decision only for this visit.
const askedAbout = new Set<string>();
// The student the name screen hands the browser over to (a02), by id; null otherwise.
let handoff: string | null = null;
let rapportHandoff = false;
// Whether a child said «Sí, soy yo» on a02 in this visit. Page memory only.
let confirmed = false;
// The session the page's address named as it loaded (FIGMA.md D41), until the
// home has asked whether this family can carry it on; null then, or with none.
let opened = sessionNamed(location.pathname);

/** The session the home is asking about for the page's address, or null; meanwhile the address stays. */
export function openedSession() {
  return opened;
}

need("student", () => chosen !== null);
need("objective", () => chosen !== null && Boolean(kind));
need("editing", () => editingStudent() !== null);
need("handoff", () => handoffStudent() !== undefined);

/** The student being handed over to, as the account has them now. */
function handoffStudent() {
  return handoff === null ? undefined : (getAccount().students ?? []).find((one) => one.id === handoff);
}

/** The body of the request for a session: the chosen student's, and what for. */
export function sessionRequest() {
  return request;
}

/** The subjects the platform keeps for a student; null when it keeps none, and then a session is not asked what for. */
function subjectsKept() {
  const kept = getAccount().subjects;
  return Array.isArray(kept) ? kept.filter((subject) => SUBJECTS.includes(subject)) : null;
}

/**
 * Whether the next session has been asked what it is for: a tile chosen on
 * SE00 («No lo sé» too), or nothing to ask when the platform keeps no subjects.
 * Not yet on an A05 reached past SE00 (a session a reload left open): carrying
 * that one on keeps its purpose, but starting another asks SE00 first (app.js).
 */
export function purposeAsked() {
  return kind !== undefined || subjectsKept() === null;
}

/**
 * Whether the session about to start is a first run, when A16's words and the
 * coach of the talk button show: the child said «Sí, soy yo» on a02 in this
 * visit, or no session of the family's trial has counted yet.
 * Held in this page's memory only; the home and signing out forget it.
 */
export function firstRun() {
  const plan = getAccount().plan;
  return confirmed || (plan?.plan === "trial" && !plan.used);
}

function asked(objective: ReturnType<typeof objectiveFor>): SessionRequest | null {
  if (!chosen) return null;
  return { student_id: chosen.id, language: chosen.language ?? "es", ...(objective ? { objective } : {}) };
}

// --- The home: who studies today --------------------------------------------------------

// Each student's latest sessions as last read, by the student's id: the facts,
// kept to say them again in a language just picked without asking again.
const sessionsOf = new Map<string, SessionFacts[]>();

/**
 * Each student's latest sessions under their row (D35): when, how long, what
 * for, the exercises, the breaks and an unusual ending, never what was said;
 * and «Ver resúmenes» to a separate screen with an empty state while the
 * review has written none yet (D43). The facts are asked for together, and
 * drawn while the home still shows that row; a read that fails leaves the row
 * as it is.
 */
let homeVisit = 0;
// A tap can wait for recovery, an interview or recent sessions. A later tap wins at every step.
let studyChoice = 0;
function drawSessions() {
  const visit = homeVisit;
  for (const student of getAccount().students ?? []) {
    call("api/student/sessions", { student_id: student.id }).then(answer => {
      if (visit !== homeVisit || current() !== "home") return;
      sessionsOf.set(student.id, answer.sessions ?? []);
      familyHome.set({ sessions: new Map(sessionsOf) });
    }).catch(() => {});
  }
}

onHide("home", () => {
  homeVisit++;
  // A different destination supersedes the session link we were checking.
  opened = null;
});

function drawHome() {
  const account = getAccount();
  if (account.signed_in !== true) return;
  familyHome.set({ signedIn: true, name: account.name ?? "", plan: account.plan, students: account.students ?? [], sessions: new Map(sessionsOf) });
}

onShow("home", () => {
  const visit = ++homeVisit;
  chosen = null;
  offeredSheet = null;
  usingSheet = false;
  kind = undefined;
  request = null;
  handoff = null;
  rapportHandoff = false;
  confirmed = false;
  const heading = homeHeading(new Date(), Math.random, familyHome.get().heading?.key);
  familyHome.set({ heading });
  drawHome();
  recovery = findResumable().then(() => {
    if (visit === homeVisit && current() === "home" && resumable) {
      familyHome.set({ heading: { ...heading, key: "recovery.resume_title" } });
    }
  });
  // The latest sessions once the account is read again: after a session it has
  // changed and the rows are drawn again, so each is read once, into its row.
  readAgain().then((home) => {
    if (home) drawSessions();
  });
});

/**
 * Reads the family's account again each time the home shows: a session that
 * just ended may have used a session or started the trial. It is drawn while
 * the page still shows the home, signed in; a sign-in that expired meanwhile
 * goes back to signing in. A failed read keeps what is drawn. True while the
 * home still shows, signed in.
 */
async function readAgain() {
  const visit = homeVisit;
  const stillHere = () => visit === homeVisit && current() === "home" && getAccount().signed_in === true;
  let latest: Account;
  try {
    latest = await call("api/account");
  } catch {
    return stillHere();
  }
  // A slow response, including a signed-out one, only belongs to the visit that asked.
  if (!stillHere()) return false;
  if (latest.signed_in !== true) {
    // Each module forgets what it drew about the family before signing in shows.
    setAccount(latest);
    const land = landing();
    go(land, { replace: true, fresh: true, message: sessionClosed() });
    return false;
  }
  const drawn = (account: Account) => JSON.stringify([account.name, account.plan, account.students]);
  const changed = drawn(latest) !== drawn(getAccount());
  setAccount(latest);
  // Unchanged, the rows stay as they are, and so does the focus in them.
  if (changed) drawHome();
  return true;
}

async function findResumable() {
  const visit = homeVisit;
  const choice = studyChoice;
  resumable = null;
  const named = opened;
  try {
    const answer = await call("api/session/recovery");
    if (visit !== homeVisit || current() !== "home") return;
    if (answer.available) resumable = answer.student_id;
    // Opened at the address of this family's open session: straight to A05 to
    // carry it on, as choosing its student after a reload does (D22).
    if (named && answer.available && answer.session_id === named && choice === studyChoice) study(answer.student_id);
  } catch {
    // A05 asks again when it shows.
  }
  if (!named || visit !== homeVisit) return;
  // Asked once: from here on the page is as at its own address.
  opened = null;
  readdress();
}

/**
 * A student's latest sessions: as the home read them when it has seen one,
 * else asked now; null when they cannot be read.
 */
async function latestOf(id: string): Promise<SessionFacts[] | null> {
  const seen = sessionsOf.get(id);
  if (seen?.length) return seen;
  try {
    return (await call("api/student/sessions", { student_id: id })).sessions ?? null;
  } catch {
    return null;
  }
}

function askFamily(student: Student, proceed: () => void | Promise<void>, fresh = false) {
  beginInterview(student, () => {
    askedAbout.add(student.id);
    return proceed();
  });
  go("family-likes", { replace: fresh, fresh });
}

/** A failed profile read returns just an id and name. Only ask for known empty preferences. */
function needsQuestions(student: Student) {
  return student.interests?.length === 0 && !student.note && !student.sketch &&
    !askedAbout.has(student.id) && student.id !== resumable;
}

export async function startStudy(id: string) {
  const student = getAccount().students?.find(one => one.id === id);
  if (!student || current() !== "home") return;
  const choice = ++studyChoice;
  if (needsQuestions(student)) {
    prepareQuestions();
    const visit = homeVisit;
    await recovery;
    if (choice !== studyChoice || visit !== homeVisit || current() !== "home") return;
    // The home refresh can finish while recovery is being checked.
    const latest = getAccount().students?.find(one => one.id === id);
    if (!latest || !planLine(getAccount().plan).open) return;
    if (needsQuestions(latest)) return askFamily(latest, () => study(id, choice));
  }
  return study(id, choice);
}

/**
 * A session for one of the family's students: what for first, unless the
 * platform keeps no subjects or the student's last session is still open
 * (then A05 offers to carry it on, and asks SE00 only to start another), or
 * it is their session zero: led by Aule, it asks for nothing (AUL-11). A
 * sheet the family came with is still offered on SE00. A first meeting in
 * progress asks for nothing either: the platform takes it up in the next
 * session, whatever that session would be asked for.
 */
async function study(id: string, choice = ++studyChoice, rapport = false) {
  if (choice !== studyChoice) return;
  const student = (getAccount().students ?? []).find((one) => one.id === id);
  if (!student) return;
  chosen = student;
  if (rapport) {
    offeredSheet = null;
    usingSheet = false;
    kind = "";
    request = asked(null);
    return go("a05");
  }
  const sheet = takePractice(student.language);
  offeredSheet = subjectsKept()?.includes(OWN_SUBJECT) ? sheet : null;
  usingSheet = false;
  kind = undefined;
  request = asked(null);
  if (!subjectsKept() || id === resumable) return go("a05");
  if (student.firstMeeting === "in_progress") {
    offeredSheet = null;
    kind = "";
    return go("a05");
  }
  const from = current();
  const zero = !offeredSheet && sessionZero(await latestOf(id));
  // The family can open summaries or make another choice, even for the same student.
  if (chosen !== student || choice !== studyChoice || current() !== from) return;
  if (zero) {
    kind = "";
    return go("a05");
  }
  go("a04");
}

// --- a02 ¿Eres tú? (after A02, deleted from the Figma): the hand-off ---------------------------
//
// The name screen's «Empezar su primera sesión» hands the parent's browser over
// to the child just made. On the device the child confirms the profile on A02
// while the parent's P11 waits; on the web both are here, so one screen does it.

/**
 * Hands the browser over to the student `id` (a02), in the place of the steps
 * that made them, so Back does not make them again; false when the family's
 * account does not have them (yet), and nothing happens.
 */
export function handOff(id: string) {
  rapportHandoff = false;
  handoff = id;
  const student = handoffStudent();
  if (!student) return false;
  askFamily(student, () => go("a02", { replace: true, fresh: true }), true);
  return true;
}

export function confirmHandoff() {
  const student = handoffStudent();
  if (!student) return;
  confirmed = true;
  study(student.id, undefined, rapportHandoff);
  rapportHandoff = false;
}

export function correctHandoff() {
  const student = handoffStudent();
  if (student) edit(student, true);
}

// --- A student's settings ---------------------------------------------------------------

/**
 * Opens Configurar for a student; from a02 (`handingOver`), saving goes back to
 * it. Summaries have their own screen.
 */
function edit(student: Student, handingOver = false) {
  openEditor(student, subjectsKept(), async (saved, rapport) => {
    // Saved or removed: the family's students are read again, then the screen before.
    try {
      setAccount(await call("api/account"));
    } catch {
      return go("home", { message: t("home.account_failed") });
    }
    if (rapport && saved) {
      handoff = saved;
      rapportHandoff = true;
      return go("a02", { replace: true, fresh: true });
    }
    // Removed from the hand-off: there is nobody to hand over to.
    if (handingOver && saved === null) {
      handoff = null;
      return go("home", { replace: true, fresh: true });
    }
    back();
  });
  go("editor");
}

// --- SE00 ¿Qué hacemos hoy? ----------------------------------------------------------------
//
// SE00, its details and A05 speak in the student's language, as a02 does: their
// words are first-steps.js's, and each element is marked with the language.

/** The language of the chosen student's screens: theirs when the page has words in it, else Spanish. */
const chosenLanguage = () => languageOf(chosen?.language);

export function activity() {
  if (!chosen) return null;
  return { id: chosen.id, name: chosen.name, language: chosenLanguage(), kind, sheet: offeredSheet, usingSheet,
    subjects: subjectsKept() ?? [], preferred: chosen.subjects };
}

export function choose(next: string, sheet = false) {
  if (!chosen) return;
  usingSheet = sheet;
  kind = next;
  // «No lo sé»: Aule decides, and the session carries no objective.
  if (!next) {
    request = asked(null);
    return go("a05");
  }
  go("a04-details");
}

// --- SE00 · Detalles (web-only): subject, topic and, for homework and evaluations, the day --

export function submitActivity(subject: string, topic: string, due: string) {
  if (!chosen || !kind) return;
  const objective = objectiveFor(kind, { subject, topic, due });
  request = asked(objective);
  if (request && usingSheet && offeredSheet && objective && matchesPractice(teachingContent, offeredSheet.id, chosenLanguage(), objective)) request.practice = offeredSheet.id;
  go("a05");
}

// --- Signing out --------------------------------------------------------------------------

// What the page drew about the family goes before anything else shows.
onAccount((account) => {
  if (account.signed_in === true) {
    hadAccount = true;
    return;
  }
  // Initial anonymous entry must keep its sheet through onboarding; signing out ends the invitation.
  if (hadAccount) takePractice();
  hadAccount = false;
  offeredSheet = null;
  usingSheet = false;
  chosen = null;
  kind = undefined;
  request = null;
  resumable = null;
  handoff = null;
  rapportHandoff = false;
  confirmed = false;
  opened = null;
  askedAbout.clear();
  sessionsOf.clear();
  homeVisit++;
  familyHome.set(familyHome.initial);
  clearEditor();
});
