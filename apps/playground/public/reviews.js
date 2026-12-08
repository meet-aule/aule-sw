// The family's summaries, separate from profile settings (FIGMA.md D43).
// The guardian-scoped read supplies session summaries and named practice
// suggestions. Memories, skill scores and conversations stay off this screen.
import { $, call } from "./students.js";
import { current, getAccount, go, need, onAccount, onHide, onShow } from "./screens.js";
import { homeWords } from "./summaries.js";
import { language, locale } from "./i18n.js";
import { REASONS, reportBody, sendReport } from "./ai-report.js";

let studentId = null;
let read = 0;
const studentNow = () => (getAccount().students ?? []).find((student) => student.id === studentId);
const words = (key, values) => homeWords(key, language(), values);

need("summaries", () => studentNow() !== undefined);

export function openSummaries(student) {
  studentId = student.id;
  go("summaries");
}

function clear() {
  read += 1;
  showSkills("revisit", []);
  showSkills("ongoing", []);
  $("summary-list").replaceChildren();
  $("summaries-title").textContent = "";
  $("summaries-status").textContent = "";
  $("summaries-retry").hidden = true;
}

function showSkills(group, names) {
  const items = names.map((name) => {
    const item = document.createElement("li");
    // The curriculum supplies its skill names in Spanish, even on the English interface.
    item.lang = "es";
    item.textContent = name;
    return item;
  });
  $(`practice-${group}-list`).replaceChildren(...items);
  $(`practice-${group}`).hidden = items.length === 0;
}

function reviewItem(session) {
  const item = document.createElement("li");
  const date = new Date(`${session.day}T12:00:00`);
  const title = document.createElement("h3");
  title.textContent = Number.isNaN(date.getTime()) ? words("summary") : date.toLocaleDateString(
    locale(), { day: "numeric", month: "long", year: "numeric" },
  );
  const summary = document.createElement("p");
  summary.textContent = session.summary;
  item.append(title, summary);
  if (session.next) {
    const next = document.createElement("h4");
    next.textContent = words("next_session");
    const text = document.createElement("p");
    text.textContent = session.next;
    item.append(next, text);
  }
  if (typeof session.session_id === "string") item.append(reportControl(session.session_id));
  return item;
}

/**
 * «Reportar este resumen»: the summary was written by Aule's AI, so the family
 * can say it is offensive or wrong (ai-report.js), and the team is mailed the
 * same day. Which reason is asked right there, under the summary.
 */
function reportControl(sessionId) {
  const box = document.createElement("div");
  box.className = "summary-report";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "link";
  open.textContent = words("report_summary");
  const reasons = document.createElement("p");
  reasons.className = "summary-report-reasons";
  reasons.hidden = true;
  const status = document.createElement("p");
  status.className = "small-help";
  status.setAttribute("role", "status");
  const buttons = REASONS.map((reason) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "link";
    button.textContent = words(`report_${reason}`);
    button.addEventListener("click", async () => {
      for (const each of buttons) each.disabled = true;
      const taken = await sendReport(reportBody({ sessionId, about: "summary", reason }));
      for (const each of buttons) each.disabled = false;
      status.textContent = words(taken ? "report_sent" : "report_failed");
      if (taken) {
        reasons.hidden = true;
        open.hidden = true;
      }
    });
    return button;
  });
  reasons.append(...buttons);
  open.setAttribute("aria-expanded", "false");
  open.addEventListener("click", () => {
    reasons.hidden = !reasons.hidden;
    open.setAttribute("aria-expanded", String(!reasons.hidden));
  });
  box.append(open, reasons, status);
  return box;
}

async function load() {
  const student = studentNow();
  if (!student) return;
  clear();
  const attempt = read;
  $("summaries-title").textContent = words("summaries_title", { name: student.name });
  $("summaries-help").textContent = words("summaries_help");
  $("summaries-back").textContent = words("back_home");
  $("summary-list").setAttribute("aria-label", words("summary_list"));
  $("summaries-status").textContent = words("summaries_loading");
  const stillHere = () => attempt === read && current() === "summaries" && studentNow()?.id === student.id;
  try {
    const known = await call("api/student/known", { student_id: student.id });
    if (!stillHere()) return;
    showSkills("revisit", known.practice?.revisit ?? []);
    showSkills("ongoing", known.practice?.ongoing ?? []);
    $("summary-list").replaceChildren(...known.sessions.map(reviewItem));
    $("summaries-status").textContent = known.sessions.length ? "" : words("summaries_empty");
    $("summaries-retry").textContent = words("refresh");
  } catch {
    if (!stillHere()) return;
    $("summaries-status").textContent = words("summaries_failed");
    $("summaries-retry").textContent = words("retry");
  }
  $("summaries-retry").hidden = false;
}

onShow("summaries", load);
onHide("summaries", clear);
$("summaries-retry").addEventListener("click", load);
onAccount((account) => {
  if (account.signed_in === true && studentNow()) return;
  studentId = null;
  clear();
});
