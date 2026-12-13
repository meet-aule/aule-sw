// «Reportar» on the page (web/src/ai-report.ts, FIGMA.md D57): what a report
// says of an answer or a summary, the control that asks why, and where it goes
// in a session's conversation. Run in a page of happy-dom, with a stand-in for
// the page's server. test/browser/ai-report.spec.ts runs it in the browsers.
import assert from "node:assert/strict";
import { test } from "node:test";

import { testWindow } from "./support/dom.ts";
import { REASONS, SETTLE_MS, type ReportBody, reportAnswers, reportBody, reportControl, sendReport } from "../web/src/ai-report.ts";
import { words } from "../web/src/first-steps.ts";
import { wordsIn } from "../web/src/i18n.ts";

const SESSION = "00000000-0000-4000-8000-0000000000a1";

// A MutationObserver's callback, and what follows an awaited send, run after the script that caused them.
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test("an answer says how long ago it showed, by the page's clock; a summary says nothing of time", () => {
  assert.deepEqual([...REASONS], ["offensive", "wrong"]);
  const now = 1_000_000;
  assert.deepEqual(reportBody({ sessionId: SESSION, about: "answer", reason: "wrong", shownAt: now - 12_400, now }), {
    session_id: SESSION,
    about: "answer",
    reason: "wrong",
    shown_seconds_ago: 12,
  });
  // A clock that went back, or a line older than a day, is held to what the server takes.
  assert.equal(reportBody({ sessionId: SESSION, about: "answer", reason: "wrong", shownAt: now + 5_000, now }).shown_seconds_ago, 0);
  assert.equal(reportBody({ sessionId: SESSION, about: "answer", reason: "wrong", shownAt: 0, now: 10 * 86_400_000 }).shown_seconds_ago, 86_400);
  // A line with no time, and a summary, send none.
  for (const shownAt of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.ok(!("shown_seconds_ago" in reportBody({ sessionId: SESSION, about: "answer", reason: "offensive", shownAt, now })));
  }
  assert.deepEqual(reportBody({ sessionId: SESSION, about: "summary", reason: "offensive", shownAt: now, now }), {
    session_id: SESSION,
    about: "summary",
    reason: "offensive",
  });
});

test("a report goes to the page's server as JSON, and only a 201 counts as taken", async () => {
  const asked: unknown[] = [];
  const answering = (status: number) => async (path: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    asked.push([path, init.method, init.headers["Content-Type"], JSON.parse(init.body)]);
    return { status };
  };
  const body: ReportBody = { session_id: SESSION, about: "summary", reason: "wrong" };
  assert.equal(await sendReport(body, answering(201)), true);
  assert.deepEqual(asked, [["api/ai-report", "POST", "application/json", body]]);
  for (const status of [200, 400, 401, 403, 404, 429, 502, 503]) assert.equal(await sendReport(body, answering(status)), false, String(status));
  assert.equal(await sendReport(body, async () => { throw new TypeError("offline"); }), false);
});

/** One control in a page, with what it sent and a switch for whether the server takes it. */
function control({ about = "answer" as "answer" | "summary", language = "es" } = {}) {
  const { document } = testWindow();
  const sent: ReportBody[] = [];
  const server = { takes: true };
  const group = about === "answer" ? "first" : "summary";
  // The line showed at 50 s of the page's clock, and it is 52 s now.
  const clock = { now: 52_400 };
  const box = reportControl(document, {
    about, sessionId: SESSION, shownAt: 50_000, now: () => clock.now, language,
    say: (key) => wordsIn(language, `${group}.${key}`),
    send: async (body) => {
      sent.push(body);
      return server.takes;
    },
  });
  document.body.append(box);
  const open = box.querySelector<HTMLButtonElement>(".ai-report-open")!;
  const reasons = box.querySelector<HTMLElement>(".ai-report-reasons")!;
  const status = box.querySelector<HTMLElement>(".ai-report-status")!;
  const [offensive, wrong] = [...reasons.querySelectorAll("button")];
  /** Opens the reasons and lets the moment go by in which they take no press. */
  const opened = () => {
    open.click();
    clock.now += 1000;
  };
  return { document, box, open, reasons, status, offensive, wrong, sent, server, clock, opened };
}

test("«Reportar» is a disclosure: closed it is one quiet button, open it shows the two reasons under it", () => {
  const { box, open, reasons, status, offensive, wrong, sent } = control();
  assert.equal(box.lang, "es");
  assert.equal(open.textContent, "Reportar");
  assert.equal(open.type, "button");
  assert.equal(open.getAttribute("aria-expanded"), "false");
  assert.equal(open.getAttribute("aria-controls"), reasons.id);
  assert.equal(reasons.hidden, true);
  // The group is named as the button that opens it.
  assert.equal(reasons.getAttribute("role"), "group");
  assert.equal(reasons.getAttribute("aria-label"), "Reportar");
  assert.equal(status.getAttribute("role"), "status");
  assert.equal(status.textContent, "");

  open.click();
  assert.equal(reasons.hidden, false);
  assert.equal(open.getAttribute("aria-expanded"), "true");
  assert.equal(offensive.textContent, "Es ofensiva o no es para niños");
  assert.equal(wrong.textContent, "Está equivocada");
  for (const button of [offensive, wrong]) assert.equal(button.type, "button");
  // The button again puts them away, and nothing was sent by looking.
  open.click();
  assert.equal(reasons.hidden, true);
  assert.equal(open.getAttribute("aria-expanded"), "false");
  assert.deepEqual(sent, []);
});

test("a reason sends which session, why and how long ago, and never a word; taken, the buttons go and a line says so", async () => {
  const { document, open, reasons, status, offensive, wrong, sent, opened } = control();
  opened();
  wrong.focus();
  wrong.click();
  // While it is on its way neither reason takes a press, so one tap is one report; they say so
  // without being disabled, which would give up the keyboard's place.
  for (const button of [offensive, wrong]) assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.equal(offensive.disabled || wrong.disabled, false);
  offensive.click();
  await settled();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent, [{ session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: 3 }]);
  assert.equal(SETTLE_MS, 600);
  assert.equal(open.hidden && reasons.hidden, true);
  assert.equal(status.textContent, "Recibimos tu reporte.");
  // The keyboard was on a button that is gone: it goes to the line, not back to the page's start.
  assert.equal(document.activeElement, status);
});

test("a report that was not taken says so and can be sent again", async () => {
  const { open, reasons, status, offensive, wrong, sent, server, opened } = control();
  server.takes = false;
  opened();
  offensive.click();
  await settled();
  assert.equal(status.textContent, "No se pudo enviar.");
  assert.equal(reasons.hidden, false);
  assert.equal(open.hidden, false);
  for (const button of [offensive, wrong]) assert.equal(button.hasAttribute("aria-disabled"), false);
  // Again, and this time it goes.
  server.takes = true;
  offensive.click();
  assert.equal(status.textContent, "", "the old line goes while the new one is on its way");
  await settled();
  assert.deepEqual(sent.map((body) => body.reason), ["offensive", "offensive"]);
  assert.equal(status.textContent, "Recibimos tu reporte.");
});

test("a summary's control says «Reportar este resumen», in the interface's language, and sends no time", async () => {
  const { box, open, status, offensive, wrong, sent, opened } = control({ about: "summary", language: "en" });
  assert.equal(box.lang, "en");
  assert.equal(open.textContent, "Report this summary");
  assert.deepEqual([offensive.textContent, wrong.textContent], ["It is offensive or not for children", "It is wrong"]);
  opened();
  offensive.click();
  await settled();
  assert.deepEqual(sent, [{ session_id: SESSION, about: "summary", reason: "offensive" }]);
  assert.equal(status.textContent, "We got your report.");
});

test("a reason takes no press for a moment after the reasons open: the second tap of a double tap does not report", async () => {
  const { open, reasons, status, offensive, wrong, sent, clock } = control();
  // Where the conversation moves to show the reasons, one of them lands where «Reportar» was.
  open.click();
  offensive.click();
  clock.now += SETTLE_MS - 1;
  wrong.click();
  await settled();
  assert.equal(sent.length, 0);
  assert.equal(reasons.hidden, false);
  assert.equal(status.textContent, "");
  for (const button of [offensive, wrong]) assert.equal(button.hasAttribute("aria-disabled"), false);
  // The moment over, a press is a press.
  clock.now += 1;
  wrong.click();
  await settled();
  assert.deepEqual(sent.map((body) => body.reason), ["wrong"]);
  // A clock set back while the reasons are open locks nothing.
  const late = control();
  late.open.click();
  late.clock.now -= 3_600_000;
  late.wrong.click();
  await settled();
  assert.equal(late.sent.length, 1);
  // Closed and opened again, the moment starts again.
  const again = control();
  again.opened();
  again.open.click();
  again.open.click();
  again.offensive.click();
  await settled();
  assert.equal(again.sent.length, 0);
});

test("the words make no promise and are few, in Spanish and in English", () => {
  for (const [group, say] of [["first", (key: string, language: string) => words(key, language)], ["summary", (key: string, language: string) => wordsIn(language, `summary.${key}`)]] as const) {
    for (const language of ["es", "en"]) {
      for (const key of ["report", "report_offensive", "report_wrong", "report_sent", "report_failed"]) {
        const text = say(key, language);
        assert.ok(text && text.length <= 40, `${group}.${key} in ${language}: ${text}`);
        // Nothing of when or what the team will do: the page cannot know.
        assert.doesNotMatch(text, /hoy|today|pronto|soon|revisar|will|vamos a|we'll/i, `${group}.${key} in ${language}`);
      }
    }
  }
});

/** A session's conversation with the reports wired, as app.ts wires them. */
function conversation({ session = SESSION as string | null, language = "es" } = {}) {
  const { document } = testWindow();
  const transcript = document.createElement("ol");
  transcript.id = "transcript";
  transcript.setAttribute("aria-live", "polite");
  document.body.append(transcript);
  const state = { session, language, now: 50_000 };
  const sent: ReportBody[] = [];
  const stop = reportAnswers(transcript, {
    session: () => state.session,
    language: () => state.language,
    say: (key, spoken) => words(key, spoken),
    send: async (body) => {
      sent.push(body);
      return true;
    },
    now: () => state.now,
  });
  const say = (who: string, text: string) => {
    const line = document.createElement("li");
    line.dataset.who = who;
    line.textContent = text;
    transcript.append(line);
    return line;
  };
  const shape = () => [...transcript.children].map((item) => item.className || (item as HTMLElement).dataset.who);
  return { document, transcript, state, sent, stop, say, shape };
}

test("each line of Aule's gets «Reportar» under it as an item of its own; the student's lines get none", async () => {
  const { transcript, say, shape } = conversation();
  const first = say("tutor", "Mira la pizarra.");
  say("you", "ya la vi");
  await settled();
  assert.deepEqual(shape(), ["tutor", "report-line", "you"]);
  const item = first.nextElementSibling as HTMLElement;
  assert.equal(item.tagName, "LI");
  // The conversation is read out as it grows: «Reportar» is not something Aule said.
  assert.equal(item.getAttribute("aria-live"), "off");
  assert.equal(item.querySelector(".ai-report-open")?.textContent, "Reportar");
  // The line stays Aule's words and nothing else, for what copies it beside Aule's face (session-tools.ts).
  assert.equal(first.textContent, "Mira la pizarra.");
  // A line that grows as it is said keeps its one control.
  first.textContent = "Mira la pizarra. ¿Qué ves?";
  say("tutor", "Muy bien.");
  await settled();
  assert.deepEqual(shape(), ["tutor", "report-line", "you", "tutor", "report-line"]);
  // The session's end empties the conversation, and the controls with it.
  transcript.replaceChildren();
  await settled();
  assert.equal(transcript.children.length, 0);
});

test("a report from the conversation is of this session, dated from when its line came, in the session's language", async () => {
  const { transcript, state, sent, say } = conversation({ language: "en" });
  const line = say("tutor", "Look at the board.");
  await settled();
  const box = line.nextElementSibling!.querySelector<HTMLElement>(".ai-report")!;
  assert.equal(box.lang, "en");
  assert.equal(box.querySelector(".ai-report-open")?.textContent, "Report");
  // Thirty seconds later, by the page's clock.
  box.querySelector<HTMLButtonElement>(".ai-report-open")!.click();
  state.now += 30_000;
  box.querySelectorAll<HTMLButtonElement>(".ai-report-reasons button")[0].click();
  await settled();
  assert.deepEqual(sent, [{ session_id: SESSION, about: "answer", reason: "offensive", shown_seconds_ago: 30 }]);
  assert.equal(transcript.querySelector(".ai-report-status")?.textContent, "We got your report.");
});

test("a session with no family to report for draws no «Reportar», and stopping draws no more", async () => {
  const { state, say, shape, stop } = conversation({ session: null });
  say("tutor", "Hola.");
  await settled();
  assert.deepEqual(shape(), ["tutor"]);
  // A family's session, from then on.
  state.session = SESSION;
  say("tutor", "¿Empezamos?");
  await settled();
  assert.deepEqual(shape(), ["tutor", "tutor", "report-line"]);
  stop();
  say("tutor", "Vamos.");
  await settled();
  assert.deepEqual(shape(), ["tutor", "tutor", "report-line", "tutor"]);
});
