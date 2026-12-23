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

test("a family's day used up under free access is passed on as the plan's other limits are", async () => {
  sessions = { status: 402, body: { error: { code: "plan_limit", message: "free_day_used" } } };
  const response = await post("session", { student_id: STUDENT, language: "es" }, FAMILY_TOKEN);
  assert.equal(response.status, 402);
  assert.deepEqual(await response.json(), { error: "plan_limit", reason: "free_day_used" });
});

test("a full service is said as that, with how long to wait, and not as a platform that failed", async (t) => {
  // A server of its own, with room in its day for every request here: a start the platform fails still counts.
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  const roomy = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin", PLAYGROUND_DAILY_SESSIONS: "100" }));
  await new Promise<void>((resolve) => roomy.listen(0, "127.0.0.1", resolve));
  t.after(() => roomy.close());
  const post = (path: string, body: unknown, token: string) =>
    fetch(`http://127.0.0.1:${(roomy.address() as AddressInfo).port}/playground/api/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...as(token) },
      body: JSON.stringify(body),
    });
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

test("a start refused because the service is full does not cost the family one of its day's sessions", async () => {
  // Without free access the page counts a family's sessions a day itself: here, one.
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  const counting = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin", PLAYGROUND_DAILY_SESSIONS: "1" }));
  await new Promise<void>((resolve) => counting.listen(0, "127.0.0.1", resolve));
  const start = () =>
    fetch(`http://127.0.0.1:${(counting.address() as AddressInfo).port}/playground/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...as(FAMILY_TOKEN) },
      body: JSON.stringify({ student_id: STUDENT, language: "es" }),
    });
  try {
    sessions = FULL;
    // However many times it tries while the service is full: more than the day allows, and more than it gives back.
    for (let attempt = 0; attempt < 5; attempt += 1) assert.equal((await start()).status, 503, `attempt ${attempt + 1}`);
    // A few minutes later there is room: the same request starts the day's one session.
    sessions = { status: 201, body: { session_id: "01a1f5f4-ede7-7028-a524-9d8e2f36b9aa", serverUrl: "wss://x", token: "jwt", room: "r", agentName: "aule-tutor", expiresInSeconds: 600 } };
    const started = await start();
    assert.equal(started.status, 200, await started.clone().text());
    assert.equal(asked, 6);
    // And that one counts: the day has no other.
    const again = await start();
    assert.deepEqual([again.status, await again.json()], [429, { error: "daily_limit" }]);
  } finally {
    counting.close();
  }
});

test("a start refused because Aule's free minutes of the day are used is said as a plan's limit and costs no day's session", async () => {
  // The platform's AULE_UNPAID_MINUTES_PER_DAY: nothing was opened. Here the page allows one session a day.
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  const counting = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin", PLAYGROUND_DAILY_SESSIONS: "1" }));
  await new Promise<void>((resolve) => counting.listen(0, "127.0.0.1", resolve));
  const start = () =>
    fetch(`http://127.0.0.1:${(counting.address() as AddressInfo).port}/playground/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...as(FAMILY_TOKEN) },
      body: JSON.stringify({ student_id: STUDENT, language: "es" }),
    });
  try {
    sessions = { status: 402, body: { error: { code: "plan_limit", message: "free_today_full" } } };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const refused = await start();
      assert.deepEqual([refused.status, await refused.json()], [402, { error: "plan_limit", reason: "free_today_full" }], `attempt ${attempt + 1}`);
    }
    // Nor does one refused because the student has a session open elsewhere, and it says so.
    sessions = { status: 409, body: { error: { code: "session_open", message: "a session is open" } } };
    const elsewhere = await start();
    assert.deepEqual([elsewhere.status, await elsewhere.json()], [409, { error: "session_elsewhere" }]);
    // Once there are minutes again, the same request starts the day's one session, and that one counts.
    sessions = { status: 201, body: { session_id: "01a1f5f4-ede7-7028-a524-9d8e2f36b9aa", serverUrl: "wss://x", token: "jwt", room: "r", agentName: "aule-tutor", expiresInSeconds: 600 } };
    const started = await start();
    assert.equal(started.status, 200, await started.clone().text());
    assert.equal(asked, 5);
    const again = await start();
    assert.deepEqual([again.status, await again.json()], [429, { error: "daily_limit" }]);
  } finally {
    counting.close();
  }
});

test("a developer can open sessions beyond the local daily cap without console access", async () => {
  sessions = {
    status: 201,
    body: { session_id: "developer-session", serverUrl: "wss://x", token: "jwt", room: "r", expiresInSeconds: 600 },
  };
  const account = await (await fetch(`${base}/api/account`, { headers: as(DEVELOPER_TOKEN) })).json();
  assert.equal(account.team, false);
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await post("session", { student_id: STUDENT }, DEVELOPER_TOKEN);
    assert.equal(response.status, 200, await response.text());
  }
  assert.equal(asked, 5);
});
