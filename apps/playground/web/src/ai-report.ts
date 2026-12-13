// «Reportar»: a family says that something Aule's AI said is offensive or not
// right for a child, or wrong (FIGMA.md D57). Google Play's AI-Generated
// Content policy asks that this can be done without leaving the app, and
// Apple's App Review Guidelines (1.2) ask for a way to report. It stands under
// each answer of Aule's in a family's session and under each summary on «Ver
// resúmenes», and asks why right there, with no window over the page.
//
// What is sent is which session, whether it is an answer or the summary, why,
// and for an answer how long ago the page showed it: never the words. The
// page's server sends on those fields alone (src/ai-report.ts), and the
// platform keeps them and mails Aule's team (its reports.rs). Nothing is kept
// in this browser.

/** Why a family reports: offensive or not right for a child, or wrong. */
export const REASONS = ["offensive", "wrong"] as const;
export type Reason = (typeof REASONS)[number];
export type About = "answer" | "summary";

export type ReportBody = { session_id: string; about: About; reason: Reason; shown_seconds_ago?: number };

/** The longest ago an answer can have been shown and still be dated, in seconds: a day, as the platform says. */
const MOST_SECONDS_AGO = 24 * 60 * 60;

/**
 * How long the reasons take no press after they open. Where the conversation or the page moves
 * to show them, a reason can land where «Reportar» was: the second tap of a double tap must not
 * report, as a late tap starts no session (FIGMA.md D20).
 */
export const SETTLE_MS = 600;

/**
 * What the page sends to report one thing. An answer says how many seconds ago
 * the page showed it (`shownAt`, the page's clock in milliseconds): a clock
 * that is wrong still measures how long ago.
 */
export function reportBody({ sessionId, about, reason, shownAt, now = Date.now() }: {
  sessionId: string; about: About; reason: Reason; shownAt?: number; now?: number;
}): ReportBody {
  const body: ReportBody = { session_id: sessionId, about, reason };
  if (about === "answer" && shownAt !== undefined && Number.isFinite(shownAt)) {
    body.shown_seconds_ago = Math.min(MOST_SECONDS_AGO, Math.max(0, Math.round((now - shownAt) / 1000)));
  }
  return body;
}

type Post = (path: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number }>;

/** Sends a report through the page's server; resolves to whether it was taken. */
export async function sendReport(body: ReportBody, post: Post = (path, init) => fetch(path, init)): Promise<boolean> {
  try {
    const response = await post("api/ai-report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.status === 201;
  } catch {
    return false;
  }
}

/** The control's words, by key: `report`, `report_offensive`, `report_wrong`, `report_sent`, `report_failed`. */
type Say = (key: string) => string;
type Send = (body: ReportBody) => Promise<boolean>;

let made = 0;

/**
 * «Reportar» for one answer or one summary: a button that opens the two
 * reasons under it and closes them again. A reason sends the report; once it
 * is taken the buttons go and a line says so, and when it is not, the line
 * says that and the reasons stay to be pressed again. `now` is the page's
 * clock, in milliseconds.
 */
export function reportControl(document: Document, { about, sessionId, shownAt, language, say, send = sendReport, now = Date.now }: {
  about: About; sessionId: string; shownAt?: number; language?: string; say: Say; send?: Send; now?: () => number;
}): HTMLElement {
  const id = `ai-report-reasons-${++made}`;
  const box = document.createElement("div");
  box.className = "ai-report";
  if (language) box.lang = language;

  // A disclosure: the button names what it opens and says whether it is open.
  const open = document.createElement("button");
  open.type = "button";
  open.className = "ai-report-open";
  open.textContent = say("report");
  open.setAttribute("aria-expanded", "false");
  open.setAttribute("aria-controls", id);

  // Named as the button that opens it, like the answers to tap (choices.ts).
  const reasons = document.createElement("div");
  reasons.className = "ai-report-reasons";
  reasons.id = id;
  reasons.setAttribute("role", "group");
  reasons.setAttribute("aria-label", say("report"));
  reasons.hidden = true;

  // What happened to the report: read out when it changes, and where the keyboard goes once the buttons are gone.
  const status = document.createElement("p");
  status.className = "ai-report-status";
  status.setAttribute("role", "status");
  status.tabIndex = -1;

  let sending = false;
  let openedAt = Number.NEGATIVE_INFINITY;
  // While a report is on its way the reasons say they cannot be pressed and take no press, but
  // are not disabled: a disabled button gives up the keyboard's place, which it keeps to try again.
  const busy = (on: boolean) => {
    sending = on;
    for (const each of buttons) {
      if (on) each.setAttribute("aria-disabled", "true");
      else each.removeAttribute("aria-disabled");
    }
  };
  const buttons = REASONS.map((reason) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = say(`report_${reason}`);
    button.addEventListener("click", async () => {
      // By how far the clock is from the opening, either way: one set back meanwhile locks nothing.
      if (sending || Math.abs(now() - openedAt) < SETTLE_MS) return;
      busy(true);
      status.textContent = "";
      const taken = await send(reportBody({ sessionId, about, reason, shownAt, now: now() }));
      busy(false);
      if (!taken) {
        status.textContent = say("report_failed");
        return;
      }
      const placed = box.contains(document.activeElement);
      open.hidden = true;
      reasons.hidden = true;
      status.textContent = say("report_sent");
      if (placed) status.focus({ preventScroll: true });
    });
    return button;
  });
  reasons.append(...buttons);

  open.addEventListener("click", () => {
    reasons.hidden = !reasons.hidden;
    open.setAttribute("aria-expanded", String(!reasons.hidden));
    status.textContent = "";
    if (!reasons.hidden) openedAt = now();
    // The reasons open under the button, which may be the last thing in sight where the page or
    // the conversation scrolls: they are brought into it. Only where the browser scrolls by
    // options, which `scrollBehavior` tells: Safari documents them from 15.4, and an earlier one
    // is said to read them as «to the top» (not tried here), so there nothing is scrolled.
    if (!reasons.hidden && "scrollBehavior" in document.documentElement.style) box.scrollIntoView({ block: "nearest" });
  });

  box.append(open, reasons, status);
  return box;
}

/**
 * Puts «Reportar» under each line of Aule's as it comes into the session's
 * conversation, as an item of its own: the line itself stays Aule's words and
 * nothing else. `session` is the platform's id for a family's session, or null
 * where there is none to report to, and then nothing is drawn.
 */
export function reportAnswers(transcript: HTMLElement, { session, language, say, send, now = Date.now }: {
  session: () => string | null; language: () => string; say: (key: string, language: string) => string; send?: Send; now?: () => number;
}): () => void {
  const page = transcript.ownerDocument;
  // The conversation's own page and observer: a test's page is not the global one.
  const Observer = page.defaultView?.MutationObserver ?? MutationObserver;
  const observer = new Observer((changes) => {
    for (const change of changes) {
      for (const line of change.addedNodes) {
        if (!("dataset" in line) || (line as HTMLElement).dataset.who !== "tutor" || line.parentNode !== transcript) continue;
        const sessionId = session();
        if (!sessionId) continue;
        const spoken = language();
        const item = page.createElement("li");
        item.className = "report-line";
        // The conversation is read out as it grows; this is not something Aule said.
        item.setAttribute("aria-live", "off");
        item.append(reportControl(page, { about: "answer", sessionId, shownAt: now(), language: spoken, say: (key) => say(key, spoken), send, now }));
        (line as HTMLElement).after(item);
      }
    }
  });
  observer.observe(transcript, { childList: true });
  return () => observer.disconnect();
}
