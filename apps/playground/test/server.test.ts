import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { connect, type AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";

import { Window } from "happy-dom";
import { TokenVerifier } from "livekit-server-sdk";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const settings = readSettings(COMPLETE);
const server = createPlayground(settings);
let base = "";

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground`;
});
after(() => server.close());

const start = (body: unknown, extraHeaders: Record<string, string> = {}) =>
  fetch(`${base}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

// A GET with the target exactly as written (fetch would tidy it first), and
// the status it gets. A server that threw never answers, hence the timeout.
const raw = (to: Server, target: string) =>
  new Promise<number>((resolve, reject) => {
    const socket = connect((to.address() as AddressInfo).port, "127.0.0.1", () =>
      socket.write(`GET ${target} HTTP/1.1\r\nHost: playground\r\nConnection: close\r\n\r\n`),
    );
    let reply = "";
    socket.setEncoding("utf8");
    socket.setTimeout(2_000, () => socket.destroy(new Error(`no answer to ${target}`)));
    socket.on("data", (chunk: string) => (reply += chunk));
    socket.on("end", () => resolve(Number(reply.split(" ")[1])));
    socket.on("error", reject);
  });

test("serves the page and its scripts with a strict policy", async () => {
  for (const path of [
    "/",
    // The page's scripts as Vite builds them (vite.config.ts).
    "/main.js",
    "/family.js",
    "/app.js",
    "/language.js",
    "/teaching-resources.js",
    "/foto.js",
    "/capture.js",
    "/style.css",
    "/foto.css",
    "/livekit-client.js",
    "/wobnimo.js",
    "/fonts/serif.woff2",
    "/fonts/serif-italic.woff2",
    "/fonts/caveat-semibold-latin.woff2",
    "/fonts/OFL-caveat.txt",
    "/fonts/aule-pixel.woff2",
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    // The page is never kept; any other file without its fingerprint is
    // checked on every load (see assets.test.ts).
    if (path === "/") {
      assert.equal(response.headers.get("cache-control"), "no-store");
    } else {
      assert.equal(response.headers.get("cache-control"), "no-cache", path);
      assert.match(response.headers.get("etag") ?? "", /^"[0-9a-f]{12}"$/, path);
    }
    await response.arrayBuffer();
  }
  const policy = (await fetch(`${base}/`)).headers.get("content-security-policy") ?? "";
  assert.match(policy, /connect-src 'self' wss:\/\/livekit\.example\.org https:\/\/livekit\.example\.org/);
  assert.match(policy, /font-src 'self'/);
  const font = await fetch(`${base}/fonts/serif.woff2`);
  assert.equal(font.headers.get("content-type"), "font/woff2");
  await font.arrayBuffer();
});

for (const freeAccess of [true, false]) {
  test(`family guides show the active offer with free access ${freeAccess ? "on" : "off"}`, async (t) => {
    const playground = createPlayground(readSettings({ ...COMPLETE, AULE_FREE_ACCESS: freeAccess ? "1" : "0" }));
    await new Promise<void>((resolve) => playground.listen(0, "127.0.0.1", resolve));
    t.after(() => playground.close());
    const origin = `http://127.0.0.1:${(playground.address() as AddressInfo).port}/playground`;
    const guides = [
      {
        path: "/guia", title: "Guía para familias", plan: "El precio y lo que incluye el plan están en meetaule.com/pricing", day: "un máximo de sesiones al día",
        free: ["La tutoría es gratis por ahora", "No necesitas tarjeta", "Cuando termine el acceso gratuito", "no se inicia ningún cobro"],
        paid: [
          "En la beta abierta puedes empezar sin invitación", "gratis y sin tarjeta", "si después pide una tarjeta",
          "Si hay lista de espera", "Continuar a Mercado Pago",
        ],
      },
      {
        path: "/guide", title: "A guide for families", plan: "The price and what the plan includes are at meetaule.com/en/pricing", day: "a daily limit",
        free: ["Tutoring is free for now", "No card is needed", "When free access ends", "won’t be charged during free access"],
        paid: [
          "In the open beta you can start without an invitation", "free and with no card", "whether it later asks for a card",
          "If there is a waiting list", "Continue to Mercado Pago",
        ],
      },
    ];
    for (const { path, title, plan, day, free, paid } of guides) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/);
      const html = await response.text();
      assert.match(html, /href="style\.css\?v=[0-9a-f]{12}"/);
      assert.doesNotMatch(html, /\{\{(version|commit)\}\}|<!-- (free|paid)-access/);
      const page = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      for (const words of [title, plan, day, ...(freeAccess ? free : paid)]) {
        assert.ok(page.includes(words), `${path} shows ${words}`);
      }
      for (const words of freeAccess ? paid : free) {
        assert.ok(!html.includes(words), `${path} omits ${words}`);
      }
    }
  });
}

test("documentation has a public address, translated assets, deep links and a working visual example", async () => {
  for (const path of ["/docs", "/docs/", "/playground/docs/"]) {
    const response = await fetch(new URL(path + "?lang=en", base), { redirect: "manual" });
    assert.equal(response.status, 308);
    assert.equal(response.headers.get("location"), "/playground/docs?lang=en");
  }
  const response = await fetch(base + "/docs?lang=en");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const page = await response.text();
  for (const names of ["docs.css", "docs.js", "language.js"]) {
    const asset = page.match(new RegExp(`(?:href|src)="(${names.replace(".", "\\.")}\\?v=[0-9a-f]{12})"`));
    assert.ok(asset, names);
    assert.equal((await fetch(base + "/" + asset[1])).status, 200);
  }
  for (const [, id] of page.matchAll(/href="#([a-z-]+)"/g)) assert.ok(page.includes(`id="${id}"`), id);
  const example = await readFile(new URL("../../../contracts/visuals/examples/fraction_bars.json", import.meta.url), "utf8");
  const { DOMParser } = new Window();
  const document = new DOMParser().parseFromString(page, "text/html");
  const snippet = document.querySelector("pre code")?.textContent;
  assert.ok(snippet);
  assert.deepEqual(JSON.parse(snippet), JSON.parse(example));
});

test("the pictures of the old Andean page are gone, and the icons stay", async () => {
  for (const name of ["wall.png", "motifs.png", "dancers.png", "manta.png", "frame.png"]) {
    const response = await fetch(`${base}/${name}`);
    assert.equal(response.status, 404, name);
    await response.arrayBuffer();
  }
  for (const name of ["icon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "manifest.webmanifest"]) {
    const response = await fetch(`${base}/${name}`);
    assert.equal(response.status, 200, name);
    await response.arrayBuffer();
  }
});

test("the page's service worker is served beside it, and asked for again each time", async () => {
  const response = await fetch(`${base}/push.js?lang=en`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/javascript/);
  assert.doesNotMatch(response.headers.get("cache-control") ?? "", /max-age=[1-9]/);
  await response.arrayBuffer();
});

test("Aule's logo is served, for paper and for the entry's near-dark, under the page's own policy", async () => {
  for (const name of ["aule-logo.svg", "aule-logo-dark.svg", "icon.svg"]) {
    const response = await fetch(`${base}/${name}`);
    assert.equal(response.status, 200, name);
    assert.equal(response.headers.get("content-type"), "image/svg+xml", name);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", name);
    assert.match(await response.text(), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/, name);
  }
  // The policy did not change for it: an image is the page's own or a data: address, as before.
  const page = await fetch(`${base}/`);
  assert.match(page.headers.get("content-security-policy") ?? "", /(^|; )img-src 'self' data:(;|$)/);
  await page.arrayBuffer();
});

test("redirects the bare path and hides everything outside it", async () => {
  const bare = await fetch(base, { redirect: "manual" });
  assert.equal(bare.status, 308);
  assert.equal(bare.headers.get("location"), "/playground/");

  assert.equal((await fetch(base.replace("/playground", "/"))).status, 404);
  assert.equal((await fetch(`${base}/../etc/passwd`)).status, 404);
  assert.equal((await fetch(`${base}/api/session`)).status, 405);
});

test("an odd address is answered, and the server stays up", async () => {
  // "//" and the like once read as a host with no name and ended the process.
  for (const target of ["//", "///", "/\\", "//?a=1", "//a:b", "//%09/example.com"]) {
    assert.equal(await raw(server, target), 404, target);
  }
  // A full address that is no address at all.
  assert.equal(await raw(server, "http://x:99999/"), 400);
  assert.equal(await raw(server, "//playground/healthz"), 200, "doubled slashes are folded");
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test("the old panel's addresses send the team to admin.meetaule.com, and its API and scripts are gone", async () => {
  const origin = new URL(base).origin;
  for (const path of ["/admin", "/admin/", "/playground/admin", "/playground/admin/"]) {
    for (const method of ["GET", "HEAD"]) {
      for (const query of ["", "?view=usage", "?next=https://evil.example/"]) {
        const response = await fetch(`${origin}${path}${query}`, { method, redirect: "manual" });
        assert.equal(response.status, 302, `${method} ${path}${query}`);
        // A fixed address: nothing of the request goes with it.
        assert.equal(response.headers.get("location"), "https://admin.meetaule.com/", `${method} ${path}${query}`);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(await response.text(), "");
      }
    }
  }
  for (const path of ["/api/admin/families", "/api/admin/build", "/api/admin/metrics", "/api/admin/weekly"]) {
    const response = await fetch(`${base}${path}`, { headers: { Accept: "text/html" }, redirect: "manual" });
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("location"), null, path);
    await response.arrayBuffer();
  }
  for (const path of ["/api/admin/grant", "/api/admin/ungrant"]) {
    assert.equal((await fetch(`${base}${path}`, { method: "POST", body: "{}" })).status, 404, path);
  }
  for (const name of ["admin.js", "pilot.js", "admin.html"]) {
    assert.equal((await fetch(`${base}/${name}`)).status, 404, name);
  }
  const bare = await fetch(`${base}?signin=cancelled`, { redirect: "manual" });
  assert.equal(bare.headers.get("location"), "/playground/?signin=cancelled");
});

test("the family guide's aliases keep the query, a link's ?src= with it, and reach the guide", async () => {
  const origin = new URL(base).origin;
  const headers = { Accept: "text/html" };
  for (const [page, words] of [
    ["/guia", /Guía para familias/],
    ["/guide", /A guide for families/],
  ] as const) {
    for (const path of [`/playground${page}/`, page, `${page}/`]) {
      for (const method of ["GET", "HEAD"]) {
        const response = await fetch(`${origin}${path}?src=cesar`, { method, headers, redirect: "manual" });
        assert.equal(response.status, 308, `${method} ${path}`);
        assert.equal(response.headers.get("location"), `/playground${page}?src=cesar`, path);
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
    }
    const guide = await fetch(`${origin}/playground${page}/`, { headers });
    assert.equal(guide.url, `${origin}/playground${page}`);
    assert.match(await guide.text(), words);
    const posted = await fetch(`${origin}/playground${page}/`, { method: "POST", headers, redirect: "manual" });
    assert.equal(posted.status, 404, "a write is no visit");
  }
});

// A session's id as the platform writes it (FIGMA.md D41).
const SESSION = "01a215c0-9f37-718e-b5cf-bb3c99184cdd";

test("a session's own address is the page, as the bare one is, and anything else in its place goes home (D41)", async () => {
  const origin = new URL(base).origin;
  const headers = { Accept: "text/html,application/xhtml+xml" };
  const page = await (await fetch(`${base}/`)).text();
  for (const method of ["GET", "HEAD"]) {
    const response = await fetch(`${base}/${SESSION}?src=feria`, { method, headers, redirect: "manual" });
    assert.equal(response.status, 200, method);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    // Never kept, and the address with the id in it goes to no other site in a Referer.
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    // No family is sent a session's address with a link's code: a ?src= there keeps nothing.
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(await response.text(), method === "GET" ? page : "");
  }
  // Anything else where the id goes is no id: a visit lands on the session page's own address...
  for (const junk of [
    `${SESSION}/`,
    SESSION.toUpperCase(),
    `${SESSION}0`,
    SESSION.slice(0, -1),
    SESSION.replaceAll("-", ""),
    `${SESSION}/${SESSION}`,
    "01a215c0-9f37-718e-b5cf-bb3c99184cdg",
    "session",
  ]) {
    const response = await fetch(`${base}/${junk}`, { headers, redirect: "manual" });
    assert.equal(response.status, 302, junk);
    assert.equal(response.headers.get("location"), "/playground/", junk);
  }
  // ...while a file, an API route or a write there stays an error, and outside the base path it is nothing.
  for (const path of [`/${SESSION}/app.js`, `/${SESSION}.js`, `/api/${SESSION}`]) {
    const response = await fetch(`${base}${path}`, { headers, redirect: "manual" });
    assert.equal(response.status, 404, path);
    await response.arrayBuffer();
  }
  assert.equal((await fetch(`${base}/${SESSION}`, { method: "POST", headers, redirect: "manual" })).status, 404);
  const outside = await fetch(`${origin}/${SESSION}`, { headers, redirect: "manual" });
  assert.equal(outside.status, 302);
  assert.equal(outside.headers.get("location"), "/playground/");
});

test("missing page visits return home, while API, file and write errors stay errors", async () => {
  const origin = new URL(base).origin;
  const headers = { Accept: "text/html,application/xhtml+xml" };
  for (const path of ["/old-page", "/playground/old-page"]) {
    const response = await fetch(`${origin}${path}?next=https://example.org`, { headers, redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/playground/");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  }
  for (const path of ["/api/missing", "/playground/api/missing", "/playground/api", "/playground/missing.js"]) {
    const response = await fetch(origin + path, { headers, redirect: "manual" });
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("location"), null);
    assert.deepEqual(await response.json(), { error: "not_found" });
  }
  for (const path of ["/admin/", "/playground/admin/", "/old-page", "/playground/old-page"]) {
    const response = await fetch(origin + path, { method: "POST", headers, redirect: "manual" });
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("location"), null);
  }
  assert.equal((await fetch(`${base}/old-page`, { redirect: "manual" })).status, 404);
});

test("refuses a wrong or missing code", async () => {
  for (const body of [{ code: "nope" }, {}, { code: 42 }]) {
    const response = await start(body);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "wrong_code" });
  }
  assert.equal((await start("not json")).status, 400);
  assert.equal((await start(JSON.stringify({ code: "x".repeat(5_000) }))).status, 400);
});

test("the right code gets a token for one room that asks for the tutor as an operator", async () => {
  const response = await start({ code: COMPLETE.PLAYGROUND_ACCESS_CODE, language: "en" }, { "X-Aule-Speech-Locale": "es-419" });
  assert.equal(response.status, 200);
  const session = await response.json();

  assert.equal(session.serverUrl, "wss://livekit.example.org");
  assert.match(session.room, /^playground-[\w-]{12}$/);
  assert.equal(session.expiresInSeconds, 1200);

  const verifier = new TokenVerifier(COMPLETE.LIVEKIT_API_KEY, COMPLETE.LIVEKIT_API_SECRET);
  const claims = await verifier.verify(session.token);
  assert.equal(claims.video?.room, session.room);
  assert.equal(claims.video?.roomJoin, true);
  assert.deepEqual(claims.video?.canPublishSources, ["microphone", "camera"]);
  assert.ok(!claims.video?.roomAdmin && !claims.video?.roomCreate && !claims.video?.roomList);
  assert.equal(claims.roomConfig?.departureTimeout, 120);
  assert.equal(claims.roomConfig?.emptyTimeout, 30);
  assert.equal(claims.roomConfig?.maxParticipants, 2);

  // The person can read all of it: the dispatch carries what the page chose and nothing else.
  const [dispatch] = claims.roomConfig?.agents ?? [];
  assert.equal(dispatch?.agentName, "aule-tutor");
  assert.deepEqual(JSON.parse(dispatch?.metadata ?? "{}"), { audience: "operator", language: "en" });
});

test("standalone operator dispatch forwards regional hints matching the teaching language", async () => {
  const verifier = new TokenVerifier(COMPLETE.LIVEKIT_API_KEY, COMPLETE.LIVEKIT_API_SECRET);
  for (const [language, hint, expected] of [
    ["es", "es-419", "es-419"], ["en", "en-GB", "en-GB"], ["en", "en-toolong", undefined],
  ] as const) {
    const response = await start({ code: COMPLETE.PLAYGROUND_ACCESS_CODE, language }, { "X-Aule-Speech-Locale": hint });
    const claims = await verifier.verify((await response.json()).token);
    assert.deepEqual(JSON.parse(claims.roomConfig?.agents?.[0]?.metadata ?? "{}"), {
      audience: "operator", language, ...(expected ? { speech_locale: expected } : {}),
    });
  }
});

test("an unknown language falls back to Spanish", async () => {
  const response = await start({ code: COMPLETE.PLAYGROUND_ACCESS_CODE, language: "fr" });
  const claims = await new TokenVerifier(
    COMPLETE.LIVEKIT_API_KEY,
    COMPLETE.LIVEKIT_API_SECRET,
  ).verify((await response.json()).token);

  assert.equal(JSON.parse(claims.roomConfig?.agents?.[0]?.metadata ?? "{}").language, "es");
});

test("too many wrong codes lock the endpoint, even for the right one", async () => {
  const locked = createPlayground(settings);
  await new Promise<void>((resolve) => locked.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(locked.address() as AddressInfo).port}/playground/api/session`;
  const post = (code: string) =>
    fetch(url, { method: "POST", body: JSON.stringify({ code }) }).then((r) => r.status);
  try {
    for (let attempt = 0; attempt < 10; attempt += 1) assert.equal(await post("guess"), 401);
    assert.equal(await post("guess"), 429);
    assert.equal(await post(COMPLETE.PLAYGROUND_ACCESS_CODE), 429);
  } finally {
    locked.close();
  }
});

const ENGINE_SESSION = "0198c5a0-0000-7000-8000-00000000e001";
const OTHER_SESSION = "0198c5a0-0000-7000-8000-00000000e002";

test("with a platform, the session and the supervisor's view come from it", async () => {
  const seen: { path: string; auth: string | undefined; body: unknown }[] = [];
  const platform = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    seen.push({ path: request.url ?? "", auth: request.headers.authorization, body: text ? JSON.parse(text) : null });
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/v1/sessions") {
      response.statusCode = 201;
      return response.end(JSON.stringify({ session_id: "s-1", serverUrl: "wss://x", token: "jwt", room: "r" }));
    }
    if (request.url === `/v1/sessions/${ENGINE_SESSION}/step`) {
      return response.end(JSON.stringify({ stage: "Calentamiento", route: [], card: null, closed: false }));
    }
    if (request.url === `/v1/sessions/${ENGINE_SESSION}/answers`) {
      return response.end(JSON.stringify({ stage: "Calentamiento", route: [], card: null, closed: false }));
    }
    if (request.url === `/v1/sessions/${OTHER_SESSION}/step`) {
      response.statusCode = 409;
      return response.end(JSON.stringify({ error: { code: "conflict", message: "not run by the engine" } }));
    }
    if (request.url === "/v1/sessions/s-1/supervisor") {
      return response.end(JSON.stringify({ brief: { goal: "Review" }, guidance: [] }));
    }
    response.statusCode = 403;
    response.end(JSON.stringify({ error: { code: "forbidden", message: "no consent" } }));
  });
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  const childId = "0198c5a0-0000-7000-8000-000000000001";
  const linked = createPlayground(
    readSettings({
      ...COMPLETE,
      AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}/`,
      AULE_ADMIN_TOKEN: "admin-token",
      PLAYGROUND_CHILD_ID: childId,
    }),
  );
  await new Promise<void>((resolve) => linked.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(linked.address() as AddressInfo).port}/playground/api`;
  const post = (path: string, body: object) =>
    fetch(`${url}/${path}`, { method: "POST", body: JSON.stringify(body) });
  try {
    const code = COMPLETE.PLAYGROUND_ACCESS_CODE;
    const session = await post("session", { code, language: "en" });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).session_id, "s-1");
    assert.deepEqual(seen[0], {
      path: "/v1/sessions",
      auth: "Bearer admin-token",
      body: { audience: "operator", language: "en", child_id: childId },
    });

    const view = await post("supervisor", { code, session_id: "s-1" });
    assert.deepEqual(await view.json(), { brief: { goal: "Review" }, guidance: [] });
    assert.equal((await post("supervisor", { code: "wrong", session_id: "s-1" })).status, 401);

    // A session the engine runs: where it stands, and an answer written on the page.
    const step = await post("step", { code, session_id: ENGINE_SESSION });
    assert.deepEqual(await step.json(), { stage: "Calentamiento", route: [], card: null, closed: false });
    assert.equal((await post("step", { code: "wrong", session_id: ENGINE_SESSION })).status, 401);
    assert.equal((await post("step", { code, session_id: "not-an-id" })).status, 400);
    const none = await post("step", { code, session_id: OTHER_SESSION });
    assert.equal(none.status, 409, "the page stops asking about a session the engine does not run");
    assert.deepEqual(await none.json(), { error: "no_step" });
    assert.equal((await post("answer", { code, session_id: ENGINE_SESSION })).status, 400, "an answer needs words");
    const answered = await post("answer", { code, session_id: ENGINE_SESSION, answer: " 3/8 ", explanation: "tres de ocho" });
    assert.equal(answered.status, 200);
    assert.deepEqual(seen.at(-1), {
      path: `/v1/sessions/${ENGINE_SESSION}/answers`,
      auth: "Bearer admin-token",
      body: { answer: "3/8", explanation: "tres de ocho" },
    });

    const refused = await post("supervisor", { code, session_id: "other" });
    assert.equal(refused.status, 502);
    assert.deepEqual(await refused.json(), { error: "platform", message: "no consent" });
  } finally {
    linked.close();
    platform.close();
  }
});

test("a new student's consents go with the locale the guardian read them in: one of the page's own, or none", async () => {
  // The consents of each child the stand-in platform was asked to make.
  const made: unknown[] = [];
  const platform = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/v1/me") return response.end(JSON.stringify({ guardian: { name: "Ana" }, family_id: "fam-1", children: [] }));
    if (request.url === "/v1/families/fam-1/children") {
      made.push(JSON.parse(Buffer.concat(chunks).toString("utf8")).consents);
      response.statusCode = 201;
      return response.end(JSON.stringify({ id: "0198c5a0-0000-7000-8000-000000000003", nickname: "Mati" }));
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ error: { code: "not_found", message: "no such path" } }));
  });
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  const linked = createPlayground(
    readSettings({ ...COMPLETE, AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}`, AULE_ADMIN_TOKEN: "admin-token" }),
  );
  await new Promise<void>((resolve) => linked.listen(0, "127.0.0.1", resolve));
  const create = (consentLocale: unknown, statistics?: unknown, improvement?: unknown) =>
    fetch(`http://127.0.0.1:${(linked.address() as AddressInfo).port}/playground/api/student`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `aule_guardian=${"ef".repeat(32)}` },
      body: JSON.stringify({ consent: true, name: "Mati", grade: "P3", remembers: false, keeps_transcripts: false, consent_locale: consentLocale, statistics, improvement }),
    });
  try {
    // As P04 was read: Spanish or English. Sent by no page, the platform records its own (es-PE).
    for (const [sent, recorded] of [["es-PE", "es-PE"], ["en-GB", "en-GB"], [undefined, undefined]] as const) {
      made.length = 0;
      assert.equal((await create(sent)).status, 201, String(sent));
      assert.deepEqual(made, [{ voice: true, memory: false, transcripts: false, policy_version: "playground-2026-12-v9", ...(recorded ? { locale: recorded } : {}) }]);
    }
    // Any other is no language the page has words in: refused before the platform is asked.
    made.length = 0;
    for (const sent of ["en-US", "es", "EN-GB", "", null, 42]) assert.equal((await create(sent)).status, 400, String(sent));
    const statistics = { granted: true, sex: "female", policy_version: "playground-statistics-v1", locale: "en-GB" };
    for (const change of [{ granted: false }, { granted: 1 }, { sex: null }, { sex: "text" }, { locale: "es" }, { policy_version: "old" }]) {
      assert.equal((await create("es-PE", { ...statistics, ...change })).status, 400);
    }
    assert.deepEqual(made, []);
    assert.equal((await create("es-PE", statistics)).status, 201);
    assert.deepEqual(made, [{ voice: true, memory: false, transcripts: false, policy_version: "playground-2026-12-v9", locale: "es-PE", statistics }]);
    // Keeping what is said to improve Aule: only a yes to the text shown.
    made.length = 0;
    const improvement = { granted: true, policy_version: "playground-improvement-v1", locale: "es-PE" };
    for (const change of [{ granted: false }, { granted: 1 }, { locale: "es" }, { policy_version: "playground-improvement-v0" }]) {
      assert.equal((await create("es-PE", undefined, { ...improvement, ...change })).status, 400);
    }
    assert.deepEqual(made, []);
    assert.equal((await create("es-PE", undefined, improvement)).status, 201);
    assert.deepEqual(made, [{ voice: true, memory: false, transcripts: false, policy_version: "playground-2026-12-v9", locale: "es-PE", improvement }]);
  } finally {
    linked.close();
    platform.close();
  }
});

test("only a signed-in guardian can read, correct and withdraw a statistics choice independently", async () => {
  const id = "00000000-0000-0000-0000-000000000000"; // Synthetic child.
  const token = "ef".repeat(32);
  const seen: unknown[] = [];
  const platform = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
    seen.push([request.method, request.url, request.headers.authorization, body]);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ sex: "female", granted: body?.granted, extra: "private" }));
  });
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  const linked = createPlayground(readSettings({
    ...COMPLETE, AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}`, AULE_ADMIN_TOKEN: "admin-token",
  }));
  await new Promise<void>((resolve) => linked.listen(0, "127.0.0.1", resolve));
  const request = (statistics?: unknown, signedIn = true) =>
    fetch(`http://127.0.0.1:${(linked.address() as AddressInfo).port}/playground/api/student/statistics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: signedIn ? `aule_guardian=${token}` : "" },
      body: JSON.stringify({ student_id: id, statistics }),
    });
  try {
    const approve = { granted: true, sex: "male", policy_version: "playground-statistics-v1", locale: "es-PE" };
    const revoke = { granted: false, policy_version: "playground-statistics-v0", locale: "es-PE" };
    assert.equal((await request(undefined, false)).status, 401);
    assert.equal((await request(approve, false)).status, 401);
    assert.equal((await request({ ...revoke, sex: "male" })).status, 400);
    assert.equal((await request({ ...approve, policy_version: revoke.policy_version })).status, 400);
    assert.equal((await request({ ...revoke, policy_version: "other" })).status, 400);
    assert.deepEqual(seen, []);
    assert.deepEqual(await (await request()).json(), { sex: "female" });
    assert.deepEqual(await (await request(approve)).json(), { granted: true });
    assert.deepEqual(await (await request(revoke)).json(), { granted: false });
    const path = `/v1/children/${id}/statistics`;
    assert.deepEqual(seen, [
      ["GET", path, `Bearer ${token}`, null],
      ["PUT", path, `Bearer ${token}`, approve],
      ["PUT", path, `Bearer ${token}`, revoke],
    ]);
  } finally {
    linked.close();
    platform.close();
  }
});

test("without a platform there is no supervisor to ask about", async () => {
  const response = await fetch(`${base}/api/supervisor`, {
    method: "POST",
    body: JSON.stringify({ code: COMPLETE.PLAYGROUND_ACCESS_CODE, session_id: "s-1" }),
  });
  assert.equal(response.status, 404);
});

test("served at the root, the page and its health probe still answer", async () => {
  const root = createPlayground(readSettings({ ...COMPLETE, PLAYGROUND_BASE_PATH: "/" }));
  await new Promise<void>((resolve) => root.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(root.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(`${origin}/`)).status, 200);
    assert.equal((await fetch(`${origin}/healthz`)).status, 200);
    // What the compose healthcheck asks for when the base path is "/": the
    // probe itself, not the page.
    assert.equal((await (await fetch(`${origin}//healthz`)).json()).ok, true);
    assert.equal(await raw(root, "//"), 200);
    for (const path of ["/admin", "/admin/"]) {
      const panel = await fetch(`${origin}${path}?view=usage`, { redirect: "manual" });
      assert.equal(panel.status, 302, path);
      assert.equal(panel.headers.get("location"), "https://admin.meetaule.com/", path);
    }
    const guide = await fetch(`${origin}/guia/?src=cesar`, { redirect: "manual" });
    assert.equal(guide.headers.get("location"), "/guia?src=cesar");
    assert.equal((await fetch(`${origin}/guia`)).status, 200);
    assert.equal((await fetch(`${origin}/${SESSION}`)).status, 200, "a session's own address");
    const missing = await fetch(`${origin}/old-page`, { headers: { Accept: "text/html" }, redirect: "manual" });
    assert.equal(missing.headers.get("location"), "/");
  } finally {
    root.close();
  }
});
