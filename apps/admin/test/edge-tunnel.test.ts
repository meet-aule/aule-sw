// The console's Worker in front of the real console, joined as the tunnel
// joins them: the Worker's requests arrive at the console from the loopback
// address. The console must go on telling its Worker by the secret and its
// clients by the address Cloudflare saw, never by where a request arrives from.
import assert from "node:assert/strict";
import { after, test } from "node:test";

import admin from "../../../infra/edge/src/admin.ts";
import { VERSION } from "../src/build.ts";
import { COMMIT, EDGE_SECRET, FakePlatform, PUBLIC_URL, STRANGER, TEAM, startConsole } from "./fake-platform.ts";

const platform = await new FakePlatform().listen();
after(() => platform.close());

const A = "203.0.113.5";
const B = "198.51.100.7";

test("through the tunnel the console knows its Worker by the secret and counts the client Cloudflare saw, not this machine", async () => {
  const gated = await startConsole(platform, {}, { ADMIN_EDGE_SECRET: EDGE_SECRET });
  // Stands in for the binding: what the Worker sends to the console's port
  // inside the tunnel reaches the real console, from this machine's own address.
  const tunnel = {
    fetch(input: Request | string, init: RequestInit = {}) {
      assert.ok(typeof input === "string");
      const url = new URL(input);
      assert.equal(url.origin, "http://127.0.0.1:8092", "the Worker names the console's own port, and nothing else");
      return fetch(`${gated.base}${url.pathname}${url.search}`, { ...init, ...(init.body ? { duplex: "half" } : {}) });
    },
  };
  // What a browser might add to pass for the Worker or for another client.
  const forged = { "x-edge-secret": "forged", "x-client-ip": B };
  const visit = (path: string, client: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
    admin.fetch(new Request(`${PUBLIC_URL}${path}`, { ...init, headers: { ...forged, ...init.headers, "cf-connecting-ip": client } }), { EDGE_SECRET, ORIGIN: tunnel });
  const start = (email: string, client: string) =>
    visit("/api/signin/start", client, { method: "POST", headers: { "content-type": "application/json", origin: PUBLIC_URL }, body: JSON.stringify({ email }) });
  try {
    // The Worker's request is answered: it carries the secret, whatever the browser sent in its place.
    const page = await visit("/signin", A);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
    await page.arrayBuffer();

    // Every request here arrives from 127.0.0.1. The limits still tell clients
    // apart: three codes an hour for an address and a client, and A's are A's.
    for (let request = 0; request < 3; request += 1) assert.equal((await start(TEAM, A)).status, 202);
    const fourth = await start(TEAM, A);
    assert.deepEqual([fourth.status, await fourth.json()], [429, { error: "too_many" }]);
    assert.equal(fourth.headers.get("strict-transport-security"), "max-age=31536000");
    // A named B in a header of its own (forged): it was not believed, or this would have gone through.
    assert.equal((await start(TEAM, B)).status, 202, "another client is not held back by A, nor by sharing this machine's address");
    assert.equal((await start(STRANGER, A)).status, 202, "nor is another address from the same client");

    // Straight to the console from this machine, without the Worker: nothing but the health probe.
    const directHeaders: Record<string, string>[] = [{}, forged, { "x-client-ip": A }];
    for (const headers of directHeaders) {
      for (const path of ["/", "/signin", "/api/families", "/robots.txt"]) {
        const refused = await fetch(`${gated.base}${path}`, { headers });
        assert.deepEqual([refused.status, await refused.json()], [404, { error: "not_found" }], path);
      }
      const posted = await fetch(`${gated.base}/api/signin/start`, {
        method: "POST", headers: { ...headers, "content-type": "application/json", origin: PUBLIC_URL }, body: JSON.stringify({ email: TEAM }),
      });
      assert.equal(posted.status, 404);
    }
    const health = await fetch(`${gated.base}/healthz`);
    assert.deepEqual(await health.json(), { ok: true, version: VERSION, commit: COMMIT });
  } finally {
    gated.close();
  }
});
