// Reporting what Aule's AI said, from the page (public/ai-report.js): which
// session, what, why and how long ago it showed, never words.
import assert from "node:assert/strict";
import { test } from "node:test";

import { REASONS, reportBody, sendReport } from "../public/ai-report.js";

const SESSION = "0b9c1f2e-3d4a-4b5c-8d6e-7f8091a2b3c4";

test("an answer says how long ago it showed, by the page's clock; a summary says nothing of time", () => {
  assert.deepEqual(REASONS, ["offensive", "wrong"]);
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
  assert.ok(!("shown_seconds_ago" in reportBody({ sessionId: SESSION, about: "answer", reason: "offensive", shownAt: Number.NaN, now })));
  assert.deepEqual(reportBody({ sessionId: SESSION, about: "summary", reason: "offensive", shownAt: now, now }), {
    session_id: SESSION,
    about: "summary",
    reason: "offensive",
  });
});

test("a report goes to the page's server as JSON, and only a 201 counts as taken", async () => {
  const asked = [];
  const answering = (status) => async (path, init) => {
    asked.push([path, init.method, init.headers["Content-Type"], JSON.parse(init.body)]);
    return { status };
  };
  const body = { session_id: SESSION, about: "summary", reason: "wrong" };
  assert.equal(await sendReport(body, answering(201)), true);
  assert.deepEqual(asked, [["api/ai-report", "POST", "application/json", body]]);
  for (const status of [400, 404, 429, 503]) assert.equal(await sendReport(body, answering(status)), false, String(status));
  assert.equal(await sendReport(body, async () => { throw new TypeError("offline"); }), false);
});
