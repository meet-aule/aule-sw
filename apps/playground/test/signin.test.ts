import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createServer, type IncomingMessage } from "node:http";
import { after, before, test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { DailyLimit, guardianToken, signedInCookie } from "../src/signin.ts";
import { COMPLETE } from "./fixtures.ts";

const TOKEN = "ab".repeat(32);
const STUDENT = "01a1f5f4-ede7-7028-a524-9d8e2f36b92c";

// Stands in for the platform: one guardian, whose students grow as they are created.
const seen: { method: string; path: string; auth: string | undefined; body: unknown }[] = [];
const students: { id: string; nickname: string }[] = [];
// Whether the guardian gave their name; an account made without one is named after its address.
let named = true;
const platform = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  const body = text ? JSON.parse(text) : null;
  const path = request.url ?? "";
  seen.push({ method: request.method ?? "", path, auth: request.headers.authorization, body });
  const answer = (status: number, value: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
  };
  if (path === "/v1/auth/providers") {
    return answer(200, { google: "client-1", github: "gh-1", meta: null, apple: null });
  }
  if (path === "/v1/auth/google") {
    if (body.credential !== "good") return answer(403, { error: { message: "refused" } });
    return answer(200, { token: TOKEN, expires_in_days: 30, new_account: true });
  }
  if (request.headers.authorization !== `Bearer ${TOKEN}`) return answer(401, { error: { message: "who?" } });
  if (path === "/v1/me" && request.method === "GET") {
    const guardian = named ? { name: "Ana" } : { name: "ana", name_given: false };
    return answer(200, { guardian, family_id: "fam-1", children: students });
  }
  if (path === "/v1/families/fam-1/children") {
    students.push({ id: STUDENT, nickname: body.nickname });
    return answer(201, { id: STUDENT, nickname: body.nickname });
  }
  if (path === "/v1/sessions") return answer(201, { session_id: "s-1", serverUrl: "wss://x", token: "jwt", room: "r" });
  if (path === "/v1/auth/signout") return answer(204, {});
  if (path === `/v1/children/${STUDENT}` && request.method === "DELETE") {
    students.length = 0;
    return answer(204, {});
  }
  if (path === "/v1/me" && request.method === "DELETE") {
    if (body.confirm_email !== "ana@example.org") return answer(400, { error: { message: "not yours" } });
    return answer(204, {});
  }
  answer(404, { error: { message: "no such path" } });
});

let base = "";
let server: ReturnType<typeof createPlayground>;

before(async () => {
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  server = createPlayground(
    readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin", PLAYGROUND_DAILY_SESSIONS: "2" }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground`;
});
after(() => {
  server.close();
  platform.close();
});

const post = (path: string, body: unknown, cookie?: string) =>
  fetch(`${base}/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
const COOKIE = `aule_guardian=${TOKEN}`;

test("the page learns the Google client and that nobody is signed in", async () => {
  const response = await fetch(`${base}/api/account`);

  assert.deepEqual(await response.json(), { google_client_id: "client-1", providers: [], signed_in: false });
});

test("a Google credential the platform accepts signs the person in with a cookie only the server reads", async () => {
  const response = await post("signin", { credential: "good" });

  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie") ?? "";
  assert.match(cookie, new RegExp(`^aule_guardian=${TOKEN}; Max-Age=2592000; Path=/playground/; HttpOnly; Secure; SameSite=Strict$`));
  // The page is told who it is and never sees the session.
  const body = await response.json();
  assert.deepEqual(body, {
    google_client_id: "client-1",
    providers: [],
    signed_in: true,
    name: "Ana",
    students: [],
    subjects: null,
    plan: null,
    team: false,
  });
  assert.ok(!JSON.stringify(body).includes(TOKEN));
});

test("a guardian who gave no name is told to the page with none, so the home greets them without one", async () => {
  named = false;
  try {
    const response = await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } });
    const body = (await response.json()) as { signed_in: boolean; name: string };
    assert.equal(body.signed_in, true);
    assert.equal(body.name, "");
  } finally {
    named = true;
  }
});

test("a Google sign-in says the page's language, which a new account keeps; Spanish for none", async () => {
  for (const [sent, expected] of [["en", "en"], [undefined, "es"], ["fr", "es"]] as const) {
    seen.length = 0;
    assert.equal((await post("signin", { credential: "good", ...(sent === undefined ? {} : { language: sent }) })).status, 200);
    assert.deepEqual(seen.find((call) => call.path === "/v1/auth/google")?.body, { credential: "good", language: expected });
  }
});

test("a credential the platform refuses signs nobody in", async () => {
  const response = await post("signin", { credential: "forged" });

  assert.equal(response.status, 403);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal((await post("signin", {})).status, 400);
});

test("a student is created only signed in, with a name, a grade and the guardian's yes", async () => {
  assert.equal((await post("student", { name: "Liam", grade: "P4", consent: true })).status, 401);
  assert.equal((await post("student", { name: "Liam", grade: "P4" }, COOKIE)).status, 400);
  assert.equal((await post("student", { name: " ", grade: "P4", consent: true }, COOKIE)).status, 400);
  assert.equal((await post("student", { name: "Liam", consent: true }, COOKIE)).status, 400);
  seen.length = 0;

  const response = await post("student", { name: " Liam ", grade: "P4", consent: true, language: "es" }, COOKIE);

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { id: STUDENT, name: "Liam" });
  assert.ok(seen.every((call) => call.auth === `Bearer ${TOKEN}`), "every call is the guardian's own");
  // The voice consent goes with the child. Nothing answered of what is kept, nothing recorded for it:
  // remembering is granted only on the guardian's own yes.
  assert.deepEqual(
    seen.filter((call) => call.method === "POST").map((call) => [call.path, (call.body as { consents?: unknown }).consents]),
    [["/v1/families/fam-1/children", { voice: true, policy_version: "playground-2026-11-v8" }]],
  );
});

test("a signed-in session is a student's, asked for as the guardian, and bounded per day", async () => {
  seen.length = 0;
  assert.equal((await post("session", { student_id: "nope" }, COOKIE)).status, 400);

  const first = await post("session", { student_id: STUDENT, language: "en" }, COOKIE);

  assert.equal(first.status, 200);
  assert.equal((await first.json()).session_id, "s-1");
  assert.deepEqual(seen.at(-1), {
    method: "POST",
    path: "/v1/sessions",
    auth: `Bearer ${TOKEN}`,
    body: { audience: "child", progressive_board: true, language: "en", child_id: STUDENT },
  });
  assert.equal((await post("session", { student_id: STUDENT }, COOKIE)).status, 200);
  const third = await post("session", { student_id: STUDENT }, COOKIE);
  assert.equal(third.status, 429);
  assert.deepEqual(await third.json(), { error: "daily_limit" });
});

test("free access bypasses the page's daily cap but still needs sign-in", async () => {
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  const free = createPlayground(readSettings({
    ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin",
    PLAYGROUND_DAILY_SESSIONS: "1", AULE_FREE_ACCESS: "1",
  }));
  await new Promise<void>((resolve) => free.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${(free.address() as AddressInfo).port}/playground/api/session`;
  try {
    const start = (cookie?: string) => fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ student_id: STUDENT, language: "es" }),
    });
    assert.equal((await start()).status, 401);
    for (let i = 0; i < 4; i++) assert.equal((await start(COOKIE)).status, 200);
  } finally {
    free.close();
  }
});

test("signing out ends the platform session and clears the cookie", async () => {
  seen.length = 0;

  const response = await post("signout", {}, COOKIE);

  assert.match(response.headers.get("set-cookie") ?? "", /^aule_guardian=; Max-Age=0;/);
  assert.equal(seen[0]?.path, "/v1/auth/signout");
});

test("only a well-formed session cookie counts as signed in", () => {
  const request = (cookie: string) => ({ headers: { cookie } }) as IncomingMessage;

  assert.equal(guardianToken(request(`theme=dark; aule_guardian=${TOKEN}`)), TOKEN);
  assert.equal(guardianToken(request("aule_guardian=short")), null);
  assert.equal(guardianToken(request("")), null);
  assert.match(signedInCookie(TOKEN, "", 1), /Path=\/; HttpOnly; Secure; SameSite=Strict$/);
});

test("the daily limit counts per sign-in and starts over the next day", () => {
  let now = 0;
  const limit = new DailyLimit(1, () => now);

  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("a"), false);
  assert.equal(limit.take("b"), true);
  now = 86_400_000;
  assert.equal(limit.take("a"), true);
});

test("a day's session its tutor never started is given back, at most as many times as the day has", () => {
  let now = 0;
  const limit = new DailyLimit(1, () => now);

  // Nothing taken, nothing to give back.
  limit.giveBack("a");
  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("a"), false);
  limit.giveBack("a");
  assert.equal(limit.take("a"), true);
  // Starting and closing sessions at once has an end.
  limit.giveBack("a");
  assert.equal(limit.take("a"), false);
  // Another sign-in's is its own, and a new day starts over.
  limit.giveBack("b");
  assert.equal(limit.take("b"), true);
  now = 86_400_000;
  assert.equal(limit.take("a"), true);
  limit.giveBack("a");
  assert.equal(limit.take("a"), true);
});

test("a student is removed only signed in, as the guardian", async () => {
  assert.equal((await post("student/remove", { student_id: STUDENT })).status, 401);
  assert.equal((await post("student/remove", { student_id: "nope" }, COOKIE)).status, 400);
  seen.length = 0;

  const response = await post("student/remove", { student_id: STUDENT }, COOKIE);

  assert.equal(response.status, 200);
  assert.deepEqual(seen.at(-1), {
    method: "DELETE",
    path: `/v1/children/${STUDENT}`,
    auth: `Bearer ${TOKEN}`,
    body: null,
  });
});

test("the account is erased only with the address typed again, and the cookie goes with it", async () => {
  assert.equal((await post("account/erase", { email: "ana@example.org" })).status, 401);
  assert.equal((await post("account/erase", {}, COOKIE)).status, 400);
  const wrong = await post("account/erase", { email: "otra@example.org" }, COOKIE);
  assert.equal(wrong.status, 400);
  assert.deepEqual(await wrong.json(), { error: "wrong_email" });
  assert.equal(wrong.headers.get("set-cookie"), null);

  const response = await post("account/erase", { email: " ana@example.org " }, COOKIE);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { signed_in: false, erased: true });
  assert.match(response.headers.get("set-cookie") ?? "", /^aule_guardian=; Max-Age=0;/);
  assert.deepEqual(seen.at(-1)?.body, { confirm_email: "ana@example.org" });
});

test("a start the platform refused is not one of the day's sessions, however many are refused", () => {
  const limit = new DailyLimit(1, () => Date.UTC(2026, 10, 30, 15));
  const token = "ab".repeat(32);
  for (let refused = 0; refused < 10; refused += 1) {
    assert.equal(limit.take(token), true, `attempt ${refused + 1}`);
    limit.undo(token);
  }
  // Nothing to undo is nothing undone: the count never goes below none.
  limit.undo(token);
  limit.undo("cd".repeat(32));
  assert.equal(limit.take(token), true);
  assert.equal(limit.take(token), false, "the day's one session, once it is opened");
});
