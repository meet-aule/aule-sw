// The page's Worker limits a sign-in's two steps for each client address:
// codes asked for and codes tried, the page's and the app's alike. The
// rate-limit binding is stood in for by an object with `limit`, which counts
// per key as Cloudflare's does within one location.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import playground from "../../../infra/edge/src/playground.ts";

const PAGE = "https://playground.meetaule.com";
const HTTPS_ONLY = "max-age=31536000";
type Env = Parameters<typeof playground.fetch>[1];

const MOBILE_ENV = {
  // The page's way to the server, the tunnel's binding: here it hands what it is asked to the test's own fetch.
  ORIGIN: { fetch: (input: Request | string, init?: RequestInit) => globalThis.fetch(input, init) },
  MOBILE_API_ORIGIN: "https://protected-origin.example.test",
  MOBILE_API_ORIGIN_SECRET: "01".repeat(32),
};

/** Stands in for a rate-limit binding: `most` a key in its window, and the keys it was asked about. */
function limiter(most: number) {
  const counts = new Map<string, number>();
  return {
    keys: [] as string[],
    async limit(options: { key: string }) {
      assert.deepEqual(Object.keys(options), ["key"]);
      this.keys.push(options.key);
      const count = (counts.get(options.key) ?? 0) + 1;
      counts.set(options.key, count);
      return { success: count <= most };
    },
  };
}

const bindings = () => ({ SIGNIN: limiter(5), SIGNIN_CHECK: limiter(10) });

/** Counts what reaches the server, either way, and answers 200. */
function server(t: TestContext) {
  const reached: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Request | string) => {
    reached.push(String(input instanceof Request ? input.url : input));
    return new Response('{"sent":true}', { status: 200, headers: { "content-type": "application/json" } });
  });
  return reached;
}

const post = (path: string, client: string | null, env: Env, more: Record<string, string> = {}) =>
  playground.fetch(new Request(PAGE + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(client ? { "cf-connecting-ip": client } : {}), ...more },
    body: '{"email":"familia@example.test"}',
  }), env);

test("a client may ask for five codes a minute and try ten, on the page's routes and the app's together; the next is told to wait", async (t) => {
  const reached = server(t);
  for (const [first, second, binding, most, refusalOfFirst, refusalOfSecond] of [
    ["/session/api/signin/email/start", "/session/api/v1/auth/start", "SIGNIN", 5,
      { error: "too_many_attempts" }, { error: { code: "too_many_requests", message: "too many sign-in attempts; try again in a minute" } }],
    ["/session/api/v1/auth/verify", "/session/api/signin/email/verify", "SIGNIN_CHECK", 10,
      { error: { code: "too_many_requests", message: "too many sign-in attempts; try again in a minute" } }, { error: "too_many_attempts" }],
  ] as const) {
    const env = { ...MOBILE_ENV, ...bindings() };
    const before = reached.length;
    // The page's and the app's are one count: a client cannot have both.
    for (let request = 0; request < most; request += 1) {
      const answer = await post(request % 2 ? second : first, "203.0.113.5", env);
      assert.equal(answer.status, 200, `${binding}: request ${request + 1}`);
      assert.equal(answer.headers.get("retry-after"), null);
    }
    assert.equal(reached.length, before + most);
    for (const [path, body] of [[first, refusalOfFirst], [second, refusalOfSecond]] as const) {
      const refused = await post(path, "203.0.113.5", env);
      assert.equal(refused.status, 429, path);
      assert.equal(refused.headers.get("retry-after"), "60", path);
      assert.equal(refused.headers.get("cache-control"), "no-store", path);
      assert.equal(refused.headers.get("x-content-type-options"), "nosniff", path);
      assert.equal(refused.headers.get("strict-transport-security"), HTTPS_ONLY, path);
      assert.match(refused.headers.get("content-type") ?? "", /^application\/json/, path);
      // The page's own shape for the page, the platform's for the app.
      assert.deepEqual(await refused.json(), body, path);
    }
    assert.equal(reached.length, before + most, `${binding}: a refused request reaches no server`);
    // Another client is not held back, and neither is the other step for this one.
    assert.equal((await post(first, "198.51.100.7", env)).status, 200);
    const other = binding === "SIGNIN" ? "/session/api/signin/email/verify" : "/session/api/signin/email/start";
    assert.equal((await post(other, "203.0.113.5", env)).status, 200);
    assert.deepEqual([...new Set(env[binding].keys)], ["203.0.113.5", "198.51.100.7"]);
  }
});

test("a client is its IPv4 address, its IPv6 /64, or one shared unknown: never a header the request can write", async (t) => {
  server(t);
  const env = { ...MOBILE_ENV, ...bindings() };
  const start = "/session/api/signin/email/start";
  for (const [client, key] of [
    ["203.0.113.5", "203.0.113.5"],
    // One subscriber's /64, however the rest is written.
    ["2001:db8:1:2:abcd::1", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002::9", "2001:db8:1:2::/64"],
    ["2001:db8:1:3::9", "2001:db8:1:3::/64"],
    ["2001:db8::7", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["::ffff:203.0.113.5", "203.0.113.5"],
    // Cloudflare always names one; with none, or with something that is no address, everyone shares a count.
    [null, "unknown"],
    ["not an address", "unknown"],
    ["", "unknown"],
  ]) {
    await post(start, client, env, { "x-forwarded-for": "192.0.2.1", "x-client-ip": "192.0.2.2", "x-real-ip": "192.0.2.3", forwarded: "for=192.0.2.4" });
    assert.equal(env.SIGNIN.keys.at(-1), key, String(client));
  }
});

test("only a sign-in's two steps are counted, as the server reads their addresses", async (t) => {
  const reached = server(t);
  const env = { ...MOBILE_ENV, ...bindings() };
  const counted = () => env.SIGNIN.keys.length + env.SIGNIN_CHECK.keys.length;
  // Slashes are folded, as the server folds them: the same step, the same count.
  for (const path of ["/session//api/signin/email/start", "/session/api//signin//email/start", "/session//api/v1//auth/start"]) {
    await post(path, "203.0.113.5", env);
  }
  assert.equal(env.SIGNIN.keys.length, 3);
  // What the server does not read as a step is not one here: it answers 404 or 405 there, and costs no mail and no guess.
  const before = counted();
  for (const path of [
    "/session/api/signin/email/start/", "/session/api/signin/email/START", "/session/api/signin/email/%73tart", "/session/api/signin/email/start;x",
    "/api/signin/email/start", "/session/api/signin", "/session/api/signin/github/start", "/session/api/signout", "/session/api/session",
    "/session/api/v1/auth/google", "/session/api/v1/me", "/session/api/v10/auth/start", "/session/",
  ]) {
    assert.notEqual((await post(path, "203.0.113.5", env)).status, 429, path);
  }
  for (const method of ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]) {
    const answer = await playground.fetch(new Request(`${PAGE}/session/api/signin/email/start`, { method, headers: { "cf-connecting-ip": "203.0.113.5" } }), env);
    assert.notEqual(answer.status, 429, method);
  }
  assert.equal(counted(), before);
  assert.ok(reached.length > 0);
});

test("plain http is answered before anything is counted, and a Worker without the bindings limits nothing", async (t) => {
  const reached = server(t);
  const env = { ...MOBILE_ENV, ...bindings() };
  assert.equal((await playground.fetch(new Request("http://playground.meetaule.com/session/api/signin/email/start", { method: "POST", body: "{}" }), env)).status, 301);
  assert.equal((await playground.fetch(new Request("http://playground.meetaule.com/session/api/v1/auth/start", { method: "POST", body: "{}" }), env)).status, 403);
  assert.equal(env.SIGNIN.keys.length, 0);
  for (let request = 0; request < 12; request += 1) assert.equal((await post("/session/api/signin/email/start", "203.0.113.5", MOBILE_ENV)).status, 200);
  assert.equal(reached.length, 12);
});

test("a count that cannot be made holds nobody up, and one line says so with nothing of the request", async (t) => {
  const reached = server(t);
  const logged = t.mock.method(console, "error", () => {});
  const broken = { async limit() { throw new TypeError("rate limiter unavailable for 203.0.113.5"); } };
  const answer = await post("/session/api/signin/email/verify?code=secret-code", "203.0.113.5", { ...MOBILE_ENV, SIGNIN: broken, SIGNIN_CHECK: broken });
  assert.equal(answer.status, 200);
  assert.equal(reached.length, 1);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [["the sign-in limit could not be counted (TypeError); the request went on"]]);
});
