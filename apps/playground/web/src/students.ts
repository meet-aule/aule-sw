// A family's students: the words for what can be chosen, and the editor where
// a guardian says who a student is for Aule and what is kept about them.
// Nothing is saved until the guardian presses the button. A new student is
// made by the onboarding (onboarding.js), never here: the editor is for the
// students a family already has.

import type { Student } from "./account.ts";
import { IMPROVEMENT_POLICY, INTERESTS, MAX_INTERESTS, TONES, type MethodChoices, type Known } from "./contracts/student.ts";
import { count, locale, t } from "./i18n.ts";
import { reopenInterview } from "./interview.ts";
import { getAccount, go } from "./screens.ts";
import { NAME_MIN, NICKNAME_MAX, clean, watchField } from "./typed.ts";

// These IDs refer to the controls in the prerendered playground.
export function $(id: "student-note"): HTMLTextAreaElement;
export function $(id: "student-grade" | "student-language" | "student-relationship"): HTMLSelectElement;
export function $(id: "student-name" | "interest-new" | "student-remembers" | "student-transcripts" | "student-improve" | "billing-consent" | "billing-way-card" | "billing-way-month"): HTMLInputElement;
export function $(id: "save-student" | "billing-subscribe"): HTMLButtonElement;
export function $(id: "billing-plans" | "billing-ways"): HTMLFieldSetElement;
export function $(id: "billing-card"): HTMLTemplateElement;
export function $(id: string): HTMLElement;
export function $(id: string): HTMLElement {
  return document.getElementById(id)!;
}

// What can be chosen, by the platform's codes. Their names are the page's
// words, in its language (words/es.js `grade`, `subject`, `relationship`, `tone`).
export const SUBJECTS = ["matematica", "comunicacion", "ciencia", "personal_social", "ingles"];

/** A grade's name in the page's language. */
export const gradeName = (grade: string) => t(`grade.${grade}`);

/** An interest as the page shows it: one it offers, in the page's language; a family's own, as they wrote it. */
const interestName = (interest: string) => t(`interest.${interest}`) || interest;

export { call, say } from "./api.ts";
import { call, say } from "./api.ts";

/** What the entry says to a family whose session ended while a screen of theirs was open, in the page's language. */
export function sessionClosed() {
  return t("common.session_closed");
}

/**
 * What the page says when the platform did not keep a name it was sent, in the
 * page's language: a name it would not say to a child, a name that does not
 * fit (typed.js), or that saving failed. Never the platform's own words.
 */
export function nameAnswer(code: string) {
  if (code === "name_refused") return t("child.name_refused");
  if (code === "name_invalid") return t("typed.name_invalid", { min: NAME_MIN, max: NICKNAME_MAX });
  return t("common.save_failed");
}

/** A choice drawn as a chip: a checkbox or a radio the person presses by its label. */
export function chip(type: "checkbox" | "radio", name: string, value: string, text: string, checked: boolean) {
  const label = document.createElement("label");
  label.className = "chip";
  const input = document.createElement("input");
  input.type = type;
  input.name = name;
  input.value = value;
  input.checked = checked;
  const face = document.createElement("span");
  face.textContent = text;
  label.append(input, face);
  return label;
}

const checked = (name: string) =>
  [...document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)].map((input) => input.value);

let editing: Student | null = null;
let done: (id: string | null, rapport?: boolean) => void = () => {};

/** The student the editor is open for, or null. */
export function editingStudent() {
  return editing;
}

let knownRequest = 0;
let refreshMemoryPage: ((message: string) => Promise<void>) | null = null;

// The cursor stack holds ordering positions only. Each visit reads current rows
// so that deleting an observation also picks up any changes to its group.
async function showKnown(student: Student, before: string | null = null, previous: (string | null)[] = [], notice = ""): Promise<void> {
  const request = ++knownRequest;
  const current = () => editing === student && knownRequest === request;
  refreshMemoryPage = (message) => showKnown(student, before, previous, message);
  const move = (cursor: string | null, history: (string | null)[]) => {
    $("known-title").focus();
    return showKnown(student, cursor, history);
  };
  $("known-title").textContent = t("editor.known_title", { name: student.name });
  $("known").hidden = false;
  $("memories").replaceChildren();
  $("memory-status").textContent = notice;
  for (const id of ["memory-older", "memory-newer", "memory-retry"]) {
    $(id).hidden = true;
    $(id).onclick = null;
  }
  const newer = () => move(previous[previous.length - 1], previous.slice(0, -1));
  if (previous.length) {
    $("memory-newer").hidden = false;
    $("memory-newer").onclick = newer;
  }
  let known: Pick<Known, "memories" | "memoryNext"> | undefined;
  if (!before) {
    $("progress-known").textContent = "";
    let details: Known | undefined;
    try {
      details = await call("api/student/known", { student_id: student.id });
    } catch {
      // Summaries or progress may be unavailable while memory management still works.
    }
    if (!current()) return;
    if (details) {
      known = details;
      const worked = details.mastered + details.practising;
      let progress = worked ? count("editor.mastered", details.mastered, { practising: details.practising }) : t("editor.no_exercises");
      if (details.next.length) progress += ` ${t("editor.coming", { skills: details.next.join(", ") })}`;
      $("progress-known").textContent = progress;
    }
  }
  if (!known) {
    try {
      known = await call("api/student/memories", { student_id: student.id, ...(before ? { before } : {}) });
    } catch {
      if (!current()) return;
      $("memory-status").textContent = [notice, t("editor.memories_failed")].filter(Boolean).join(" ");
      $("memory-retry").hidden = false;
      $("memory-retry").onclick = () => showKnown(student, before, previous, notice);
      return;
    }
  }
  if (!current() || !known) return;
  if (!known.memories.length && previous.length) {
    return showKnown(student, previous[previous.length - 1], previous.slice(0, -1), notice);
  }
  const older = known.memoryNext;
  if (older) {
    $("memory-older").hidden = false;
    $("memory-older").onclick = () => move(older, [...previous, before]);
  }
  const groups = new Map<string, HTMLLIElement>();
  for (const memory of known.memories) {
    const item = document.createElement("li");
    const forget = document.createElement("button");
    forget.type = "button";
    forget.className = "small";
    forget.textContent = t("editor.forget");
    forget.addEventListener("click", async () => {
      forget.disabled = true;
      try {
        await call("api/student/forget", { student_id: student.id, memory_id: memory.id });
        // Another removal or a page change may have completed in the meantime.
        if (editing === student) await refreshMemoryPage?.(t("editor.forgotten"));
      } catch {
        if (current()) {
          forget.disabled = false;
          say(t("editor.forget_failed"));
        }
      }
    });
    const text = document.createElement("span");
    text.textContent = memory.text;
    item.append(text, forget);
    const root = memory.relatedTo && groups.get(memory.relatedTo);
    if (root) {
      let list = root.querySelector<HTMLUListElement>("details ul");
      if (!list) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = t("editor.related_memories");
        list = document.createElement("ul");
        details.append(summary, list);
        root.append(details);
      }
      list.append(item);
    } else {
      groups.set(memory.id, item);
      $("memories").append(item);
    }
  }
  if (!known.memories.length) {
    const none = document.createElement("li");
    none.className = "none";
    none.textContent = t("editor.no_memories", { name: student.name });
    $("memories").append(none);
  }
}

/**
 * What a family can say of how a student's school teaches (FIGMA.md D54): for
 * each subject the platform has methods for, the methods to choose from, as
 * the account read them (api/account `school_methods`). None when it has none.
 */
function methodsOffered() {
  const offered = getAccount().school_methods;
  return Array.isArray(offered) ? offered.filter((one) => one?.subject && Array.isArray(one.methods) && one.methods.length) : [];
}

/**
 * The field that asks how the student's school teaches one subject: a list of
 * the platform's methods, by name, with «No lo sé» first and chosen unless the
 * family chose one before, and under it the line that describes the method
 * chosen. A list and never a box to write in: what is kept is a method of the
 * list, and the school's name is not asked.
 */
function methodField(offered: MethodChoices, chosen?: string) {
  const field = document.createElement("div");
  field.className = "field";
  const select = document.createElement("select");
  select.id = `student-method-${offered.subject}`;
  select.name = "school-method";
  select.dataset.subject = offered.subject;
  const label = document.createElement("label");
  label.htmlFor = select.id;
  const subject = t(`subject.${offered.family_subject}`) || offered.family_subject || offered.subject;
  label.textContent = t("editor.school_method", { subject });
  const help = document.createElement("p");
  help.className = "small-help";
  help.id = `${select.id}-help`;
  select.setAttribute("aria-describedby", help.id);
  select.replaceChildren(
    new Option(t("editor.school_method_unknown"), ""),
    ...offered.methods.map((method) => new Option(method.name, method.id)),
  );
  select.value = offered.methods.some((method) => method.id === chosen) ? chosen ?? "" : "";
  const explain = () => {
    const method = offered.methods.find((one) => one.id === select.value);
    help.textContent = method?.for_families || t("editor.school_method_help");
  };
  select.addEventListener("change", explain);
  explain();
  field.append(label, select, help);
  return field;
}

/** What the family chose in the lists: each subject's method, and nothing for «No lo sé»; null when none is chosen. */
function methodsChosen() {
  const chosen: Record<string, string> = {};
  for (const select of document.querySelectorAll<HTMLSelectElement>('select[name="school-method"]')) {
    if (select.value && select.dataset.subject) chosen[select.dataset.subject] = select.value;
  }
  return Object.keys(chosen).length ? chosen : null;
}

function fill(student: Student, subjects: string[] | null) {
  $("editor-title").textContent = t("editor.title", { name: student.name });
  // Each student opens with the parts folded, whatever was open for the last one.
  for (const part of document.querySelectorAll<HTMLDetailsElement>(".editor-part")) part.open = false;
  $("student-name").value = student.name ?? "";
  // The lines under the boxes speak of what is typed in them, from here on.
  for (const id of ["student-name-typed", "student-note-typed", "interest-new-typed"]) Object.assign($(id), { hidden: true, textContent: "" });
  $("student-name").setAttribute("aria-invalid", "false");
  $("student-grade").value = student.grade ?? "";
  $("relationship-label").textContent = t("editor.relationship", { name: student.name });
  $("student-relationship").value = student.relationship ?? "";
  $("subjects-field").hidden = !subjects;
  $("student-subjects").replaceChildren(
    ...(subjects ?? []).map((value) =>
      chip("checkbox", "subjects", value, t(`subject.${value}`), student.subjects?.some((subject) => subject === value) ?? false),
    ),
  );
  const methods = methodsOffered();
  $("student-methods").replaceChildren(...methods.map((offered) => methodField(offered, student.schoolMethods?.[offered.subject])));
  $("student-methods").hidden = methods.length === 0;
  // The student's own come first and keep their order: the first ones are
  // what the tutor reaches for.
  const liked = student.interests ?? [];
  $("student-interests").replaceChildren(
    ...[...new Set([...liked, ...INTERESTS])].map((interest) =>
      chip("checkbox", "interests", interest, interestName(interest), liked.includes(interest)),
    ),
  );
  $("interest-new").value = "";
  $("student-tone").replaceChildren(
    ...TONES.map((value) => {
      const label = chip("radio", "tone", value, "", (student.tone ?? "calido") === value);
      label.className = "tone";
      const strong = document.createElement("b");
      strong.textContent = t(`tone.${value}`);
      label.lastElementChild!.append(strong, ` ${t(`tone.${value}_about`)}`);
      return label;
    }),
  );
  $("student-note").value = student.note ?? "";
  $("student-language").value = student.language ?? "es";
  // Ticked only where the family said yes: a choice never made is shown as not made.
  $("student-remembers").checked = student.remembers === true;
  $("student-transcripts").checked = student.keepsTranscripts === true;
  $("known").hidden = true;
}

/**
 * Fills the editor for one of the family's students. `subjects` are the ones
 * that can be kept for a student, null when none can. `finished` is told the
 * id of the student that was saved, or null when the student was removed;
 * going back (the screen's «← Atrás») changes nothing and tells nobody.
 */
export function openEditor(student: Student, subjects: string[] | null, finished: typeof done) {
  editing = student;
  done = finished;
  fill(student, subjects);
  showKnown(student);
  void showImprove(student);
}

// The answer on improving Aule as the platform has it; null while it could not be read, and then it is not offered.
let improves: boolean | null = null;

async function showImprove(student: Student) {
  improves = null;
  $("student-improve-row").hidden = true;
  $("student-improve").checked = false;
  const answer = await call("api/student/improvement", { student_id: student.id }).catch(() => null);
  if (editing !== student || typeof answer?.granted !== "boolean") return;
  improves = answer.granted;
  $("student-improve").checked = answer.granted;
  $("student-improve-row").hidden = false;
}

/** Forgets the student being edited and empties the editor, as on signing out. */
export function clearEditor() {
  editing = null;
  refreshMemoryPage = null;
  done = () => {};
  $("editor-title").textContent = "";
  // The question names the student («¿Qué eres de …?»), and the two lists hold
  // the student's grade and what the guardian is to them.
  $("relationship-label").textContent = "";
  for (const field of [$("student-name"), $("student-note"), $("interest-new")]) field.value = "";
  for (const id of ["student-name-typed", "student-note-typed", "interest-new-typed"]) Object.assign($(id), { hidden: true, textContent: "" });
  for (const id of ["student-subjects", "student-interests", "student-tone", "memories"]) {
    $(id).replaceChildren();
  }
  $("student-grade").value = "";
  $("student-relationship").value = "";
  $("student-methods").replaceChildren();
  $("student-methods").hidden = true;
  $("student-language").value = "es";
  $("student-remembers").checked = false;
  $("student-transcripts").checked = false;
  $("student-improve").checked = false;
  $("student-improve-row").hidden = true;
  improves = null;
  for (const id of ["memory-older", "memory-newer", "memory-retry"]) $(id).onclick = null;
  $("memory-status").textContent = "";
  $("known-title").textContent = "";
  $("progress-known").textContent = "";
  $("known").hidden = true;
}

function close(result: string | null, rapport = false) {
  const finished = done;
  editing = null;
  refreshMemoryPage = null;
  done = () => {};
  finished(result, rapport);
}

/** The words for what a line under a field says (typed.js `advice`), in the page's language. */
const typedWords = (says: string, values: Record<string, unknown>) => t(`typed.${says}`, values);

// As the guardian types, the line under each box says what will be kept, and
// under the name what a name may have; the form is not saved until it fits.
const studentName = watchField($("student-name"), $("student-name-typed"), typedWords, { asName: true });
const studentNote = watchField($("student-note"), $("student-note-typed"), typedWords);
watchField($("interest-new"), $("interest-new-typed"), typedWords);

$("interest-add").addEventListener("click", () => {
  const interest = clean($("interest-new").value).toLowerCase();
  Object.assign($("interest-new-typed"), { hidden: true, textContent: "" });
  if (!interest) return;
  // One the page already offers, by what is saved for it or by the name it shows in the page's language.
  const there = [...document.querySelectorAll<HTMLInputElement>('input[name="interests"]')].find(
    (input) => input.value.toLowerCase() === interest || interestName(input.value).toLowerCase() === interest,
  );
  if (there) there.checked = true;
  else $("student-interests").append(chip("checkbox", "interests", interest, interest, true));
  $("interest-new").value = "";
});

// Enter in the box adds the interest; it does not save the whole form.
$("interest-new").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  $("interest-add").click();
});

export async function saveStudent(event: Event) {
  event.preventDefault();
  const student = editing;
  if (!student || $("save-student").disabled) return;
  say("");
  const interests = checked("interests");
  if (interests.length > MAX_INTERESTS) return say(t("common.too_many_likes"));
  const name = studentName();
  // A name that does not fit is said under it, and the field has the focus.
  if (name === null) return;
  if (!name) return say(t("editor.name_needed"));
  const grade = $("student-grade");
  if (!grade.checkValidity()) return grade.focus();
  const profile = {
    name,
    grade: grade.value,
    language: $("student-language").value,
    interests,
    tone: checked("tone")[0] ?? "calido",
    note: studentNote(),
    ...($("subjects-field").hidden ? {} : { subjects: checked("subjects") }),
    // Sent only where the lists show: a page that offers none leaves the family's choice as it is.
    ...($("student-methods").hidden ? {} : { school_methods: methodsChosen() }),
    remembers: $("student-remembers").checked,
    keeps_transcripts: $("student-transcripts").checked,
    relationship: $("student-relationship").value || null,
  };
  const improve = $("student-improve").checked;
  const improvement = improves !== null && improve !== improves
    ? { granted: improve, policy_version: IMPROVEMENT_POLICY, locale: locale() }
    : null;
  $("save-student").disabled = true;
  try {
    const saved = await call("api/student/save", { student_id: student.id, ...profile });
    if (improvement) await call("api/student/improvement", { student_id: student.id, improvement });
    if (editing === student) close(saved.id);
  } catch (error) {
    if (editing === student) say(nameAnswer(error instanceof Error ? error.message : ""));
  } finally {
    $("save-student").disabled = false;
  }
}

/** What the family told Aule, on the questions' own screens; saving it comes back to the family's students. */
export async function openTold() {
  const student = editing;
  if (!student) return;
  say("");
  try {
    await reopenInterview(student, () => go("home"));
    if (editing === student) go("family-about");
  } catch {
    if (editing === student) say(t("common.save_failed"));
  }
}

export async function restartRapport(forget: boolean) {
  const student = editing;
  if (!student || $("save-student").disabled || $("restart-rapport").hasAttribute("disabled")) return;
  if (forget && !window.confirm(t("editor.rapport_confirm", { name: student.name }))) return;
  const buttons = ["restart-rapport", "erase-learning", "save-student", "remove-student"];
  for (const id of buttons) $(id).setAttribute("disabled", "");
  say("");
  try {
    await call("api/student/rapport", { student_id: student.id, forget });
    if (editing === student) close(student.id, true);
  } catch (error) {
    if (editing !== student) return;
    const message = error instanceof Error ? error.message : "";
    if (message === "session_active") say(t("editor.rapport_active"));
    else if (message === "review_pending") say(t("editor.rapport_review"));
    else if (message === "rapport_profile") say(t("editor.rapport_profile"));
    else if (message === "rapport_unavailable") say(t("editor.rapport_unavailable"));
    else say(t("editor.rapport_failed"));
  } finally {
    for (const id of buttons) $(id).removeAttribute("disabled");
  }
}

export async function removeStudent() {
  const student = editing;
  if (!student) return;
  const sure = window.confirm(t("editor.remove_confirm", { name: student.name }));
  if (!sure) return;
  try {
    await call("api/student/remove", { student_id: student.id });
    if (editing === student) close(null);
  } catch {
    if (editing === student) say(t("editor.remove_failed"));
  }
}
