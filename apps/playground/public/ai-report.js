// Reporting what Aule's AI said, from the page: an answer of the tutor's in a
// session (app.js) or a session's summary (reviews.js), as offensive or wrong.
// The server sends on only which session, what, why and how long ago it was
// shown (src/ai-report.ts), and the platform mails the team the same day.
// Never words. Pure: the tests import it as it is.

/** Why a family reports: offensive or not right for a child, or wrong. */
export const REASONS = ["offensive", "wrong"];

/** The longest ago an answer can have been shown and still be dated, in seconds. */
const MOST_SECONDS_AGO = 24 * 60 * 60;

/**
 * What the page sends to report one thing. An answer says how many seconds ago
 * the page showed it (`shownAt`, the page's clock in milliseconds): a clock
 * that is wrong still measures how long ago.
 */
export function reportBody({ sessionId, about, reason, shownAt, now = Date.now() }) {
  const body = { session_id: sessionId, about, reason };
  if (about === "answer" && Number.isFinite(shownAt)) {
    body.shown_seconds_ago = Math.min(MOST_SECONDS_AGO, Math.max(0, Math.round((now - shownAt) / 1000)));
  }
  return body;
}

/** Sends a report through the page's server; resolves to whether it was taken. */
export async function sendReport(body, post = globalThis.fetch) {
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
