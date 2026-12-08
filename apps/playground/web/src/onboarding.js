// Adding a child, as the Figma «Login-Aule» v8 draws it, made shorter (D34):
// the guardian's authorisation (S13), then the name the tutor will use and,
// if the family wants, the grade, on one screen that also starts the first
// session (S16 folded in). The answers are held in this page's memory only,
// never in the browser's storage, and reach the server in one request when
// the name is saved: the server creates the child and then records the
// consents, in that order.
//
// The interview (P05 to P07) is offered on the home after the first session,
// for a child the family already has, and saved to their profile.

import { $, call, gradeName, say } from "./students.js";
import { GRADES, LIKES, interestsFrom } from "./steps.js";
import { getAccount, go, need, onAccount, onShow, setAccount } from "./screens.js";
import { t } from "./i18n.js";
import { consent } from "./consent.ts";
import { watchField } from "./typed.js";

// The interview of a child the family has: { id, name, note, grade, picked, typed }; null otherwise.
let interviewing = null;

need("consent", () => consent.get().permission === "accepted");
need("interview", () => interviewing !== null);

/** Forgets every answer and empties the fields, as on signing out or going back to the family's students. */
function drop() {
  consent.set(consent.initial);
  interviewing = null;
  $("expect").value = "";
  $("likes-more").value = "";
  for (const input of document.querySelectorAll('#likes input[type="checkbox"]')) input.checked = false;
  // What the lines under the fields said was about this child's answers.
  for (const id of ["expect-typed", "likes-more-typed"]) Object.assign($(id), { hidden: true, textContent: "" });
}

onAccount((account) => {
  if (account.signed_in !== true) drop();
});
// Back at the family's students, adding a child or an interview is over: the
// next one starts from empty fields, not from the last one's answers.
onShow("home", drop);

/** The interview fields use the same typed guidance as the name screen. */
const typedWords = (says, values) => t(`typed.${says}`, values);

// --- The interview, from the home: P05, the grade, P06 and P07 (D34) ---------------------

/** What the interview starts from: the student as the account has them, their likes split into P07's options and the rest. */
function interviewOf(student) {
  const interests = student.interests ?? [];
  const picked = LIKES.filter((like) => interests.includes(like.toLowerCase()));
  const typed = interests.filter((interest) => !picked.some((like) => like.toLowerCase() === interest)).join(", ");
  return { id: student.id, name: student.name, note: student.note ?? "", grade: student.grade ?? null, picked, typed };
}

// «Cuéntale a Aule sobre {nombre}», on the home (home.js row).
document.addEventListener("click", (event) => {
  const link = event.target.closest?.("[data-interview]");
  if (!link) return;
  const student = (getAccount().students ?? []).find((one) => one.id === link.dataset.interview);
  if (!student) return;
  interviewing = interviewOf(student);
  go("p05");
});

$("interview-start").addEventListener("click", () => go("p06-grade"));
$("interview-later").addEventListener("click", () => go("home"));

// --- 1 de 3 (web-only): the grade, one tap; the one answer the next session uses ---------

$("grade-options").replaceChildren(
  ...GRADES.map((grade) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "option";
    button.dataset.grade = grade;
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => {
      interviewing.grade = grade;
      go("p06");
    });
    return button;
  }),
);

// The grade the family chose on the name screen shows chosen; each is named in the page's language.
onShow("p06-grade", () => {
  for (const button of $("grade-options").children) {
    button.textContent = gradeName(button.dataset.grade);
    button.setAttribute("aria-pressed", String(button.dataset.grade === interviewing?.grade));
  }
});

// Skipping leaves the grade as it was.
$("grade-skip").addEventListener("click", () => go("p06"));

// --- P06 · expectativas (2 de 3): the note the tutor reads ----------------------------

onShow("p06", () => {
  $("expect").value = interviewing?.note ?? "";
});

const expectNote = watchField($("expect"), $("expect-typed"), typedWords);

$("expect-form").addEventListener("submit", (event) => {
  event.preventDefault();
  interviewing.note = expectNote().slice(0, 200);
  go("p07");
});

// Skipping leaves the note as it was.
$("expect-skip").addEventListener("click", () => go("p07"));

// --- P07 · gustos (3 de 3): what the tutor builds its examples from ----------------------

$("likes").append(
  ...LIKES.map((like) => {
    const label = document.createElement("label");
    label.className = "pick";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "likes";
    input.value = like;
    const face = document.createElement("span");
    face.className = "option";
    label.append(input, face);
    return label;
  }),
);

// Each option is named in the page's language; what is saved for it is the same in all (words/es.js `like`).
onShow("p07", () => {
  for (const input of document.querySelectorAll('#likes input[type="checkbox"]')) {
    input.nextElementSibling.textContent = t(`like.${input.value.toLowerCase()}`);
    input.checked = interviewing?.picked.includes(input.value) ?? false;
  }
  $("likes-more").value = interviewing?.typed ?? "";
});

const likesMore = watchField($("likes-more"), $("likes-more-typed"), typedWords);

$("likes-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const picked = [...document.querySelectorAll('#likes input[type="checkbox"]:checked')].map((input) => input.value);
  const typed = likesMore();
  const liked = interestsFrom(picked, typed);
  if (liked.error === "too_many") return say(t("common.too_many_likes"));
  if (liked.error === "too_long") return say(t("interview.like_too_long"));
  Object.assign(interviewing, { picked, typed });
  await saveInterview(liked.interests);
});

/**
 * Saves the interview to the student's profile: their note, grade and likes.
 * Everything else is sent as the platform has it now, read first, the
 * consents above all: a flag left out would be read as a «no» (src/students.ts
 * profileFrom).
 */
async function saveInterview(interests) {
  const { id, name, note, grade } = interviewing;
  say("");
  try {
    const student = await call("api/student/read", { student_id: id });
    await call("api/student/save", {
      student_id: id,
      name: student.name,
      grade,
      language: student.language,
      interests,
      tone: student.tone,
      note,
      ...(student.subjects ? { subjects: student.subjects } : {}),
      remembers: student.remembers,
      keeps_transcripts: student.keepsTranscripts,
      relationship: student.relationship,
    });
  } catch {
    return say(t("common.save_failed"));
  }
  // The home reads the account again as it shows; this only spares it a stale moment.
  const account = await call("api/account").catch(() => null);
  if (account?.signed_in) setAccount(account);
  go("home", { message: t("interview.thanks", { name }), tone: "info" });
}
