// A signed-in family: its students (the home, built from v8's Fila/Alumno
// 161:2110 and Acción/Pequeña 161:2104), a student's settings, the first
// session of a child just made (FIGMA.md D72), and what a session is for, asked the way the device asks it (SE00 ¿Qué hacemos hoy? · Aparato
// 974:818). The session itself is app.js's; this builds the request it is
// asked with, and says whether it is the student's first run.

import type { Account, Student } from "./account.ts";
import type { Experiment, SessionFacts } from "./contracts/student.ts";
import type { TeachingResource } from "./teaching-resources.ts";
import { SUBJECTS, call, clearEditor, gradeName, editingStudent, openEditor, say, sessionClosed } from "./students.ts";
import { OWN_SUBJECT, canStart, objectiveFor, sessionZero, startOf } from "./steps.ts";
import { back, current, getAccount, go, landing, need, onAccount, onHide, onShow, readdress, sessionNamed, setAccount } from "./screens.ts";
import { languageOf } from "./first-steps.ts";
import { familyHome } from "./screens/FamilyHome/state.ts";
import { homeHeading } from "./screens/FamilyHome/heading.ts";
import { openSummaries } from "./reviews.ts";
import teachingContent from "./teaching-content.js";
import { linkedPractice, matchesPractice } from "./practice-intent.ts";
import { t } from "./i18n.ts";
import { startExam } from "./exam.ts";
import { exam } from "./screens/Exam/state.ts";
import { askVoice, beginInterview } from "./interview.ts";
import { prepareQuestions } from "./question-voice.ts";

export { gradeName, edit, openSummaries };

// The student a session is for, and what for: undefined until a tile is
// chosen, "" when it is left to Aule, else the kind.
let chosen: Student | null = null;
let kind: string | undefined;
type SessionRequest = {
  experiment?: Experiment;
  exam_question?: { exam: string; question: number };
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
// How long a tap on a student waits for that answer and for their sessions, both together. Past it A05 finds
// the open session by itself, and asks for no face (hasStudied).
const START_WAIT_MS = 5000;
// A family can decline all choices. Remember that decision only for this visit.
const askedAbout = new Set<string>();
// Whether a first session was started in this visit, for a child just made or
// whose rapport starts again (firstSession). Page memory only.
let confirmed = false;
// The session the page's address named as it loaded (FIGMA.md D41), until the
// home has asked whether this family can carry it on; null then, or with none.
let opened = sessionNamed(location.pathname);
// Opened at such an address, the page asks as it loads, while its account is still being read.
let askedAtLoad = opened ? call("api/session/recovery") : null;
askedAtLoad?.catch(() => {}); // What a failure means is findResumable's to say.
// The open session found that way, for A05 to offer as soon as it shows (foundAtLoad).
let found: { session_id: string; student_id: string } | null = null;

/** The session the home is asking about for the page's address, or null; meanwhile the address stays. */
export function openedSession() {
  return opened;
}

/**
 * The student's session a reload left open, once: this page has started none of its own yet that
 * could still be closing. From then on, or for another student, A05 asks before it offers one.
 */
export function foundAtLoad(student: string | undefined) {
  const offer = found?.student_id === student ? found : null;
  found = null;
  return offer ?? undefined;
}

need("student", () => chosen !== null);
need("objective", () => chosen !== null && Boolean(kind));
need("editing", () => editingStudent() !== null);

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
 * coach of the talk button show: a first session started in this visit
 * (firstSession), or no session of the family's trial has counted yet, or,
 * before the card's free days, the student's diagnosis has not started.
 * Held in this page's memory only; the home and signing out forget it. Never an
 * experiment: those words promise the family a summary, and it writes none.
 */
export function firstRun() {
  if (request?.experiment) return false;
  const plan = getAccount().plan;
  return confirmed || (plan?.plan === "trial" && !plan.used)
    || (plan?.plan === "diagnosis" && chosen?.firstMeeting === "not_started");
}

function asked(objective: ReturnType<typeof objectiveFor>): SessionRequest | null {
  if (!chosen) return null;
  return { student_id: chosen.id, language: chosen.language ?? "es", ...(objective ? { objective } : {}) };
}

// --- The home: who studies today --------------------------------------------------------

// Each student's latest sessions as last read, by the student's id: the facts,
// kept to say them again in a language just picked without asking again.
const sessionsOf = new Map<string, SessionFacts[]>();
// The reads of them still out: a tap waits for the home's instead of asking again.
const reading = new Map<string, Promise<SessionFacts[] | null>>();
// Who had a session begin that the list may lack, since it holds only those that ended: one on this page, one
// left open, or a first meeting cut short.
const began = new Set<string>();

/**
 * Whether A05 takes the student as one who comes back: they chose Aule's face then (FIGMA.md D77). Only a
 * list that was read and is empty says they are new; one that could not be read is no reason to ask again.
 */
export function hasStudied(id: string) {
  return began.has(id) || sessionsOf.get(id)?.length !== 0;
}

/**
 * Reads a student's latest sessions, or joins the read still out, and keeps them whatever screen shows when
 * they come; null when they cannot be read.
 */
function readSessions(id: string): Promise<SessionFacts[] | null> {
  const out = reading.get(id);
  if (out) return out;
  const read: Promise<SessionFacts[] | null> = call("api/student/sessions", { student_id: id }).catch(() => null).then((answer) => {
    const sessions = answer?.sessions ?? null;
    if (reading.get(id) === read) {
      reading.delete(id);
      if (sessions) sessionsOf.set(id, sessions);
    }
    return sessions;
  });
  reading.set(id, read);
  return read;
}

onShow("session", () => {
  if (chosen) began.add(chosen.id);
});

/**
 * Each student's latest sessions under their row (D35): when, how long, what
 * for, the exercises, the breaks and an unusual ending, never what was said;
 * and «Ver resúmenes» to a separate screen with an empty state while the
 * review has written none yet (D43). The facts are asked for a few at a time, and
 * drawn while the home still shows that row; a read that fails leaves the row
 * as it is.
 */
let homeVisit = 0;
// A tap can wait for recovery, an interview or recent sessions. A later tap wins at every step.
let studyChoice = 0;
// What that tap waits for: its limit, and the student's latest sessions, null when they cannot be read by then.
let limit: Promise<null>;
let past: Promise<SessionFacts[] | null>;

function drawSessions() {
  const visit = homeVisit;
  // A few at a time, in the order of the rows: an account can hold hundreds of students.
  const queue = (getAccount().students ?? []).values();
  const read = async () => {
    for (const student of queue) {
      const sessions = await readSessions(student.id);
      if (visit !== homeVisit || current() !== "home") return;
      if (!sessions) continue;
      familyHome.set({ sessions: new Map(sessionsOf) });
    }
  };
  for (let reader = 0; reader < 4; reader++) void read();
}

onHide("home", () => {
  homeVisit++;
  // A different destination supersedes the session link we were checking.
  opened = null;
});

function drawHome() {
  const account = getAccount();
  if (account.signed_in !== true) return;
  familyHome.set({ signedIn: true, name: account.name ?? "", plan: account.plan, students: account.students ?? [], team: account.team === true, sessions: new Map(sessionsOf) });
}

onShow("home", () => {
  const visit = ++homeVisit;
  chosen = null;
  offeredSheet = null;
  usingSheet = false;
  kind = undefined;
  request = null;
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
 * just ended may have used a session or started the trial. It is drawn (onAccount)
 * while the page still shows the home, signed in; a sign-in that expired meanwhile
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
  setAccount(latest);
  return true;
}

async function findResumable() {
  const visit = homeVisit;
  const choice = studyChoice;
  resumable = null;
  const named = opened;
  const asked = askedAtLoad ?? call("api/session/recovery");
  askedAtLoad = null;
  try {
    const answer = await asked;
    if (visit !== homeVisit || current() !== "home") return;
    if (answer.available) resumable = answer.student_id;
    if (answer.available && named) found = answer;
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
 * else asked now, since «none» may have changed on another device; null when
 * they cannot be read.
 */
async function latestOf(id: string): Promise<SessionFacts[] | null> {
  const seen = sessionsOf.get(id);
  if (seen?.length) return seen;
  const read = readSessions(id);
  sessionsOf.delete(id);
  return read;
}

/** Says that a start waits, in sight of a tap far down the page; the next screen clears the line. */
function sayWait() {
  say(t("opening.wait"), "info");
  document.getElementById("message")?.scrollIntoView({ block: "nearest" });
}

/** A start for a student: the latest one wins. It asks for their sessions at once, whatever else it waits for first. */
function begin(id: string) {
  limit = new Promise((resolve) => setTimeout(resolve, START_WAIT_MS, null));
  past = Promise.race([latestOf(id), limit]);
  return ++studyChoice;
}

/**
 * To A05 for the chosen student, once it is known whether they had a session: a tap can come before the
 * home has read it, and A05 asks who had one for no face (hasStudied).
 */
async function toLobby(student: Student) {
  const choice = studyChoice, from = current();
  if (student.id === resumable || student.firstMeeting === "in_progress") began.add(student.id);
  if (!began.has(student.id)) {
    sayWait();
    await past;
    if (chosen !== student || choice !== studyChoice || current() !== from) return;
  }
  go("a05");
}

function askFamily(student: Student, proceed: () => void | Promise<void>, fresh = false) {
  beginInterview(student, () => {
    askedAbout.add(student.id);
    return proceed();
  });
  void askVoice();
  go("family-about", { replace: fresh, fresh });
}

/** A failed profile read returns just an id and name. Only ask for known empty preferences. */
function needsQuestions(student: Student) {
  return student.interests?.length === 0 && !student.note && !student.sketch && !student.told &&
    !askedAbout.has(student.id) && student.id !== resumable;
}

export async function startStudy(id: string) {
  const student = getAccount().students?.find(one => one.id === id);
  // From the student's card, or from today's class on the schedule.
  const from = current();
  if (!student || (from !== "home" && from !== "schedule") || !canStart(getAccount().plan, student)) return;
  const choice = begin(id);
  const visit = homeVisit;
  if (needsQuestions(student)) prepareQuestions();
  // Whether a reload left their session open comes first: they go back to it, asked nothing.
  sayWait();
  await Promise.race([recovery, limit]);
  if (choice !== studyChoice || visit !== homeVisit || current() !== from) return;
  // The home refresh can finish while recovery is being checked.
  const latest = getAccount().students?.find(one => one.id === id);
  if (!latest || !canStart(getAccount().plan, latest)) return say("");
  if (needsQuestions(latest)) return askFamily(latest, () => study(id, choice));
  return study(id, choice);
}

/**
 * A session for one of the family's students: what for first, unless the
 * platform keeps no subjects or the student's last session is still open
 * (then A05 offers to carry it on, and asks SE00 only to start another), or
 * it is their session zero: led by Aule, it asks for nothing (AUL-11). A
 * sheet the family came with is still offered on SE00. A first meeting in
 * progress asks for nothing either: the platform takes it up in the next
 * session, whatever that session would be asked for. Nor does one not started
 * while the plan allows only the free diagnosis: that is what starts.
 */
async function study(id: string, choice = begin(id), rapport = false) {
  if (choice !== studyChoice) return;
  const student = (getAccount().students ?? []).find((one) => one.id === id);
  if (!student) return;
  chosen = student;
  if (rapport) {
    offeredSheet = null;
    usingSheet = false;
    kind = "";
    request = asked(null);
    return toLobby(student);
  }
  const sheet = takePractice(student.language);
  offeredSheet = subjectsKept()?.includes(OWN_SUBJECT) ? sheet : null;
  usingSheet = false;
  kind = undefined;
  request = asked(null);
  if (!subjectsKept() || id === resumable) return toLobby(student);
  if (student.firstMeeting === "in_progress"
    || (student.firstMeeting === "not_started" && startOf(getAccount().plan, student) === "diagnosis")) {
    offeredSheet = null;
    kind = "";
    return toLobby(student);
  }
  const from = current();
  sayWait();
  const zero = !offeredSheet && sessionZero(await past);
  // The family can open summaries or make another choice, even for the same student.
  if (chosen !== student || choice !== studyChoice || current() !== from) return;
  if (zero) {
    kind = "";
    return go("a05");
  }
  go("a04");
}

/** Straight to A05, with nothing asked of what the session is for. An open session is offered there first, as ever. */
function straightTo(student: Student, next: SessionRequest) {
  begin(student.id);
  chosen = student;
  offeredSheet = null;
  usingSheet = false;
  kind = "";
  request = next;
  void toLobby(student);
}

/** One of the team's experiments with a student of theirs. */
export function startExperiment(id: string, experiment: Experiment) {
  const student = getAccount().students?.find(one => one.id === id);
  if (student && current() === "home") straightTo(student, { student_id: student.id, language: "es", experiment });
}

/**
 * A class of the student's plan (FIGMA.md D97). It is asked for nothing, and the platform goes on
 * with the plan's next topic: there is nothing for SE00 to ask.
 */
export function startPlanned() {
  const student = getAccount().students?.find(one => one.id === exam.get().student?.id);
  if (student && current() === "plan" && canStart(getAccount().plan, student)) {
    straightTo(student, { student_id: student.id, language: student.language ?? "es" });
  }
}

/** A session that goes over the question the student's diagnosis chose (exam.ts). */
export function reviewExam() {
  const { student: who, result } = exam.get();
  const student = getAccount().students?.find(one => one.id === who?.id);
  if (!student || !result?.review || !["exam-result", "plan"].includes(current() ?? "")) return;
  straightTo(student, { student_id: student.id, language: student.language ?? "es", exam_question: { exam: result.id, question: result.review } });
}

// --- A first session, straight from the steps that made the student -----------------------
//
// On the device the parent passes it to the child, who confirms the profile
// (A02). On the web the parent is right there, so nothing is handed over: the
// student's next screen comes straight after the steps that made them (D72).

/**
 * The student `id` as the account has them, reading the account once more when
 * it does not have them yet (a student made or saved a moment ago); undefined
 * when that read fails or still lacks them.
 */
async function studentNamed(id: string) {
  const known = (getAccount().students ?? []).find((one) => one.id === id);
  if (known) return known;
  try {
    setAccount(await call("api/account"));
  } catch {
    return undefined;
  }
  return (getAccount().students ?? []).find((one) => one.id === id);
}

/**
 * A child just made: the family's questions, in the place of the steps that
 * made them so Back does not make them again, then their first session. A
 * student the account cannot be read with goes to the home with the account's
 * error, where «Empezar» tries again.
 */
export async function startFirst(id: string) {
  const from = current();
  const student = await studentNamed(id);
  if (current() !== from) return;
  if (!student) return go("home", { replace: true, fresh: true, message: t("home.account_failed") });
  askFamily(student, () => firstSession(id), true);
}

/**
 * The first session of a child just made, or of one whose rapport starts
 * again, as a first run: straight to their next screen. Never a dead end: when
 * the student cannot be read, or nothing moved on, the home says so, and its
 * «Empezar» tries again.
 */
async function firstSession(id: string, rapport = false) {
  const from = current();
  const student = await studentNamed(id);
  if (current() !== from) return;
  const failed = () => go("home", { replace: true, fresh: true, message: t("home.account_failed") });
  if (!student) return failed();
  // Where the diagnosis is an exam, it is what they do first.
  if (student.exam?.due && !rapport) return startExam(student);
  confirmed = true;
  const choice = begin(student.id);
  await study(student.id, choice, rapport);
  if (choice === studyChoice && current() === from) failed();
}

// --- A student's settings ---------------------------------------------------------------

/** Opens Configurar for a student. Summaries have their own screen. */
function edit(student: Student) {
  openEditor(student, subjectsKept(), async (saved, rapport) => {
    // Saved or removed: the family's students are read again, then the screen before.
    try {
      setAccount(await call("api/account"));
    } catch {
      return go("home", { message: t("home.account_failed") });
    }
    if (rapport && saved) return firstSession(saved, true);
    back();
  });
  go("editor");
}

// --- SE00 ¿Qué hacemos hoy? ----------------------------------------------------------------
//
// SE00, its details and A05 speak in the student's language: their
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
    return toLobby(chosen);
  }
  go("a04-details");
}

// --- SE00 · Detalles (web-only): subject, topic and, for homework and evaluations, the day --

export function submitActivity(subject: string, topic: string, due: string) {
  if (!chosen || !kind) return;
  const objective = objectiveFor(kind, { subject, topic, due });
  request = asked(objective);
  if (request && usingSheet && offeredSheet && objective && matchesPractice(teachingContent, offeredSheet.id, chosenLanguage(), objective)) request.practice = offeredSheet.id;
  void toLobby(chosen);
}

// --- Signing out --------------------------------------------------------------------------

// What the page drew about the family goes before anything else shows.
onAccount((account) => {
  if (account.signed_in === true) {
    hadAccount = true;
    // Read again here, or changed by what a screen before this one had sent (days.ts).
    if (current() === "home") drawHome();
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
  confirmed = false;
  opened = null;
  askedAtLoad = null;
  found = null;
  askedAbout.clear();
  sessionsOf.clear();
  reading.clear();
  began.clear();
  homeVisit++;
  familyHome.set(familyHome.initial);
  clearEditor();
});
