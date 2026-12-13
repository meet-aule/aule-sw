// A family reports what the AI said, through the page's server (src/ai-report.ts
// and its route in src/server.ts): a signed-in guardian, from the page's own
// origin, and only the report's fixed fields reach the platform, with that
// guardian's token. Every id and token here is invented.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test, type TestContext } from "node:test";

import { reportOf } from "../src/ai-report.ts";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const TOKEN = "cd".repeat(32);
const OPERATOR = "operator-token-never-forwarded";
const SESSION = "00000000-0000-4000-8000-0000000000a1";
const PUBLIC = "https://playground.example.org";

// --- the platform, stood in for ---------------------------------------------

let seen: { method: string; url: string; authorization: string | undefined; body: unknown }[] = [];
let status = 201;
const platform = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString();
  seen.push({ method: request.method ?? "", url: request.url ?? "", authorization: request.headers.authorization, body: text ? JSON.parse(text) : null });
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(status < 300 ? { id: "00000000-0000-4000-8000-0000000000f1" } : { error: { code: "refused", message: "the platform's own words" } }));
});

before(async () => {
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
});
after(() => platform.close());
beforeEach(() => {
  seen = [];
  status = 201;
});

/** The page's server, with the platform above unless `env` takes it away. */
async function open(t: TestContext, env: Record<string, string> = {}) {
  const server = createPlayground(
    readSettings({
      ...COMPLETE,
      AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}`,
      AULE_ADMIN_TOKEN: OPERATOR,
      PLAYGROUND_PUBLIC_URL: PUBLIC,
      ...env,
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground/api/ai-report`;
}

type Sent = { token?: string | null; origin?: string | null; type?: string };
/** The page: the sign-in cookie, its own Origin and JSON. */
const send = (api: string, body: unknown, { token = TOKEN, origin = PUBLIC, type = "application/json" }: Sent = {}) =>
  fetch(api, {
    method: "POST",
    headers: {
      "Content-Type": type,
      ...(token ? { Cookie: `aule_guardian=${token}` } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const ANSWER = { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: 40 };
const SUMMARY = { session_id: SESSION, about: "summary", reason: "offensive" };

test("a report is a session, what, why and how long ago; nothing else is kept from what was sent", () => {
  assert.deepEqual(reportOf({ session_id: SESSION.toUpperCase(), about: "answer", reason: "offensive", shown_seconds_ago: 12 }), {
    sessionId: SESSION,
    body: { about: "answer", reason: "offensive", shown_seconds_ago: 12 },
  });
  // An answer whose page did not say when it showed it goes on without a time.
  assert.deepEqual(reportOf({ session_id: SESSION, about: "answer", reason: "wrong" }), { sessionId: SESSION, body: { about: "answer", reason: "wrong" } });
  // A summary has no time of its own, and words a page added never go on.
  assert.deepEqual(reportOf({ session_id: SESSION, about: "summary", reason: "wrong", shown_seconds_ago: 5, text: "Una frase inventada" }), {
    sessionId: SESSION,
    body: { about: "summary", reason: "wrong" },
  });
  for (const bad of [
    {},
    { session_id: "s-1", about: "answer", reason: "wrong" },
    { session_id: `${SESSION}/../../metrics`, about: "answer", reason: "wrong" },
    { session_id: SESSION, about: "memory", reason: "wrong" },
    { session_id: SESSION, about: "answer", reason: "boring" },
    { session_id: SESSION, about: ["answer"], reason: "wrong" },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: -1 },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: 1.5 },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: 86_401 },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: "3" },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: null },
  ]) {
    assert.equal(reportOf(bad), null, JSON.stringify(bad));
  }
});

test("a signed-in guardian reports from the page's own origin: only the fixed fields go on, with the guardian's token", async (t) => {
  const api = await open(t);
  const sent = await send(api, { ...ANSWER, text: "Una frase inventada", student: "Prueba" });
  assert.equal(sent.status, 201);
  assert.deepEqual(await sent.json(), { reported: true });
  assert.deepEqual(seen, [
    {
      method: "POST",
      url: `/v1/sessions/${SESSION}/reports`,
      // The guardian's own, so the platform says whose session it is; never the operator's.
      authorization: `Bearer ${TOKEN}`,
      body: { about: "answer", reason: "wrong", shown_seconds_ago: 40 },
    },
  ]);
  seen = [];
  assert.equal((await send(api, SUMMARY)).status, 201);
  assert.deepEqual(seen.map((request) => request.body), [{ about: "summary", reason: "offensive" }]);
});

test("nobody signed in, another origin or none, or a body that is not a report reaches nothing", async (t) => {
  const api = await open(t);
  assert.equal((await send(api, SUMMARY, { token: null })).status, 401);
  // The operator's token is no sign-in: a cookie holds a guardian's session or nothing.
  assert.equal((await send(api, SUMMARY, { token: OPERATOR })).status, 401);
  for (const origin of ["https://attacker.example", "https://playground.example.org.attacker.example", "null", null]) {
    const refused = await send(api, SUMMARY, { origin });
    assert.equal(refused.status, 403, String(origin));
    assert.deepEqual(await refused.json(), { error: "wrong_origin" });
  }
  // A form another site posts cannot say it is JSON without asking first.
  assert.equal((await send(api, JSON.stringify(SUMMARY), { type: "text/plain" })).status, 400);
  assert.equal((await send(api, "{")).status, 400);
  assert.equal((await send(api, [SUMMARY])).status, 400);
  assert.equal((await send(api, { ...SUMMARY, about: "everything" })).status, 400);
  assert.equal((await send(api, { ...SUMMARY, session_id: "not-an-id" })).status, 400);
  // More than a report's few fields is not read at all.
  assert.equal((await send(api, { ...SUMMARY, text: "x".repeat(4000) })).status, 400);
  assert.equal((await fetch(api, { headers: { Cookie: `aule_guardian=${TOKEN}`, Origin: PUBLIC } })).status, 405);
  assert.equal(seen.length, 0);

  // Without a platform there is nobody to report to.
  const alone = await open(t, { AULE_PLATFORM_URL: "", AULE_ADMIN_TOKEN: "" });
  assert.equal((await send(alone, SUMMARY)).status, 401);
  assert.equal(seen.length, 0);
});

test("what the platform refuses is said by a name of the page's own", async (t) => {
  const api = await open(t);
  for (const [refusal, answered, error] of [
    // Another family's session, nobody's, or a summary the review has not written.
    [404, 404, "not_reported"],
    [403, 404, "not_reported"],
    [400, 404, "not_reported"],
    // The session has been reported as often as it can be.
    [429, 429, "too_many_reports"],
    // The sign-in ended since the page was drawn.
    [401, 401, "not_signed_in"],
  ] as const) {
    status = refusal;
    const response = await send(api, SUMMARY);
    assert.equal(response.status, answered, String(refusal));
    // The name alone: none of the platform's words about the session.
    assert.deepEqual(await response.json(), { error }, String(refusal));
  }
  // The platform failing is not a report taken.
  status = 500;
  const failed = await send(api, SUMMARY);
  assert.equal(failed.status, 502);
  assert.equal(((await failed.json()) as { error: string }).error, "platform");
});

test("a report leaves nothing in the server's log", async (t) => {
  const api = await open(t);
  const written: string[] = [];
  for (const method of ["log", "info", "warn", "error"] as const) {
    t.mock.method(console, method, (...words: unknown[]) => written.push(words.join(" ")));
  }
  assert.equal((await send(api, ANSWER)).status, 201);
  status = 404;
  assert.equal((await send(api, ANSWER)).status, 404);
  assert.equal((await send(api, { ...ANSWER, reason: "boring" })).status, 400);
  assert.deepEqual(written, []);
});
