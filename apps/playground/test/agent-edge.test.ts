// The hosted tutor's Worker: the agent API and nothing else, only with the
// Worker's key, which stops there. The binding is stood in for by an object.
import assert from "node:assert/strict";
import { test } from "node:test";

import agent from "../../../infra/edge/src/agent.ts";

const HOST = "https://agent.meetaule.com";
const KEY = "ab".repeat(32);
type Asked = { url: string; method: string; headers: Record<string, string>; body: string };

function environment(reply: () => Response = () => Response.json({ ok: true }, { headers: { "Cache-Control": "public" } })) {
  const asked: Asked[] = [];
  return {
    asked,
    AGENT_KEY: KEY,
    PLATFORM: {
      async fetch(input: Request | string) {
        assert.ok(input instanceof Request);
        asked.push({ url: input.url, method: input.method, headers: Object.fromEntries(input.headers), body: await input.text() });
        return reply();
      },
    },
  };
}

const ask = (path: string, method = "POST", more: Record<string, string> = {}) =>
  new Request(HOST + path, {
    method,
    headers: { "x-aule-agent-key": KEY, authorization: "Bearer synthetic", "content-type": "application/json", cookie: "a=b", "x-edge-secret": "forged", ...more },
    ...(method === "POST" ? { body: '{"turns":[]}' } : {}),
  });

test("the agent's routes reach the platform with the bearer and without the key, a cookie or another header", async () => {
  for (const [path, method] of [
    ["/v1/agent/session", "GET"],
    ["/v1/agent/session?homework=1", "GET"],
    ["/v1/agent/session/turns", "POST"],
    ["/v1/agent/session/homework/verify", "POST"],
    ["/v1/agent/session/end", "POST"],
  ] as const) {
    const env = environment();
    const answer = await agent.fetch(ask(path, method), env);
    assert.equal(answer.status, 200, path);
    assert.equal(answer.headers.get("cache-control"), "no-store", path);
    const [asked] = env.asked;
    assert.equal(asked!.url, `http://127.0.0.1:8091${path}`);
    assert.equal(asked!.method, method);
    assert.equal(asked!.headers.authorization, "Bearer synthetic");
    assert.equal(asked!.body, method === "POST" ? '{"turns":[]}' : "");
    for (const name of ["x-aule-agent-key", "cookie", "x-edge-secret"]) assert.equal(asked!.headers[name], undefined, name);
  }
});

test("without the key every address answers alike and nothing is forwarded", async () => {
  for (const key of ["", "wrong", KEY.slice(1), `${KEY}0`]) {
    for (const path of ["/v1/agent/session/turns", "/v1/admin/families"]) {
      const env = environment();
      assert.equal((await agent.fetch(ask(path, "POST", { "x-aule-agent-key": key }), env)).status, 401);
      assert.equal(env.asked.length, 0);
    }
  }
});

test("with the key, anything but the agent's own routes is refused", async () => {
  for (const [path, method, status] of [
    ["/v1/admin/families", "GET", 404],
    ["/v1/me", "GET", 404],
    ["/v1/agent/session/", "GET", 404],
    ["/v1/agent//session/turns", "POST", 404],
    ["/v1/agent/session/%2e%2e/%2e%2e/admin/families", "POST", 404],
    ["/v1/agent/session", "POST", 405],
    ["/v1/agent/session/turns", "GET", 405],
    ["/v1/agent/session?homework=1&x=2", "GET", 400],
    ["/v1/agent/session/turns?homework=1", "POST", 400],
  ] as const) {
    const env = environment();
    assert.equal((await agent.fetch(ask(path, method), env)).status, status, `${method} ${path}`);
    assert.equal(env.asked.length, 0, path);
  }
});

test("plain http, a missing key or binding and a body too large are refused; an outage is a 502 with nothing told", async (t) => {
  const env = environment();
  assert.equal((await agent.fetch(new Request("http://agent.meetaule.com/v1/agent/session"), env)).status, 426);
  assert.equal((await agent.fetch(ask("/v1/agent/session", "GET"), { ...env, AGENT_KEY: undefined })).status, 503);
  assert.equal((await agent.fetch(ask("/v1/agent/session", "GET"), { ...env, PLATFORM: undefined })).status, 503);
  assert.equal((await agent.fetch(ask("/v1/agent/session/turns", "POST", { "content-length": "3000000" }), env)).status, 413);
  assert.equal(env.asked.length, 0);

  const said = t.mock.method(console, "error", () => {});
  const down = environment(() => { throw new TypeError("Bearer synthetic"); });
  assert.equal((await agent.fetch(ask("/v1/agent/session/turns"), down)).status, 502);
  assert.ok(!String(said.mock.calls[0]!.arguments[0]).includes("synthetic"));
});

test("the platform's refusal reaches the tutor as it was", async () => {
  const env = environment(() => Response.json({ error: { code: "gone" } }, { status: 410 }));
  assert.equal((await agent.fetch(ask("/v1/agent/session/said"), env)).status, 410);
});
