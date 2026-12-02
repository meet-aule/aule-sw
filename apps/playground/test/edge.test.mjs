// The Workers in front of the server (infra/edge/src). The page's Worker turns
// the bare address into the session page and keeps the query, so a shared
// link's ?src= reaches the page. The mobile API has a dedicated origin.
// Other requests lose the analytics cookies shared by the brand site and shop.
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import admin from "../../../infra/edge/src/admin.js";
import livekit from "../../../infra/edge/src/livekit.js";
import playground from "../../../infra/edge/src/playground.js";

// Each Worker reaches its server through its ORIGIN binding, the tunnel, and no
// other way. Where a test only looks at what is sent on, this stands in for
// the binding: it hands the request to the test's own fetch, which records it.
// The tests of the tunnel itself use tunnel(), further down, which hands it to nobody.
const viaFetch = { fetch: (input, init) => globalThis.fetch(input, init) };
// Where each server is inside the tunnel: its own port on that machine.
const PAGE_INSIDE = "http://127.0.0.1:8090";
const LIVEKIT_INSIDE = "http://127.0.0.1:7880";
const CONSOLE_INSIDE = "http://127.0.0.1:8092";

test("the bare address opens the session page with its query, on the same site", async () => {
  for (const [address, location] of [
    ["https://playground.meetaule.com/", "https://playground.meetaule.com/session/"],
    ["https://playground.meetaule.com/?src=cesar", "https://playground.meetaule.com/session/?src=cesar"],
    ["https://playground.meetaule.com/?//example.org/x", "https://playground.meetaule.com/session/?//example.org/x"],
  ]) {
    const response = await playground.fetch(new Request(address), {});
    assert.equal(response.status, 302, address);
    assert.equal(response.headers.get("location"), location);
  }
});

test("the guide goes to the web origin with its query", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(url);
    return new Response(null, { status: 204 });
  });
  await playground.fetch(new Request("https://playground.meetaule.com/guia?src=cesar"), { ORIGIN: viaFetch });
  assert.deepEqual(asked, ["http://127.0.0.1:8090/guia?src=cesar"]);
});

test("the session launch uses the configured regional speech hint and strips caller hints", async (t) => {
  const asked = forwarded(t);
  const launch = "/session/api/session";
  for (const [country, method, path, expected] of [
    ["PE", "POST", launch, "es-419"],
    ["MX", "POST", "/session//api/session?src=sample", "es-419"],
    ["PR", "POST", launch, "es-419"],
    ["ES", "POST", launch, null],
    ["BR", "POST", launch, null],
    ["XX", "POST", launch, null],
    [undefined, "POST", launch, null],
    ["PE", "GET", launch, null],
    ["PE", "POST", "/session/api/session/resume", null],
    ["PE", "POST", "/session/api/student", null],
    ["PE", "POST", "/other/api/session", null],
  ]) {
    const request = new Request(`https://playground.meetaule.com${path}`, {
      method, headers: { "x-aule-speech-locale": "caller", "cf-ipcountry": "PE" },
    });
    if (country !== undefined) Object.defineProperty(request, "cf", { value: { country } });
    await playground.fetch(request, { ORIGIN: viaFetch });
    assert.equal(asked.at(-1).headers.get("x-aule-speech-locale"), expected, `${method} ${path} from ${country}`);
  }
});

test("adding a second locale to the configuration routes its session launches", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "aule-edge-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const src = join(root, "infra/edge/src");
  const speech = join(root, "contracts/speech");
  await mkdir(src, { recursive: true });
  await mkdir(speech, { recursive: true });
  const workerFile = join(src, "playground.mjs");
  await copyFile(new URL("../../../infra/edge/src/playground.js", import.meta.url), workerFile);
  await writeFile(join(speech, "deepgram-regions.json"), JSON.stringify({ "es-419": ["PE"], "en-GB": ["GB"] }));
  const { default: worker } = await import(pathToFileURL(workerFile));
  const asked = forwarded(t);
  for (const [country, expected] of [["GB", "en-GB"], ["PE", "es-419"], ["MX", null]]) {
    const request = new Request("https://playground.meetaule.com/session/api/session", {
      method: "POST", headers: { "x-aule-speech-locale": "caller" },
    });
    Object.defineProperty(request, "cf", { value: { country } });
    await worker.fetch(request, { ORIGIN: viaFetch });
    assert.equal(asked.at(-1).headers.get("x-aule-speech-locale"), expected, country);
  }
});

const MOBILE_ENV = {
  ORIGIN: viaFetch,
  MOBILE_API_ORIGIN: "https://protected-origin.example.test",
  MOBILE_API_ORIGIN_SECRET: "01".repeat(32),
};
const MOBILE = "https://playground.meetaule.com/session/api/v1";

test("the mobile API carries its bearer and body over the protected origin with the Worker's own credentials", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    sent.push({
      url: String(input),
      method: init.method,
      authorization: init.headers.get("authorization"),
      type: init.headers.get("content-type"),
      originProof: init.headers.get("x-aule-mobile-origin"),
      keys: [...init.headers.keys()].sort(),
      redirect: init.redirect,
      cache: init.cache,
      body: init.body ? await new Response(init.body).text() : null,
    });
    return new Response('{"id":"x"}', {
      status: 201,
      headers: { "content-type": "application/json", "set-cookie": "example=value" },
    });
  });
  const token = "ab".repeat(32);
  const body = JSON.stringify({ nickname: "Mati" });
  const family = "0193a1f0-0000-7000-8000-000000000001";
  const response = await playground.fetch(
    new Request(`https://playground.meetaule.com/session/api/v1/families/${family}/children`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        cookie: "origin-cookie=value",
        "x-aule-mobile-origin": "caller",
        "x-aule-speech-locale": "es-419",
        "x-forwarded-host": "untrusted.example.test",
      },
      body,
    }),
    MOBILE_ENV,
  );
  assert.deepEqual(sent, [
    {
      url: `${MOBILE_ENV.MOBILE_API_ORIGIN}/session/api/v1/families/${family}/children`,
      method: "POST",
      authorization: `Bearer ${token}`,
      type: "application/json",
      originProof: MOBILE_ENV.MOBILE_API_ORIGIN_SECRET,
      keys: ["authorization", "content-type", "x-aule-mobile-origin"],
      redirect: "manual",
      cache: "no-store",
      body,
    },
  ]);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), '{"id":"x"}');
});

test("plain transport, a different public host or missing protected-origin settings never reach either origin", async (t) => {
  const send = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected upstream request"));
  for (const link of [MOBILE.replace("https:", "http:"), MOBILE.replace("playground.meetaule.com", "preview.example.test")]) {
    assert.equal((await playground.fetch(new Request(link + "/me"), MOBILE_ENV)).status, 403);
  }
  for (const bad of [
    { MOBILE_API_ORIGIN: undefined },
    { MOBILE_API_ORIGIN: PAGE_INSIDE },
    { MOBILE_API_ORIGIN: "invalid" },
    { MOBILE_API_ORIGIN: MOBILE_ENV.MOBILE_API_ORIGIN + "/another-path" },
    { MOBILE_API_ORIGIN: "https://playground.meetaule.com" },
    { MOBILE_API_ORIGIN_SECRET: "too-short" },
    { MOBILE_API_ORIGIN_SECRET: undefined },
  ]) {
    assert.equal((await playground.fetch(new Request(MOBILE + "/me"), { ...MOBILE_ENV, ...bad })).status, 503);
  }
  assert.equal(send.mock.callCount(), 0);
});

test("anonymous sign-in and paths normalized by the playground use the encrypted route; another prefix keeps its original route", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push([String(url), init.headers.get("authorization"), init.headers.get("x-aule-mobile-origin")]);
    return new Response(null, { status: 204 });
  });
  const publicHost = "https://playground.meetaule.com";
  for (const [path, method] of [
    ["/session/api/v1/auth/start", "POST"],
    ["/session//api/v1/auth/verify", "POST"],
    ["/session/api//v1/auth/google", "GET"],
    ["/session/api/v1/me?limit=1", "GET"],
    ["/session/api/v10/me", "GET"],
  ]) {
    await playground.fetch(new Request(publicHost + path, { method }), MOBILE_ENV);
  }
  const api = MOBILE_ENV.MOBILE_API_ORIGIN + "/session/api/v1";
  const proof = MOBILE_ENV.MOBILE_API_ORIGIN_SECRET;
  assert.deepEqual(sent, [
    [api + "/auth/start", null, proof],
    [api + "/auth/verify", null, proof],
    [api + "/auth/google", null, proof],
    [api + "/me?limit=1", null, proof],
    [PAGE_INSIDE + "/session/api/v10/me", null, null],
  ]);
});

test("an unavailable, redirecting or HTML origin returns an uncached API error without following or exposing the redirect", async (t) => {
  for (const upstream of [
    () => Response.redirect("https://login.example.test"),
    () => new Response("Proxy error", { status: 403, headers: { "Content-Type": "text/html" } }),
    () => Promise.reject(new Error("transport unavailable")),
  ]) {
    const send = t.mock.method(globalThis, "fetch", upstream);
    const result = await playground.fetch(new Request(MOBILE + "/me"), MOBILE_ENV);
    assert.equal(result.status, 503);
    assert.equal(result.headers.get("location"), null);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.deepEqual(await result.json(), { error: { code: "unavailable", message: "service unavailable" } });
    assert.equal(send.mock.callCount(), 1);
    send.mock.restore();
  }
});

// The console's Worker's secret in these tests, and what it adds to every request with it.
const EDGE_SECRET = "an-edge-secret-of-the-tests-0123456789abcdef";
const ADMIN_ENV = { ORIGIN: viaFetch, EDGE_SECRET };

// What every answer over https carries: a year, for the host alone.
const HTTPS_ONLY = "max-age=31536000";

test("plain http is neither served nor forwarded: a browser is sent to the same address in https", async (t) => {
  const send = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected upstream request"));
  const upgrade = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13" };
  for (const [worker, env, address, location, init] of [
    [playground, MOBILE_ENV, "http://playground.meetaule.com/session/", "https://playground.meetaule.com/session/"],
    // The bare address first becomes https; the session page comes after, over https.
    [playground, MOBILE_ENV, "http://playground.meetaule.com/", "https://playground.meetaule.com/"],
    [playground, MOBILE_ENV, "http://playground.meetaule.com/session/guia?src=cesar&lang=en", "https://playground.meetaule.com/session/guia?src=cesar&lang=en"],
    // https has its own port, whatever the plain one was.
    [playground, MOBILE_ENV, "http://playground.meetaule.com:8080/session/", "https://playground.meetaule.com/session/"],
    // Always this host: an address in the path stays a path.
    [playground, MOBILE_ENV, "http://playground.meetaule.com//other.example/x?to=https://other.example", "https://playground.meetaule.com//other.example/x?to=https://other.example"],
    // A write is not passed on either: its body and cookie go no further than the edge.
    [playground, MOBILE_ENV, "http://playground.meetaule.com/session/api/session/end", "https://playground.meetaule.com/session/api/session/end",
      { method: "POST", headers: { "content-type": "application/json", cookie: GUARDIAN }, body: "{}" }],
    [livekit, { ORIGIN: viaFetch }, "http://livekit.meetaule.com/", "https://livekit.meetaule.com/"],
    [livekit, { ORIGIN: viaFetch }, "http://livekit.meetaule.com/rtc/validate?access_token=token", "https://livekit.meetaule.com/rtc/validate?access_token=token"],
    // A socket asked for in plain ws: not opened. A socket does not follow the answer, so it fails.
    [livekit, { ORIGIN: viaFetch }, "http://livekit.meetaule.com/rtc?access_token=token", "https://livekit.meetaule.com/rtc?access_token=token", { headers: upgrade }],
  ]) {
    const response = await worker.fetch(new Request(address, init), env);
    assert.equal(response.status, 301, address);
    assert.equal(response.headers.get("location"), location, address);
    assert.equal(await response.text(), "", address);
    // Not said over plain http, where a browser must not take it (RFC 6797, 7.2).
    assert.equal(response.headers.get("strict-transport-security"), null, address);
  }
  // The app's API is refused, as before, and not redirected: an app set to http fails at once.
  const api = await playground.fetch(new Request(MOBILE.replace("https:", "http:") + "/me", { headers: { authorization: `Bearer ${"ab".repeat(32)}` } }), MOBILE_ENV);
  assert.equal(api.status, 403);
  assert.equal(api.headers.get("location"), null);
  assert.equal(api.headers.get("strict-transport-security"), null);
  assert.equal(api.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await api.json(), { error: { code: "forbidden", message: "request forbidden" } });
  assert.equal(send.mock.callCount(), 0);
});

test("every answer over https says to keep to https for a year, for this host alone, and is otherwise as the server gave it", async (t) => {
  const answers = {
    page: () => new Response("<!doctype html>", {
      status: 200,
      headers: [
        ["content-type", "text/html; charset=utf-8"], ["x-content-type-options", "nosniff"], ["cache-control", "no-store"],
        ["set-cookie", "aule_guardian=abc; Path=/session/; HttpOnly; Secure; SameSite=Strict"],
        ["set-cookie", "aule_source=; Max-Age=0; Path=/session/; HttpOnly; Secure; SameSite=None"],
        // Whatever the server said about it, the edge's own word stands.
        ["strict-transport-security", "max-age=1; includeSubDomains; preload"],
      ],
    }),
    moved: () => new Response(null, { status: 303, headers: { location: "/session/?signin=failed", "set-cookie": "aule_signin=; Max-Age=0" } }),
    fresh: () => new Response(null, { status: 304, headers: { etag: '"abc"' } }),
    refused: () => new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json; charset=utf-8" } }),
  };
  let next = answers.page;
  const send = t.mock.method(globalThis, "fetch", async () => next());
  for (const [file, worker, address, env] of WORKERS) {
    next = answers.page;
    const page = await worker.fetch(new Request(address), env);
    assert.equal(page.status, 200, file);
    assert.equal(page.headers.get("strict-transport-security"), HTTPS_ONLY, file);
    assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8", file);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff", file);
    assert.equal(page.headers.get("cache-control"), "no-store", file);
    assert.deepEqual(page.headers.getSetCookie(), [
      "aule_guardian=abc; Path=/session/; HttpOnly; Secure; SameSite=Strict",
      "aule_source=; Max-Age=0; Path=/session/; HttpOnly; Secure; SameSite=None",
    ], file);
    assert.equal(await page.text(), "<!doctype html>", file);

    next = answers.moved;
    const moved = await worker.fetch(new Request(address), env);
    assert.equal(moved.status, 303, `${file}: handed back, not followed`);
    assert.equal(moved.headers.get("location"), "/session/?signin=failed", file);
    assert.deepEqual(moved.headers.getSetCookie(), ["aule_signin=; Max-Age=0"], file);
    assert.equal(moved.headers.get("strict-transport-security"), HTTPS_ONLY, file);

    next = answers.fresh;
    const fresh = await worker.fetch(new Request(address, { headers: { "if-none-match": '"abc"' } }), env);
    assert.equal(fresh.status, 304, file);
    assert.equal(fresh.headers.get("etag"), '"abc"', file);
    assert.equal(fresh.headers.get("strict-transport-security"), HTTPS_ONLY, file);

    next = answers.refused;
    const refused = await worker.fetch(new Request(address, { method: "POST", body: "{}" }), env);
    assert.equal(refused.status, 404, file);
    assert.equal(await refused.text(), '{"error":"not_found"}', file);
    assert.equal(refused.headers.get("strict-transport-security"), HTTPS_ONLY, file);
  }
  assert.equal(send.mock.callCount(), WORKERS.length * 4);

  // The Workers' own answers, which no server wrote: the bare address, and the console with no secret.
  const bare = await playground.fetch(new Request("https://playground.meetaule.com/?src=cesar"), {});
  assert.equal(bare.status, 302);
  assert.equal(bare.headers.get("strict-transport-security"), HTTPS_ONLY);
  const unset = await admin.fetch(new Request("https://admin.meetaule.com/"), { ORIGIN: viaFetch });
  assert.equal(unset.status, 503);
  assert.equal(unset.headers.get("strict-transport-security"), HTTPS_ONLY);
  // The console over plain http is refused, as before, without it.
  const plain = await admin.fetch(new Request("http://admin.meetaule.com/"), ADMIN_ENV);
  assert.equal(plain.status, 403);
  assert.equal(plain.headers.get("strict-transport-security"), null);
});

test("the app's API answers carry the https-only and no-sniffing headers, the edge's own refusals too", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response('{"error":{"code":"unauthorized"}}', {
    status: 401,
    headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "x-robots-tag": "noindex", "set-cookie": "example=value" },
  }));
  const passed = await playground.fetch(new Request(MOBILE + "/me"), MOBILE_ENV);
  assert.equal(passed.status, 401);
  assert.deepEqual(Object.fromEntries(passed.headers), {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "strict-transport-security": HTTPS_ONLY,
    "x-content-type-options": "nosniff",
  });
  assert.equal(await passed.text(), '{"error":{"code":"unauthorized"}}');
  for (const [address, env, status] of [
    [MOBILE.replace("playground.meetaule.com", "preview.example.test") + "/me", MOBILE_ENV, 403],
    [MOBILE + "/me", { ...MOBILE_ENV, MOBILE_API_ORIGIN: undefined }, 503],
    [MOBILE + "/me", { ...MOBILE_ENV, MOBILE_API_ORIGIN_SECRET: "too-short" }, 503],
  ]) {
    const refused = await playground.fetch(new Request(address), env);
    assert.equal(refused.status, status, address);
    assert.equal(refused.headers.get("strict-transport-security"), HTTPS_ONLY, address);
    assert.equal(refused.headers.get("x-content-type-options"), "nosniff", address);
    assert.equal(refused.headers.get("cache-control"), "no-store", address);
  }
});

test("a WebSocket's 101 comes back as the server gave it: the very answer, socket and all", async (t) => {
  // Node cannot build a 101 Response; a Worker's has its socket in `webSocket`, which a copy would lose.
  const opened = { status: 101, webSocket: {}, headers: new Headers({ upgrade: "websocket", connection: "Upgrade" }), body: null };
  t.mock.method(globalThis, "fetch", async () => opened);
  const upgrade = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13" };
  for (const [file, worker, address, env] of WORKERS) {
    assert.equal(await worker.fetch(new Request(address, { headers: upgrade }), env), opened, file);
  }
  assert.deepEqual(Object.fromEntries(opened.headers), { upgrade: "websocket", connection: "Upgrade" });
});

// Each Worker, an address it serves, its settings, where that address goes,
// and the headers it adds of its own.
const WORKERS = [
  [
    "playground.js",
    playground,
    "https://playground.meetaule.com/session/api/account?src=feria",
    { ORIGIN: viaFetch },
    "http://127.0.0.1:8090/session/api/account?src=feria",
    {},
  ],
  [
    "livekit.js",
    livekit,
    "https://livekit.meetaule.com/rtc?access_token=token&auto_subscribe=1",
    { ORIGIN: viaFetch },
    "http://127.0.0.1:7880/rtc?access_token=token&auto_subscribe=1",
    {},
  ],
  [
    "admin.js",
    admin,
    "https://admin.meetaule.com/api/families?q=ana",
    ADMIN_ENV,
    "http://127.0.0.1:8092/api/families?q=ana",
    { "x-edge-secret": EDGE_SECRET },
  ],
];

/** The requests the Workers hand to fetch, as Requests: livekit.js builds one, playground.js passes its parts. */
function forwarded(t) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    asked.push(input instanceof Request ? input : new Request(input, init));
    return new Response(null, { status: 204 });
  });
  return asked;
}

const GUARDIAN = `aule_guardian=${"0".repeat(64)}`;
const GA = "_ga=GA1.1.1234567890.1763990000";
const GA4 = "_ga_AB12CD34EF=GS2.1.s1763990000$o1$g0$t1763990060$j60$l0$h0";
// PostHog's, named as posthog-js 1.447.12 names them, for a made-up project key.
const PH_KEY = "phc_madeUpProjectKey";
const PH = `ph_${PH_KEY}_posthog=%7B%22distinct_id%22%3A%22019ab3c4-5d6e-7f80-9a1b-2c3d4e5f6a7b%22%2C%22%24user_state%22%3A%22anonymous%22%7D`;
const PH_CPM = `ph_${PH_KEY}_posthog_cpm=%7B%22p%22%3A%5B%5D%2C%22f%22%3A%223k.1x2y3z4.5a6b7c8%22%7D`;
const PH_CONSENT = `__ph_opt_in_out_${PH_KEY}=1`;
const PH_PROBES = "__ph_cookie_support_019ab3c4-5d6e-7f80-9a1b-2c3d4e5f6a7c=%22xyz%22; dmn_chk_019ab3c4-5d6e-7f80-9a1b-2c3d4e5f6a7d=1";
// Names with ph or posthog in them, and PostHog's own with something before,
// after or in another case: posthog-js sets a cookie under none of them.
const NOT_POSTHOG = [
  "ph=1", "ph_=1", "phone=1", "graph_x=1", "aule_ph_x=1", "posthog=1", "my_posthog=1", `x${PH}`,
  `PH_${PH_KEY}_posthog=1`, `ph_${PH_KEY}_Posthog=1`, `ph_${PH_KEY}_posthogx=1`, `ph_${PH_KEY}_posthog_x=1`,
  `ph_${PH_KEY}_posthog_cpmx=1`, `ph_${PH_KEY}_posthog_CPM=1`, "__ph=1", `_ph_opt_in_out_${PH_KEY}=1`,
  "__ph_opt_in_out=1", `__PH_OPT_IN_OUT_${PH_KEY}=1`, "__ph_cookie_support=1", "dmn_chk=1", "dmn_chk1=1",
  "xdmn_chk_1=1", "DMN_CHK_1=1",
].join("; ");

// The Cookie header the browser sends, and the one the server gets (null: none at all).
const COOKIES = [
  // A mix: the analytics cookies go, and the rest keep their order.
  [`${GUARDIAN}; ${GA}; aule_source=feria; ${GA4}; aule_consent=accepted; theme=dark`, `${GUARDIAN}; aule_source=feria; theme=dark`],
  // Only analytics cookies, _ga twice (one for the host, one for meetaule.com): the header goes.
  [`${GA}; ${GA4}; _ga=GA1.1.42.1763990001; aule_consent=rejected`, null],
  // None of them: the header goes on byte for byte, spacing and all.
  [`${GUARDIAN};aule_source=feria ;  theme=dark;`, `${GUARDIAN};aule_source=feria ;  theme=dark;`],
  // The same with one of them: the rest are joined again with "; ", in their
  // order, without the spaces around each pair or the empty ones.
  [`${GUARDIAN};aule_source=feria ;  ${GA};;theme=dark;`, `${GUARDIAN}; aule_source=feria; theme=dark`],
  // Malformed pairs. A name is what comes before the first "=", or the whole
  // pair, without the spaces around it; empty pairs go once the header is rewritten.
  [
    'flag; =orphan; a=b=c;; _ga; _ga_=; _ga_ABC ; _ga =GA1.1.9; ref=_ga=1; aule_consent; quoted="x y";',
    'flag; =orphan; a=b=c; ref=_ga=1; quoted="x y"',
  ],
  // Other Google cookies, _gac and _gat among them, and names that only look
  // alike, _ga_ further into the name included, stay: just _ga, a name starting
  // with _ga_, and aule_consent go, and case counts.
  [
    "_gac_UA-1=1.2.x; _gat=1; _gat_gtag_UA_1_1=1; _gid=GA1.1.9; _gcl_au=1.1.2; __ga=1; _gax=1; _ga-1=1; my_ga=1; aule_ga_x=1; x_ga_1=1; _GA=1; aule_consent2=1; _ga_gat=1",
    "_gac_UA-1=1.2.x; _gat=1; _gat_gtag_UA_1_1=1; _gid=GA1.1.9; _gcl_au=1.1.2; __ga=1; _gax=1; _ga-1=1; my_ga=1; aule_ga_x=1; x_ga_1=1; _GA=1; aule_consent2=1",
  ],
  // PostHog's go too, from among the others, which keep their order.
  [`${GUARDIAN}; ${PH}; aule_source=feria; ${PH_CPM}; theme=dark`, `${GUARDIAN}; aule_source=feria; theme=dark`],
  // Every name posthog-js gives a cookie, its two probes included, with
  // Google's and aule_consent: nothing is left, so the header goes.
  [`${PH}; ${PH_CPM}; ${PH_CONSENT}; ${PH_PROBES}; ${GA}; aule_consent=accepted`, null],
  // Malformed pairs of PostHog's go as Google's do: no value, spaces around
  // the name, nothing after the prefix.
  [`flag; ph_${PH_KEY}_posthog; __ph_opt_in_out_${PH_KEY} =0; dmn_chk_=; __ph_cookie_support_ ; a=b`, "flag; a=b"],
  // A name that merely has ph in it, or looks like PostHog's, stays: only
  // ph_<key>_posthog and ph_<key>_posthog_cpm, whatever the key, and the three
  // prefixes go.
  [`${NOT_POSTHOG}; ph_a_posthog=1`, NOT_POSTHOG],
  // No Cookie header at all.
  [null, null],
];

const othersThanCookie = (headers) => Object.fromEntries([...headers].filter(([name]) => name !== "cookie"));

test("every forwarding Worker takes the analytics cookies out, keeps the other cookies in their order and every other header as it came", async (t) => {
  const asked = forwarded(t);
  for (const [file, worker, address, env, origin, added] of WORKERS) {
    for (const [cookie, kept] of COOKIES) {
      const what = `${file}: ${cookie}`;
      const incoming = new Request(address, {
        headers: { "accept-language": "es-PE", "user-agent": "test", ...(cookie === null ? {} : { cookie }) },
      });
      const before = [...incoming.headers];
      await worker.fetch(incoming, env);
      const request = asked.at(-1);
      assert.equal(request.url, origin, what);
      assert.equal(request.method, "GET", what);
      assert.equal(request.headers.get("cookie"), kept, what);
      assert.deepEqual(othersThanCookie(request.headers), { ...othersThanCookie(incoming.headers), ...added }, what);
      // Cloudflare does not let a Worker change the incoming request's headers.
      assert.deepEqual([...incoming.headers], before, what);
    }
  }
  assert.equal(asked.length, WORKERS.length * COOKIES.length);
});

test("a WebSocket upgrade still goes to the server as it came, less those cookies", async (t) => {
  const asked = forwarded(t);
  const upgrade = {
    connection: "Upgrade",
    origin: "https://playground.meetaule.com",
    "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
    "sec-websocket-version": "13",
    upgrade: "websocket",
  };
  for (const [file, worker, address, env, origin, added] of WORKERS) {
    await worker.fetch(new Request(address, { headers: { ...upgrade, cookie: `${GA}; ${GUARDIAN}; ${PH}; ${GA4}` } }), env);
    const request = asked.at(-1);
    assert.equal(request.method, "GET", file);
    assert.equal(request.url, origin, file);
    assert.deepEqual(Object.fromEntries(request.headers), { ...upgrade, cookie: GUARDIAN, ...added }, file);
  }
});

test("the console's bare address goes to the console as it came: its own sign-in decides, not a redirect", async (t) => {
  const asked = forwarded(t);
  for (const [address, origin] of [
    ["https://admin.meetaule.com/", "http://127.0.0.1:8092/"],
    ["https://admin.meetaule.com", "http://127.0.0.1:8092/"],
    ["https://admin.meetaule.com/signin?next=https://evil.example", "http://127.0.0.1:8092/signin?next=https://evil.example"],
  ]) {
    const response = await admin.fetch(new Request(address), ADMIN_ENV);
    assert.equal(response.status, 204, address);
    assert.equal(asked.at(-1).url, origin, address);
  }
});

test("the console's writes reach it with their body, and its answers come back as they are, never followed", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    // A Worker hands fetch a stream as the body; Node reads it the same way.
    sent.push({ url: String(input), method: init.method, redirect: init.redirect, body: init.body ? await new Response(init.body).text() : null });
    return new Response(null, { status: 303, headers: { location: "https://elsewhere.example/" } });
  });
  const body = JSON.stringify({ email: "equipo@example.org" });
  const response = await admin.fetch(
    new Request("https://admin.meetaule.com/api/signin/start", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://admin.meetaule.com" },
      body,
    }),
    ADMIN_ENV,
  );
  assert.deepEqual(sent, [{ url: "http://127.0.0.1:8092/api/signin/start", method: "POST", redirect: "manual", body }]);
  assert.equal(response.status, 303, "handed back, not followed");
  assert.equal(response.headers.get("location"), "https://elsewhere.example/");
});

test("the console's Worker adds its secret and the address Cloudflare saw, over whatever the request carried", async (t) => {
  const asked = forwarded(t);
  const forged = { "x-edge-secret": "forged", "x-client-ip": "198.51.100.66" };
  await admin.fetch(new Request("https://admin.meetaule.com/api/signin/verify", { headers: { ...forged, "cf-connecting-ip": "203.0.113.9" } }), ADMIN_ENV);
  assert.equal(asked.at(-1).headers.get("x-edge-secret"), EDGE_SECRET);
  assert.equal(asked.at(-1).headers.get("x-client-ip"), "203.0.113.9");
  await admin.fetch(new Request("https://admin.meetaule.com/", { headers: { "cf-connecting-ip": "2001:db8::7" } }), ADMIN_ENV);
  assert.equal(asked.at(-1).headers.get("x-client-ip"), "2001:db8::7");
  // With no address from Cloudflare, none goes on: never the one the request named.
  await admin.fetch(new Request("https://admin.meetaule.com/", { headers: forged }), ADMIN_ENV);
  assert.equal(asked.at(-1).headers.get("x-client-ip"), null);
  assert.equal(asked.at(-1).headers.get("x-edge-secret"), EDGE_SECRET);
});

test("the console's Worker answers plain http, and a missing secret, itself: nothing reaches the server", async (t) => {
  const asked = forwarded(t);
  for (const [address, env, status] of [
    ["http://admin.meetaule.com/", ADMIN_ENV, 403],
    ["http://admin.meetaule.com/api/signin/start", ADMIN_ENV, 403],
    ["https://admin.meetaule.com/", { ORIGIN: viaFetch }, 503],
    ["https://admin.meetaule.com/", { ORIGIN: viaFetch, EDGE_SECRET: "" }, 503],
  ]) {
    const response = await admin.fetch(new Request(address, { headers: { cookie: GUARDIAN } }), env);
    assert.equal(response.status, status, address);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("location"), null, "no redirect");
  }
  assert.equal(asked.length, 0);
});

// --- The way to the server: the tunnel's binding, and no other -----------------------------------

// The page's and the console's Workers, an address each serves, and where that
// address goes inside the tunnel.
const TUNNELLED = WORKERS.filter(([file]) => file !== "livekit.js");

/**
 * Stands in for the Workers VPC binding: an object with `fetch`, which records
 * what it is asked as a Request and answers with `answer()`, or throws what
 * `answer()` throws, as the binding does when the tunnel cannot be reached.
 */
function tunnel(answer = () => new Response(null, { status: 204 })) {
  const asked = [];
  return {
    asked,
    async fetch(input, init) {
      asked.push({ request: new Request(input, { ...init, ...(init?.body ? { duplex: "half" } : {}) }), init });
      return answer();
    },
  };
}

/** Any request a Worker makes for itself, around its binding, fails the test: the server's ports answer nobody from outside. */
const noOtherWay = (t) => t.mock.method(globalThis, "fetch", () => assert.fail("a Worker fetched the server itself, around the tunnel"));

test("a request goes through the tunnel's binding to the server's own port, with what the Worker sets and takes out, and by no other way", async (t) => {
  const send = noOtherWay(t);
  for (const [file, worker, address, env, inside, added] of TUNNELLED) {
    assert.deepEqual([new URL(inside).hostname, new URL(inside).port], ["127.0.0.1", file === "admin.js" ? "8092" : "8090"], file);
    for (const [method, more, body, kept] of [
      ["GET", { "accept-language": "es-PE", cookie: `${GA}; ${GUARDIAN}; ${PH}` }, undefined, { "accept-language": "es-PE", cookie: GUARDIAN }],
      ["HEAD", { "if-none-match": '"abc"' }, undefined, { "if-none-match": '"abc"' }],
      ["POST", { "content-type": "application/json", origin: new URL(address).origin, cookie: GUARDIAN }, '{"code":"123456"}',
        { "content-type": "application/json", origin: new URL(address).origin, cookie: GUARDIAN }],
      ["PUT", { "content-type": "application/json" }, "{}", { "content-type": "application/json" }],
      ["DELETE", {}, undefined, {}],
    ]) {
      const what = `${file}: ${method}`;
      const through = tunnel();
      const answer = await worker.fetch(new Request(address, { method, headers: more, body }), { ...env, ORIGIN: through });
      assert.equal(answer.status, 204, what);
      assert.equal(answer.headers.get("strict-transport-security"), HTTPS_ONLY, what);
      assert.equal(through.asked.length, 1, what);
      const { request: sent, init } = through.asked[0];
      assert.equal(sent.url, inside, what);
      assert.equal(sent.method, method, what);
      assert.equal(init.redirect, "manual", `${what}: the answer is never followed`);
      assert.deepEqual(Object.fromEntries(sent.headers), { ...kept, ...added }, what);
      // A write goes as it arrives: nothing is read first, there being no second way to send it.
      if (body !== undefined) assert.ok(init.body instanceof ReadableStream, what);
      else assert.ok(init.body === undefined || init.body === null, what);
      assert.equal(await sent.text(), body ?? "", what);
    }
  }
  assert.equal(send.mock.callCount(), 0);
});

test("through the tunnel the page's Worker names the speech region and the client, and the console's its secret and the client", async (t) => {
  noOtherWay(t);
  const page = tunnel();
  const forged = { "x-aule-speech-locale": "caller", "x-aule-mobile-origin": "caller", "x-aule-client-ip": "198.51.100.66", "x-forwarded-for": "198.51.100.66" };
  const launch = new Request("https://playground.meetaule.com/session/api/session", { method: "POST", headers: { ...forged, "cf-connecting-ip": "203.0.113.9" }, body: "{}" });
  Object.defineProperty(launch, "cf", { value: { country: "PE" } });
  await playground.fetch(launch, { ORIGIN: page });
  // With no address from Cloudflare none goes on: never the one the request named.
  await playground.fetch(new Request("https://playground.meetaule.com/session/api/signin/email/start", { method: "POST", headers: forged, body: "{}" }), { ORIGIN: page });
  assert.deepEqual(page.asked.map(({ request }) => [request.url, request.headers.get("x-aule-speech-locale"), request.headers.get("x-aule-client-ip"), request.headers.get("x-aule-mobile-origin")]), [
    [`${PAGE_INSIDE}/session/api/session`, "es-419", "203.0.113.9", null],
    [`${PAGE_INSIDE}/session/api/signin/email/start`, null, null, null],
  ]);

  const console_ = tunnel();
  const named = { "x-edge-secret": "forged", "x-client-ip": "198.51.100.66" };
  await admin.fetch(new Request("https://admin.meetaule.com/api/signin/verify", { headers: { ...named, "cf-connecting-ip": "203.0.113.9" } }), { EDGE_SECRET, ORIGIN: console_ });
  await admin.fetch(new Request("https://admin.meetaule.com/", { headers: named }), { EDGE_SECRET, ORIGIN: console_ });
  assert.deepEqual(console_.asked.map(({ request }) => [request.url, request.headers.get("x-edge-secret"), request.headers.get("x-client-ip")]), [
    [`${CONSOLE_INSIDE}/api/signin/verify`, EDGE_SECRET, "203.0.113.9"],
    [`${CONSOLE_INSIDE}/`, EDGE_SECRET, null],
  ]);
  // Without its secret the console's Worker forwards nothing, and plain http is passed on by neither.
  const unused = tunnel();
  assert.equal((await admin.fetch(new Request("https://admin.meetaule.com/"), { ORIGIN: unused })).status, 503);
  assert.equal((await admin.fetch(new Request("http://admin.meetaule.com/"), { EDGE_SECRET, ORIGIN: unused })).status, 403);
  assert.equal((await playground.fetch(new Request("http://playground.meetaule.com/session/"), { ORIGIN: unused })).status, 301);
  assert.equal(unused.asked.length, 0);
});

test("the server's answer comes back through the tunnel as it is, never followed, with both cookies", async (t) => {
  noOtherWay(t);
  for (const [file, worker, address, env] of TUNNELLED) {
    const through = tunnel(() => new Response(null, {
      status: 303,
      headers: [["location", "https://elsewhere.example/"], ["set-cookie", "a=1; Path=/"], ["set-cookie", "b=2; Path=/"]],
    }));
    const answer = await worker.fetch(new Request(address), { ...env, ORIGIN: through });
    assert.equal(answer.status, 303, file);
    assert.equal(answer.headers.get("location"), "https://elsewhere.example/", file);
    assert.deepEqual(answer.headers.getSetCookie(), ["a=1; Path=/", "b=2; Path=/"], file);
    assert.equal(answer.headers.get("strict-transport-security"), HTTPS_ONLY, file);
  }
});

test("the app's API keeps its own way, whatever binding the Worker is given", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    sent.push(input instanceof Request ? input.url : String(input));
    return new Response(null, { status: 204 });
  });
  const through = tunnel();
  await playground.fetch(new Request(MOBILE + "/me", { headers: { authorization: `Bearer ${"ab".repeat(32)}` } }), { ...MOBILE_ENV, ORIGIN: through });
  await playground.fetch(new Request("https://playground.meetaule.com/session//api/v1/auth/start", { method: "POST", body: "{}" }), { ...MOBILE_ENV, ORIGIN: through });
  assert.deepEqual(sent, [
    `${MOBILE_ENV.MOBILE_API_ORIGIN}/session/api/v1/me`,
    `${MOBILE_ENV.MOBILE_API_ORIGIN}/session/api/v1/auth/start`,
  ]);
  assert.equal(through.asked.length, 0);
});

test("the tunnel is the only way in: when it fails the request fails, once, and the earlier way is not there to be tried", async (t) => {
  const send = noOtherWay(t);
  const logged = t.mock.method(console, "error", () => {});
  // A Worker that still has the earlier address among its secrets does nothing with it.
  const earlier = { ORIGIN_URL: "http://origin.invalid:8090" };
  for (const [file, worker, address, env] of WORKERS) {
    for (const init of [{}, { method: "POST", headers: { "content-type": "application/json", "content-length": "2" }, body: "{}" }]) {
      const down = tunnel(() => { throw new Error("ProxyError: connection_refused"); });
      await assert.rejects(worker.fetch(new Request(address, init), { ...env, ...earlier, ORIGIN: down }), /connection_refused/, file);
      assert.equal(down.asked.length, 1, `${file}: tried once`);
    }
  }
  // A Worker deployed without its binding has no way at all, and says so itself.
  for (const [file, worker, address, env] of WORKERS) {
    const { ORIGIN: _none, ...unbound } = env;
    const answer = await worker.fetch(new Request(address), { ...unbound, ...earlier });
    assert.equal(answer.status, 503, file);
    assert.equal(answer.headers.get("cache-control"), "no-store", file);
    assert.equal(answer.headers.get("strict-transport-security"), HTTPS_ONLY, file);
  }
  assert.equal(send.mock.callCount(), 0);
  assert.equal(logged.mock.callCount(), 0);
  // Nothing in what the Workers deploy reads the earlier address any more.
  // Source check kept: a retired origin is never read again; a request cannot show a setting nothing reads.
  for (const file of ["playground.js", "admin.js", "livekit.js"]) {
    const source = await readFile(new URL(`../../../infra/edge/src/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /ORIGIN_URL/, file);
  }
});

// --- LiveKit's signalling through the tunnel: the voice's way in ---------------------------------

const SIGNAL = "https://livekit.meetaule.com/rtc?access_token=room-token&auto_subscribe=1&sdk=js&protocol=16";
// What a browser sends to open the signalling's socket.
const UPGRADE = {
  connection: "Upgrade",
  origin: "https://playground.meetaule.com",
  "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  "sec-websocket-version": "13",
  "sec-websocket-protocol": "livekit",
  upgrade: "websocket",
};
// A Worker's answer to an opened socket: Node cannot build a 101 Response, and a
// copy of a Worker's would lose the socket it carries in `webSocket`.
const opened = () => ({ status: 101, webSocket: { accept() {} }, headers: new Headers({ upgrade: "websocket", connection: "Upgrade" }), body: null });

test("LiveKit's socket opens through the tunnel: the upgrade goes to its own port as it came, and its 101 comes back untouched", async (t) => {
  const send = noOtherWay(t);
  const answer = opened();
  const through = tunnel(() => answer);
  const got = await livekit.fetch(new Request(SIGNAL, { headers: { ...UPGRADE, cookie: `${GA}; ${GUARDIAN}; ${PH}` } }), { ORIGIN: through });
  // The very answer, socket and all: not a copy, and nothing set on it.
  assert.equal(got, answer);
  assert.deepEqual(Object.fromEntries(answer.headers), { upgrade: "websocket", connection: "Upgrade" });
  assert.equal(through.asked.length, 1);
  // Handed to the binding as one Request, built from the browser's: that is what carries the upgrade.
  assert.equal(through.asked[0].init, undefined);
  const sent = through.asked[0].request;
  assert.equal(sent.url, `${LIVEKIT_INSIDE}/rtc?access_token=room-token&auto_subscribe=1&sdk=js&protocol=16`);
  assert.equal(sent.method, "GET");
  assert.deepEqual(Object.fromEntries(sent.headers), { ...UPGRADE, cookie: GUARDIAN });
  assert.equal(send.mock.callCount(), 0);
});

test("LiveKit's other requests go through the tunnel as they came, less the analytics cookies, and their answers say https only", async (t) => {
  const send = noOtherWay(t);
  for (const [method, path, more, body, cookie] of [
    ["GET", "/", {}, undefined, null],
    ["GET", "/rtc/validate?access_token=room-token", { "accept-language": "es-PE", cookie: `${GUARDIAN}; ${GA}` }, undefined, GUARDIAN],
    ["HEAD", "/", {}, undefined, null],
    ["POST", "/twirp/livekit.RoomService/ListRooms", { "content-type": "application/json", authorization: "Bearer api-token" }, "{}", null],
  ]) {
    const what = `${method} ${path}`;
    const through = tunnel(() => new Response(method === "HEAD" ? null : "OK", { status: 200, headers: [["content-type", "text/plain"], ["set-cookie", "a=1"], ["set-cookie", "b=2"]] }));
    const answer = await livekit.fetch(new Request(`https://livekit.meetaule.com${path}`, { method, headers: more, body }), { ORIGIN: through });
    assert.equal(answer.status, 200, what);
    assert.equal(answer.headers.get("strict-transport-security"), HTTPS_ONLY, what);
    assert.deepEqual(answer.headers.getSetCookie(), ["a=1", "b=2"], what);
    assert.equal(await answer.text(), method === "HEAD" ? "" : "OK", what);
    const { request: sent, init } = through.asked[0];
    assert.equal(init, undefined, what);
    assert.equal(sent.url, `${LIVEKIT_INSIDE}${path}`, what);
    assert.equal(sent.method, method, what);
    assert.equal(sent.headers.get("cookie"), cookie, what);
    assert.equal(sent.headers.get("accept-language"), more["accept-language"] ?? null, what);
    assert.equal(sent.headers.get("authorization"), more.authorization ?? null, what);
    assert.equal(await sent.text(), body ?? "", what);
  }
  // Plain http and ws are answered before the tunnel is asked anything.
  const unused = tunnel();
  assert.equal((await livekit.fetch(new Request(SIGNAL.replace("https:", "http:"), { headers: UPGRADE }), { ORIGIN: unused })).status, 301);
  assert.equal(unused.asked.length, 0);
  assert.equal(send.mock.callCount(), 0);
});

test("a socket the tunnel will not open is not opened another way: the failure is the answer", async (t) => {
  const send = noOtherWay(t);
  const logged = t.mock.method(console, "error", () => {});
  for (const reason of ["ProxyError: connection_refused", "ProxyError: http_upgrade_failed", "ProxyError: destination_unavailable"]) {
    const down = tunnel(() => { throw new Error(reason); });
    await assert.rejects(livekit.fetch(new Request(SIGNAL, { headers: UPGRADE }), { ORIGIN: down, ORIGIN_URL: "http://origin.invalid:7880" }), new RegExp(reason.split(": ")[1]), reason);
    assert.equal(down.asked.length, 1, reason);
  }
  assert.equal(send.mock.callCount(), 0);
  assert.equal(logged.mock.callCount(), 0);
});
