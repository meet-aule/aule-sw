import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const FAMILY_TOKEN = "ef".repeat(32);
const TEAM_TOKEN = "fe".repeat(32);
const DEVELOPER_TOKEN = "de".repeat(32);
const STUDENT = "01a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const FAMILY = "01a1f5f4-ede7-7028-a524-9d8e2f36b92d";

// What the platform stand-in answers to a session asked for: by default a plan
// with nothing left this week.
type Refusal = { status: number; body: unknown; headers?: Record<string, string> };
const WEEK_USED: Refusal = { status: 402, body: { error: { code: "plan_limit", message: "week_used" } } };
// As the platform says it (error.rs): every place is taken.
const FULL: Refusal = {
  status: 503,
  body: { error: { code: "service_full", message: "Aule is full right now; try again in a few minutes" } },
  headers: { "Retry-After": "120" },
};
let sessions: Refusal = WEEK_USED;
let asked = 0;

// Stands in for the platform: one family on a plan with nothing left this
// week, and one team member.
const platform = createServer((request, response) => {
  const path = request.url ?? "";
  const answer = (status: number, value: unknown, more: Record<string, string> = {}) => {
    response.writeHead(status, { "Content-Type": "application/json", ...more });
    response.end(JSON.stringify(value));
  };
  const auth = request.headers.authorization;
  if (path === "/v1/auth/providers") return answer(200, { google: "client-1", github: null, meta: null, apple: null });
  const team = auth === `Bearer ${TEAM_TOKEN}`;
  const developer = auth === `Bearer ${DEVELOPER_TOKEN}`;
  if (!team && !developer && auth !== `Bearer ${FAMILY_TOKEN}`) return answer(401, { error: { message: "who?" } });
  if (path === "/v1/me") return answer(200, { guardian: { name: "Ana" }, family_id: FAMILY, children: [] });
  if (path === "/v1/me/plan") {
    if (developer) return answer(200, { plan: "team", left: null, team: false });
    return answer(200, { plan: "granted", ends_at: "2026-12-20T00:00:00Z", used: 3, allowed: 3, left: 0, period: "week", team });
  }
  if (path === "/v1/sessions") {
    asked += 1;
    return answer(sessions.status, sessions.body, sessions.headers);
  }
  answer(404, { error: { message: "no such path" } });
});

let base = "";
let server: ReturnType<typeof createPlayground>;

before(async () => {
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  server = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin" }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground`;
});
after(() => {
  server.close();
  platform.close();
});
beforeEach(() => {
  sessions = WEEK_USED;
  asked = 0;
});

const as = (token: string) => ({ Cookie: `aule_guardian=${token}` });
const post = (path: string, body: unknown, token?: string) =>
  fetch(`${base}/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? as(token) : {}) },
    body: JSON.stringify(body),
  });

test("the page is told the family's plan, and whether the person is on the team", async () => {
  const family = await (await fetch(`${base}/api/account`, { headers: as(FAMILY_TOKEN) })).json();
  assert.deepEqual(family.plan, {
    plan: "granted",
    ends_at: "2026-12-20T00:00:00Z",
    used: 3,
    allowed: 3,
    left: 0,
    period: "week",
  });
  assert.equal(family.team, false);
  assert.equal((await (await fetch(`${base}/api/account`, { headers: as(TEAM_TOKEN) })).json()).team, true);
});

test("a session the plan has no room for says which limit", async () => {
  const response = await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN);

  assert.equal(response.status, 402);
  assert.deepEqual(await response.json(), { error: "plan_limit", reason: "week_used" });
});

test("a family's day used up is passed on as the plan's other limits are", async () => {
  sessions = { status: 402, body: { error: { code: "plan_limit", message: "day_used" } } };
  const response = await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN);
  assert.equal(response.status, 402);
  assert.deepEqual(await response.json(), { error: "plan_limit", reason: "day_used" });
});

test("a full service is said as that, with how long to wait, and not as a platform that failed", async () => {
  sessions = FULL;
  const response = await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "120");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
  // The page's own error, with none of the platform's words.
  assert.equal(await response.text(), '{"error":"service_full"}');
  assert.equal(response.headers.get("set-cookie"), null, "no session, so no ticket to carry it on");

  // The wait is the platform's to say; with none said, two minutes.
  sessions = { ...FULL, headers: { "Retry-After": "45" } };
  assert.equal((await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN)).headers.get("retry-after"), "45");
  for (const unsaid of [undefined, { "Retry-After": "soon" }, { "Retry-After": "-5" }]) {
    sessions = { ...FULL, headers: unsaid };
    assert.equal((await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN)).headers.get("retry-after"), "120");
  }

  // Any other 503 of the platform's, and a 503 with no code, is still the platform failing.
  for (const body of [{ error: { code: "unavailable", message: "sign-in needs mail to be configured" } }, { error: { message: "service_full" } }, {}]) {
    sessions = { status: 503, body, headers: { "Retry-After": "120" } };
    const failed = await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN);
    assert.equal(failed.status, 502, JSON.stringify(body));
    // Regression from #273. Even when the platform has a message, it does not belong in the family's reply.
    assert.deepEqual(await failed.json(), { error: "platform" });
    assert.equal(failed.headers.get("retry-after"), null);
  }
});

test("a start refused for today's free minutes, or for a session open elsewhere, says which, and the next one is asked again", async () => {
  sessions = { status: 402, body: { error: { code: "plan_limit", message: "free_today_full" } } };
  const full = await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN);
  assert.deepEqual([full.status, await full.json()], [402, { error: "plan_limit", reason: "free_today_full" }]);
  sessions = { status: 409, body: { error: { code: "session_open", message: "a session is open" } } };
  const elsewhere = await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN);
  assert.deepEqual([elsewhere.status, await elsewhere.json()], [409, { error: "session_elsewhere" }]);
  // Only the platform counts: every request reaches it, for a family as for a developer's.
  sessions = { status: 201, body: { session_id: "01a1f5f4-ede7-7028-a524-9d8e2f36b9aa", serverUrl: "wss://x", token: "jwt", room: "r", agentName: "aule-tutor", expiresInSeconds: 600 } };
  for (const token of [FAMILY_TOKEN, DEVELOPER_TOKEN]) {
    const started = await post("session", { student_id: STUDENT, language: "es" }, token);
    assert.equal(started.status, 200, await started.clone().text());
  }
  assert.equal(asked, 4);
});
