// A family reports what the AI said (src/ai-report.ts): the page's own origin,
// a signed-in guardian, and only the report's fixed fields reach the platform.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { reportOf } from "../src/ai-report.ts";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const TOKEN = "cd".repeat(32);
const SESSION = "0b9c1f2e-3d4a-4b5c-8d6e-7f8091a2b3c4";

let seen: { url: string; authorization: string | undefined; body: unknown }[] = [];
let status = 201;
const backend = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString();
  seen.push({ url: request.url!, authorization: request.headers.authorization, body: text ? JSON.parse(text) : null });
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(status < 300 ? { id: "r-1" } : { error: { code: "x", message: "refused" } }));
});

let page: ReturnType<typeof createPlayground>;
let base = "";
before(async () => {
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  page = createPlayground(
    readSettings({
      ...COMPLETE,
      AULE_PLATFORM_URL: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`,
      AULE_ADMIN_TOKEN: "operator-token-never-forwarded",
    }),
  );
  await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(page.address() as AddressInfo).port}/playground`;
});
after(() => {
  page.close();
  backend.close();
});
beforeEach(() => {
  seen = [];
  status = 201;
});

const send = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/ai-report`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `aule_guardian=${TOKEN}`, Origin: new URL(base).origin, ...headers },
    body: JSON.stringify(body),
  });

test("a report is a session, what, why and how long ago; nothing else is kept from what was sent", () => {
  assert.deepEqual(reportOf({ session_id: SESSION.toUpperCase(), about: "answer", reason: "offensive", shown_seconds_ago: 12 }), {
    sessionId: SESSION,
    body: { about: "answer", reason: "offensive", shown_seconds_ago: 12 },
  });
  // A summary has no time of its own, and words a page added never go on.
  assert.deepEqual(reportOf({ session_id: SESSION, about: "summary", reason: "wrong", shown_seconds_ago: 5, text: "Dijo algo" }), {
    sessionId: SESSION,
    body: { about: "summary", reason: "wrong" },
  });
  for (const bad of [
    { session_id: "s-1", about: "answer", reason: "wrong" },
    { session_id: SESSION, about: "memory", reason: "wrong" },
    { session_id: SESSION, about: "answer", reason: "boring" },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: -1 },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: 1.5 },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: 86_401 },
    { session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: "3" },
  ]) {
    assert.equal(reportOf(bad), null, JSON.stringify(bad));
  }
});

test("a signed-in guardian reports from the page's own origin, and only the fixed fields go on", async () => {
  const sent = await send({ session_id: SESSION, about: "answer", reason: "wrong", shown_seconds_ago: 40, text: "nunca" });
  assert.equal(sent.status, 201);
  assert.deepEqual(await sent.json(), { reported: true });
  assert.deepEqual(seen, [
    {
      url: `/v1/sessions/${SESSION}/reports`,
      authorization: `Bearer ${TOKEN}`,
      body: { about: "answer", reason: "wrong", shown_seconds_ago: 40 },
    },
  ]);
});

test("no guardian, another origin or a body that is not a report reaches nothing", async () => {
  const report = { session_id: SESSION, about: "summary", reason: "offensive" };
  assert.equal((await send(report, { Cookie: "" })).status, 401);
  assert.equal((await send(report, { Origin: "https://attacker.example" })).status, 403);
  assert.equal((await send({ ...report, about: "everything" })).status, 400);
  assert.equal((await fetch(`${base}/api/ai-report`)).status, 405);
  assert.equal(seen.length, 0);
});

test("what the platform refuses is said without its words", async () => {
  const report = { session_id: SESSION, about: "summary", reason: "offensive" };
  status = 404;
  const missing = await send(report);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "not_reported" });
  status = 429;
  assert.equal((await send(report)).status, 429);
});
