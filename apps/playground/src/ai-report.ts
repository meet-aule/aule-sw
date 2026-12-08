// A family reports what Aule's AI said: an answer of the tutor's in a session
// or a session's summary, as offensive or wrong. The platform keeps the report
// and mails the team the same day (its reports.rs). Only fixed words go on:
// which session, what, why and how long ago it was shown; never what the tutor
// or the child said, and nothing a person typed.

export const ABOUT = ["answer", "summary"] as const;
export const REASONS = ["offensive", "wrong"] as const;
/** The longest ago an answer can have been shown: a day, as the platform says. */
const MOST_SECONDS_AGO = 24 * 60 * 60;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Report = {
  sessionId: string;
  body: { about: (typeof ABOUT)[number]; reason: (typeof REASONS)[number]; shown_seconds_ago?: number };
};

/** The report a page sent, with nothing but its fixed fields, or null when it is not one. */
export function reportOf(sent: Record<string, unknown>): Report | null {
  const sessionId = typeof sent.session_id === "string" && ID.test(sent.session_id) ? sent.session_id.toLowerCase() : null;
  const about = ABOUT.find((item) => item === sent.about);
  const reason = REASONS.find((item) => item === sent.reason);
  if (!sessionId || !about || !reason) return null;
  const ago = sent.shown_seconds_ago;
  if (about === "summary" || ago === undefined) return { sessionId, body: { about, reason } };
  if (typeof ago !== "number" || !Number.isInteger(ago) || ago < 0 || ago > MOST_SECONDS_AGO) return null;
  return { sessionId, body: { about, reason, shown_seconds_ago: ago } };
}
