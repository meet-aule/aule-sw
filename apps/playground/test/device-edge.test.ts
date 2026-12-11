// The devices' Worker: the three sign-in routes go to the platform and the
// voice socket to the device bridge, each through its own tunnel binding, with
// the Worker's secret, counted per client, never kept, and nothing else at
// all. The bindings are stood in for by objects with `fetch` and `limit`.
import assert from "node:assert/strict";
import { test } from "node:test";

import device from "../../../infra/edge/src/device.ts";

type Forwarded = { url: string; method: string; headers: Record<string, string>; body: string | null };

const HOST = "https://device.meetaule.com";
const SECRET = "ed".repeat(32);
const UPGRADE = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13" };

/** Stands in for a VPC service: what it was handed, answered with `reply`. */
function service(reply: (request: Request) => Response = () => Response.json({ ok: true }, { headers: { "Cache-Control": "public, max-age=600" } })) {
  return {
    asked: [] as Forwarded[],
    async fetch(request: Request | string) {
      assert.ok(request instanceof Request, "the Worker hands the binding a Request, which carries a socket's upgrade");
      this.asked.push({ url: request.url, method: request.method, headers: Object.fromEntries(request.headers), body: request.body ? await request.text() : null });
      return reply(request);
    },
  };
}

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

const environment = () => ({
  EDGE_SECRET: SECRET,
  PLATFORM: service(),
  BRIDGE: service(),
  DEVICE_CHECKIN: limiter(30),
  DEVICE_SESSION: limiter(10),
});

const checkIn = (client = "203.0.113.5", path = "/ota/", more = {}) =>
  new Request(HOST + path, {
    method: "POST",
    headers: { "content-type": "application/json", "serial-number": "SYNTHETIC-1", "cf-connecting-ip": client, ...more },
    body: '{"application":{"version":"0.0.2"}}',
  });
const socket = (client = "203.0.113.5", path = "/v1/", more = {}) =>
  new Request(HOST + path, { headers: { ...UPGRADE, authorization: "Bearer room-token", "protocol-version": "1", "cf-connecting-ip": client, ...more } });

test("each sign-in route goes to the platform's port and the socket to the bridge's, through its own binding", async () => {
  for (const [request, binding, inside] of [
    [checkIn(), "PLATFORM", "http://127.0.0.1:8091/ota/"],
    [checkIn(undefined, "/ota/activate"), "PLATFORM", "http://127.0.0.1:8091/ota/activate"],
    [checkIn(undefined, "/ota/session"), "PLATFORM", "http://127.0.0.1:8091/ota/session"],
    [socket(), "BRIDGE", "http://127.0.0.1:8095/v1/"],
    [socket(undefined, "/v1"), "BRIDGE", "http://127.0.0.1:8095/v1"],
    [new Request(`${HOST}/healthz`), "BRIDGE", "http://127.0.0.1:8095/healthz"],
  ] as const) {
    const env = environment();
    const path = new URL(request.url).pathname;
    const answer = await device.fetch(request, env);
    assert.equal(answer.status, 200, path);
    const other = binding === "PLATFORM" ? "BRIDGE" : "PLATFORM";
    assert.equal(env[other].asked.length, 0, path);
    const [asked] = env[binding].asked;
    assert.equal(asked.url, inside, path);
    assert.equal(asked.method, request.method, path);
    assert.equal(asked.headers["x-edge-secret"], SECRET, path);
    if (request.method === "POST") {
      assert.equal(asked.body, '{"application":{"version":"0.0.2"}}', path);
      assert.equal(asked.headers["serial-number"], "SYNTHETIC-1", path);
    }
    // The server's answer is the device's alone: never kept, whatever the server said.
    assert.equal(answer.headers.get("cache-control"), "no-store", path);
    assert.equal(answer.headers.get("strict-transport-security"), "max-age=31536000", path);
  }
});

test("the socket's upgrade and its bearer reach the bridge; the secret is the Worker's and cookies go", async () => {
  const env = environment();
  await device.fetch(socket(undefined, "/v1/", { "x-edge-secret": "the visitor's own", cookie: "_ga=1; aule_session=2" }), env);
  const [asked] = env.BRIDGE.asked;
  for (const [name, value] of Object.entries(UPGRADE)) assert.equal(asked.headers[name], value, name);
  assert.equal(asked.headers.authorization, "Bearer room-token");
  assert.equal(asked.headers["protocol-version"], "1");
  assert.equal(asked.headers["x-edge-secret"], SECRET);
  assert.equal(asked.headers.cookie, undefined);
});

test("a WebSocket's 101 comes back as the bridge gave it: the very answer, socket and all", async () => {
  // Node cannot build a 101 Response; a Worker's has its socket in `webSocket`, which a copy would lose.
  const opened = new Response(null, { headers: UPGRADE });
  Object.defineProperties(opened, { status: { value: 101 }, webSocket: { value: {} } });
  const env = { ...environment(), BRIDGE: service(() => opened) };
  assert.equal(await device.fetch(socket(), env), opened);
});

test("plain http and ws are refused at the edge, without the https-only header, and reach nobody", async () => {
  for (const request of [
    new Request("http://device.meetaule.com/ota/", { method: "POST", body: "{}" }),
    new Request("http://device.meetaule.com/v1/", { headers: { ...UPGRADE, authorization: "Bearer room-token" } }),
  ]) {
    const env = environment();
    const answer = await device.fetch(request, env);
    assert.equal(answer.status, 426);
    assert.deepEqual((await answer.json()).error.code, "https_required");
    assert.equal(answer.headers.get("location"), null);
    assert.equal(answer.headers.get("strict-transport-security"), null);
    assert.equal(answer.headers.get("cache-control"), "no-store");
    assert.equal(env.PLATFORM.asked.length + env.BRIDGE.asked.length, 0);
  }
});

test("any other address, method or shape is answered at the edge and reaches nobody", async () => {
  for (const [request, status, code] of [
    [new Request(`${HOST}/`), 404, "not_found"],
    [checkIn(undefined, "//ota/"), 404, "not_found"],
    [checkIn(undefined, "/ota"), 404, "not_found"],
    [checkIn(undefined, "/ota/session/"), 404, "not_found"],
    [checkIn(undefined, "/v1/devices"), 404, "not_found"],
    [checkIn(undefined, "/session/api/session"), 404, "not_found"],
    [new Request(`${HOST}/firmware/aule-v0.2-0.0.2.ota.bin`), 404, "not_found"],
    [checkIn(undefined, "/ota/?access_token=x"), 400, "query_not_supported"],
    [socket(undefined, "/v1/?access_token=room-token"), 400, "query_not_supported"],
    [new Request(`${HOST}/ota/`), 405, "method_not_allowed"],
    [new Request(`${HOST}/ota/session`, { method: "PUT", body: "{}" }), 405, "method_not_allowed"],
    [new Request(`${HOST}/v1/`, { method: "POST", body: "x" }), 405, "method_not_allowed"],
    [new Request(`${HOST}/v1/`, { headers: { authorization: "Bearer room-token" } }), 426, "websocket_required"],
    [checkIn(undefined, "/ota/session", { "content-length": "16385" }), 413, "body_too_large"],
  ] as const) {
    const env = environment();
    const answer = await device.fetch(request, env);
    const where = `${request.method} ${request.url}`;
    assert.equal(answer.status, status, where);
    assert.equal((await answer.json()).error.code, code, where);
    assert.equal(answer.headers.get("cache-control"), "no-store", where);
    assert.equal(env.PLATFORM.asked.length + env.BRIDGE.asked.length, 0, where);
    assert.equal(env.DEVICE_CHECKIN.keys.length + env.DEVICE_SESSION.keys.length, 0, where);
  }
});

test("without its secret or its way to the server it forwards nothing", async () => {
  for (const [missing, request] of [["EDGE_SECRET", checkIn()], ["PLATFORM", checkIn()], ["BRIDGE", socket()]] as const) {
    const env = environment();
    const answer = await device.fetch(request, { ...env, [missing]: undefined });
    assert.equal(answer.status, 503, missing);
    assert.equal((await answer.json()).error.code, "unavailable", missing);
    assert.equal(env.PLATFORM.asked.length + env.BRIDGE.asked.length, 0, missing);
  }
});

test("a tunnel that cannot be reached is a 502 of the Worker's own, and its log line names only the kind of error", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const down = { fetch: async () => { throw new TypeError("destination_unavailable http://127.0.0.1:8091/ota/session"); } };
  const answer = await device.fetch(checkIn(undefined, "/ota/session"), { ...environment(), PLATFORM: down });
  assert.equal(answer.status, 502);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.equal(logged.mock.callCount(), 1);
  const line = logged.mock.calls[0].arguments.join(" ");
  assert.match(line, /TypeError/);
  assert.doesNotMatch(line, /127\.0\.0\.1|ota|SYNTHETIC/);
});

test("a client may check in and activate thirty times a minute, and ask for ten sessions and sockets together; the next is told to wait", async () => {
  const env = environment();
  for (let request = 0; request < 30; request += 1) {
    const answer = await device.fetch(checkIn(undefined, request % 2 ? "/ota/activate" : "/ota/"), env);
    assert.equal(answer.status, 200, `check-in ${request + 1}`);
  }
  for (let request = 0; request < 10; request += 1) {
    const answer = await device.fetch(request % 2 ? socket() : checkIn(undefined, "/ota/session"), env);
    assert.equal(answer.status, 200, `session ${request + 1}`);
  }
  for (const request of [checkIn(), checkIn(undefined, "/ota/activate"), checkIn(undefined, "/ota/session"), socket()]) {
    const refused = await device.fetch(request, env);
    assert.equal(refused.status, 429, request.url);
    assert.equal(refused.headers.get("retry-after"), "60");
    assert.equal(refused.headers.get("cache-control"), "no-store");
    assert.deepEqual((await refused.json()).error.code, "too_many_requests");
  }
  assert.equal(env.PLATFORM.asked.length, 35);
  assert.equal(env.BRIDGE.asked.length, 5);
  // Another client has its own count; the bridge's health is not counted.
  assert.equal((await device.fetch(checkIn("198.51.100.7"), env)).status, 200);
  assert.equal((await device.fetch(new Request(`${HOST}/healthz`), env)).status, 200);
});

test("a client is its IPv4 address, or its IPv6 /64, and a count that cannot be made holds nobody up", async (t) => {
  const env = environment();
  await device.fetch(checkIn("2001:db8:aa:bb:1:2:3:4"), env);
  await device.fetch(checkIn("2001:0db8:00aa:00bb::9"), env);
  await device.fetch(checkIn(""), env);
  assert.deepEqual(env.DEVICE_CHECKIN.keys, ["2001:db8:aa:bb::/64", "2001:db8:aa:bb::/64", "unknown"]);

  const logged = t.mock.method(console, "error", () => {});
  const broken = { limit: async () => { throw new Error("unavailable"); } };
  const answer = await device.fetch(checkIn(), { ...environment(), DEVICE_CHECKIN: broken });
  assert.equal(answer.status, 200);
  assert.equal(logged.mock.callCount(), 1);
});
