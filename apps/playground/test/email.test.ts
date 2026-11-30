import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const TOKEN = "e1".repeat(32);

// Stands in for the platform: codes go out for any address; 123456 is right,
// and ana@example.org already has an account.
const asked: { path: string; body: Record<string, unknown> }[] = [];
// Who each code request was said to be for, and with whose token.
const named: { client: string | string[] | undefined; authorization: string | undefined }[] = [];
const platform = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  const body = text ? JSON.parse(text) : {};
  const path = request.url ?? "";
  const answer = (status: number, value?: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(value === undefined ? "" : JSON.stringify(value));
  };
  if (path === "/v1/auth/providers") return answer(200, { google: null, github: null, meta: null, apple: null, email: true });
  if (path === "/v1/auth/start") {
    asked.push({ path, body });
    named.push({ client: request.headers["x-aule-client"], authorization: request.headers.authorization });
    // As the platform does once a named client has had its hour's codes.
    if (body.email === "muchos@example.org") return answer(429, { error: { code: "too_many_requests", message: "too many sign-in codes asked for; try again later" } });
    return answer(204);
  }
  if (path === "/v1/auth/verify") {
    asked.push({ path, body });
    if (body.code !== "123456") return answer(403, { error: { message: "that code is wrong or has expired" } });
    if (body.email !== "ana@example.org" && !body.name) {
      return answer(400, { error: { message: "name is needed to create the account" } });
    }
    return answer(200, { token: TOKEN, expires_in_days: 30 });
  }
  if (path === "/v1/me") return answer(200, { guardian: { name: "Ana" }, family_id: "f", children: [] });
  if (path === "/v1/me/plan") return answer(200, { plan: "trial", ends_at: null, used: 0, allowed: 1, left: 1, team: false });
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

const post = (path: string, body: unknown) =>
  fetch(`${base}/api/signin/email/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("the page is told that a code can be emailed", async () => {
  const account = await (await fetch(`${base}/api/account`)).json();
  assert.deepEqual(account.providers, ["email"]);
});

test("a code goes out only for something that looks like an address", async () => {
  asked.length = 0;
  assert.equal((await post("start", { email: "not an address" })).status, 400);
  const sent = await post("start", { email: " ana@example.org " });
  assert.deepEqual([sent.status, await sent.json()], [200, { sent: true }]);
  assert.deepEqual(asked, [{ path: "/v1/auth/start", body: { email: "ana@example.org", language: "es" } }]);
});

test("the code is written, and a new account kept, in the page's language; Spanish for none or one it does not have", async () => {
  for (const [sent, expected] of [["en", "en"], ["es", "es"], [undefined, "es"], ["fr", "es"], [7, "es"]] as const) {
    asked.length = 0;
    const more = sent === undefined ? {} : { language: sent };
    assert.equal((await post("start", { email: "luis@example.org", ...more })).status, 200);
    assert.equal((await post("verify", { email: "luis@example.org", code: "123456", name: "Luis", ...more })).status, 200);
    assert.deepEqual(asked, [
      { path: "/v1/auth/start", body: { email: "luis@example.org", language: expected } },
      { path: "/v1/auth/verify", body: { email: "luis@example.org", code: "123456", language: expected, name: "Luis" } },
    ]);
  }
});

test("the right code signs the person in with the usual cookie; a wrong one does not", async () => {
  const wrong = await post("verify", { email: "ana@example.org", code: "000000" });
  assert.deepEqual([wrong.status, await wrong.json()], [403, { error: "wrong_code" }]);
  assert.equal((await post("verify", { email: "ana@example.org", code: "12345" })).status, 400);

  const right = await post("verify", { email: "ana@example.org", code: "123456" });
  assert.equal(right.status, 200);
  assert.match(right.headers.get("set-cookie") ?? "", new RegExp(`^aule_guardian=${TOKEN};`));
  assert.equal((await right.json()).signed_in, true);
});

test("a new address is asked for a name, and gets an account with it", async () => {
  const unnamed = await post("verify", { email: "luis@example.org", code: "123456" });
  assert.deepEqual([unnamed.status, await unnamed.json()], [400, { error: "name_needed" }]);
  const named = await post("verify", { email: "luis@example.org", code: "123456", name: " Luis " });
  assert.equal(named.status, 200);
  assert.equal(asked.at(-1)?.body.name, "Luis");
});

test("a code request names its client to the platform: a keyed hash of the address the Worker passed, beside the operator's token", async () => {
  const start = async (email: string, headers: Record<string, string> = {}) => {
    named.length = 0;
    const response = await fetch(`${base}/api/signin/email/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ email }),
    });
    assert.equal(response.status, 200, JSON.stringify(headers));
    assert.equal(named.length, 1);
    return named[0]!;
  };
  // The tests reach the server from this machine, as the tunnel does.
  const first = await start("ana@example.org", { "X-Aule-Client-IP": "203.0.113.5" });
  assert.match(String(first.client), /^[0-9a-f]{64}$/);
  // The platform reads the name only beside the operator's token: this call's own.
  assert.equal(first.authorization, "Bearer admin");
  // Not the address, and not a hash anyone could make from it.
  assert.ok(!String(first.client).includes("203.0.113.5"));
  assert.notEqual(first.client, createHash("sha256").update("203.0.113.5").digest("hex"));

  // The same client whatever address it writes, and another client another name.
  assert.equal((await start("luis@example.org", { "X-Aule-Client-IP": "203.0.113.5" })).client, first.client);
  assert.notEqual((await start("ana@example.org", { "X-Aule-Client-IP": "203.0.113.6" })).client, first.client);
  // An IPv6 client is its /64, however the rest is written.
  const home = (await start("ana@example.org", { "X-Aule-Client-IP": "2001:db8:1:2:abcd::1" })).client;
  assert.match(String(home), /^[0-9a-f]{64}$/);
  assert.equal((await start("ana@example.org", { "X-Aule-Client-IP": "2001:0DB8:0001:0002::9" })).client, home);
  assert.notEqual((await start("ana@example.org", { "X-Aule-Client-IP": "2001:db8:1:3::9" })).client, home);

  // With no address passed, or none that is one, nobody is named: the address's own limit stands alone, as before.
  const noAddress: Record<string, string>[] = [{}, { "X-Aule-Client-IP": "" }, { "X-Aule-Client-IP": "unknown" }, { "X-Aule-Client-IP": "203.0.113.5, 198.51.100.7" }];
  for (const headers of noAddress) {
    assert.equal((await start("ana@example.org", headers)).client, undefined, JSON.stringify(headers));
  }
  // No other header names a client: not Cloudflare's, which only the Worker reads, nor one a browser could add.
  const otherHeaders: Record<string, string>[] = [
    { "CF-Connecting-IP": "203.0.113.5" },
    { "X-Forwarded-For": "203.0.113.5" },
    { "X-Real-IP": "203.0.113.5" },
    { "X-Client-IP": "203.0.113.5" },
    { "X-Aule-Client": "a".repeat(64) },
  ];
  for (const headers of otherHeaders) {
    assert.equal((await start("ana@example.org", headers)).client, undefined, JSON.stringify(headers));
  }
});

test("a client that has had its hour's codes is told so in the words the page has, not that its address is wrong", async () => {
  const response = await fetch(`${base}/api/signin/email/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Aule-Client-IP": "203.0.113.5" },
    body: JSON.stringify({ email: "muchos@example.org", language: "en" }),
  });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: "too_many_attempts" });
  assert.equal(response.headers.get("cache-control"), "no-store");
});
