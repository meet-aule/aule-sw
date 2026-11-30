// The page's Worker in front of the real server, joined as the tunnel joins
// them: the Worker's request arrives at the server from the loopback address,
// where until now only the app's API connector did. What the server refused
// from the internet it must still refuse: the app's API answers a loopback
// peer only with the Worker's credential, which the page's requests never carry.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";

import playground from "../../../infra/edge/src/playground.js";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const CREDENTIAL = "01".repeat(32);
const BEARER = `Bearer ${"ab".repeat(32)}`;
const PUBLIC = "https://playground.meetaule.com";

// Stands in for the platform: it answers anything, so a request that got as
// far as the app's API shows as one it was asked.
const reached = [];
const platform = createServer(async (request, response) => {
  for await (const _ of request) { /* drain */ }
  reached.push(`${request.method} ${request.url}`);
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end('{"guardian":{"name":"Ana"},"family_id":"f","children":[]}');
});
let server;
let own = "";
// Stands in for the binding: whatever the Worker sends to the server's port
// inside the tunnel reaches the real server, from this machine's own address.
const tunnel = {
  asked: [],
  fetch(input, init) {
    const url = new URL(input);
    assert.equal(url.origin, "http://127.0.0.1:8090", "the Worker names the server's own port, and nothing else");
    this.asked.push({ path: url.pathname + url.search, credential: new Headers(init.headers).get("x-aule-mobile-origin") });
    return fetch(`${own}${url.pathname}${url.search}`, { ...init, ...(init.body ? { duplex: "half" } : {}) });
  },
};

before(async () => {
  await new Promise((resolve) => platform.listen(0, "127.0.0.1", resolve));
  server = createPlayground(readSettings({
    ...COMPLETE,
    AULE_PLATFORM_URL: `http://127.0.0.1:${platform.address().port}`,
    AULE_ADMIN_TOKEN: "operator",
    PLAYGROUND_BASE_PATH: "/session",
    PLAYGROUND_PUBLIC_URL: PUBLIC,
    MOBILE_API_ORIGIN_SECRET: CREDENTIAL,
  }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  own = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); platform.close(); });
beforeEach(() => { reached.length = 0; tunnel.asked.length = 0; });

// The Worker as deployed for the change-over, with no setting for the app's
// API: what it sends that way is refused at the edge, so anything the platform
// is asked here came through the tunnel.
const visit = (path, init) => playground.fetch(new Request(PUBLIC + path, init), { ORIGIN: tunnel });

test("the stand-ins are joined as in production: from loopback, with the Worker's credential, the app's API answers", async () => {
  const direct = await fetch(`${own}/session/api/v1/me`, { headers: { authorization: BEARER, "x-aule-mobile-origin": CREDENTIAL } });
  assert.equal(direct.status, 200);
  assert.deepEqual(reached, ["GET /v1/me"]);
  // And the page itself is served through the tunnel.
  const page = await visit("/session/healthz");
  assert.equal(page.status, 200);
  assert.equal((await page.json()).ok, true);
  assert.deepEqual(tunnel.asked, [{ path: "/session/healthz", credential: null }]);
});

test("from loopback without the credential the app's API is closed, as it was to the internet", async () => {
  for (const headers of [{}, { authorization: BEARER }, { authorization: BEARER, "x-aule-mobile-origin": "02".repeat(32) }]) {
    for (const path of ["/session/api/v1/me", "/session/api/v1/auth/start", "/session//api/v1/me"]) {
      const refused = await fetch(own + path, { headers });
      assert.equal(refused.status, 404, path);
      assert.deepEqual(await refused.json(), { error: { code: "not_found", message: "route not found" } });
    }
  }
  assert.deepEqual(reached, []);
});

test("nothing the page's Worker sends through the tunnel reaches the app's API, even carrying the credential and a bearer", async () => {
  // Every spelling of the API's address: the ones the Worker reads as the
  // API's go its own protected way (unset here, so refused at the edge), and
  // the others go through the tunnel without the credential, to a server that
  // reads them as the Worker did.
  const spellings = [
    "/session/api/v1/me",
    "/session/api/v1",
    "/session//api//v1//me",
    "/session/./api/v1/me",
    "/session/x/../api/v1/me",
    "/session/api/v1/../v1/me",
    "/session\\api\\v1\\me",
    "/session/api/%76%31/me",
    "/session/api/v%31/me",
    "/session/API/V1/me",
    "/session/api/v1%2Fme",
    "/session/api%2Fv1/me",
    "/session%2Fapi/v1/me",
    "/session/api/v1;x/me",
    "/session/api/v1%00/me",
    "/session/api/v1%20/me",
    "/session/api/v10/me",
    "/api/v1/me",
    "/session/session/api/v1/me",
    "/session/api/v1/me?x=/session/api/v1/me",
  ];
  for (const method of ["GET", "POST"]) {
    for (const path of spellings) {
      const before = tunnel.asked.length;
      const answer = await visit(path, {
        method,
        headers: { authorization: BEARER, "x-aule-mobile-origin": CREDENTIAL, "content-type": "application/json", cookie: `aule_guardian=${"ab".repeat(32)}` },
        body: method === "POST" ? "{}" : undefined,
      });
      const what = `${method} ${path}`;
      const body = await answer.text();
      assert.ok([404, 405, 503].includes(answer.status), `${what}: ${answer.status}`);
      assert.ok(!body.includes("Ana"), what);
      for (const sent of tunnel.asked.slice(before)) {
        assert.equal(sent.credential, null, `${what}: the credential a caller names is taken out`);
        // What went through the tunnel is nothing the server reads as the API's.
        assert.ok(!sent.path.replace(/\/{2,}/g, "/").startsWith("/session/api/v1/"), `${what}: went as ${sent.path}`);
      }
    }
  }
  assert.deepEqual(reached, [], "the platform was never asked");
  assert.ok(tunnel.asked.length > 0, "and some of these did go through the tunnel, to be refused by the server");
});
