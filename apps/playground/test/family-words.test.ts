// What a family tells Aule: a stand-in platform, and a speech provider that is never called.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { readSettings } from "../src/config.ts";
import { hearing } from "../src/family-words.ts";
import { createPlayground } from "../src/server.ts";
import { pcm } from "../web/src/pcm.ts";
import { COMPLETE } from "./fixtures.ts";

const TOKEN = "cd".repeat(32);
const OWN = "01a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const OTHERS = "05a1f5f4-ede7-7028-a524-9d8e2f36b92c";

let kept: Record<string, string | null>;
const seen: { method: string; path: string; body: unknown }[] = [];
const platform = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
  seen.push({ method: request.method!, path: request.url!, body });
  const own = request.url === `/v1/children/${OWN}/family_words` && request.headers.authorization === `Bearer ${TOKEN}`;
  if (own && request.method === "PUT") kept = body;
  response.writeHead(own ? 200 : 404, { "Content-Type": "application/json" });
  response.end(JSON.stringify(own ? kept : { error: { code: "not_found", message: "child" } }));
});
const listen = (server: ReturnType<typeof createServer>) =>
  new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));

const real = globalThis.fetch;
const asked: { url: URL; init: RequestInit }[] = [];
let provider: () => Response;
const servers: ReturnType<typeof createPlayground>[] = [];
let bases: { voiced: string; mute: string };

before(async () => {
  const settings = { ...COMPLETE, AULE_PLATFORM_URL: `http://127.0.0.1:${await listen(platform)}`, AULE_ADMIN_TOKEN: "operator" };
  const started = await Promise.all([{ ...settings, ASSEMBLYAI_API_KEY: "synthetic-key" }, settings].map(async (env) => {
    const server = createPlayground(readSettings(env));
    servers.push(server);
    return `http://127.0.0.1:${await listen(server)}/playground/api/student/`;
  }));
  bases = { voiced: started[0], mute: started[1] };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "token.assemblyai.com") return real(input, init);
    asked.push({ url, init: init! });
    return provider();
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = real;
  for (const server of [...servers, platform]) server.close();
});
beforeEach(() => {
  kept = { about: "Es curiosa", hopes: null, care: null };
  seen.length = asked.length = 0;
  provider = () => Response.json({ token: "one-answer", expires_in_seconds: 60 });
});

const post = (path: string, body: object, base = bases.voiced, cookie = `aule_guardian=${TOKEN}`) =>
  real(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });

test("the family reads and keeps its three answers, and learns whether it can say them aloud", async () => {
  const read = await post("words", { student_id: OWN });
  assert.deepEqual(await read.json(), { about: "Es curiosa", hopes: "", care: "", voice: true });
  const words = { about: "", hopes: "Que disfrute", care: "Una mudanza" };
  const saved = await post("words", { student_id: OWN, ...words, extra: "no" }, bases.mute);
  assert.deepEqual(await saved.json(), { ...words, voice: false });
  assert.deepEqual(seen.at(-1), { method: "PUT", path: `/v1/children/${OWN}/family_words`, body: words });
});

test("an answer left out or too long is refused before the platform", async () => {
  for (const body of [{ about: "a" }, { about: "a", hopes: "", care: "x".repeat(2001) }, { about: 3, hopes: "", care: "" }]) {
    assert.equal((await post("words", { student_id: OWN, ...body })).status, 400);
  }
  assert.deepEqual(seen, []);
});

test("a spoken answer gets a short pass that only hears, and never the key", async () => {
  const response = await post("hear", { student_id: OWN });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { token: "one-answer" });
  assert.equal(asked.length, 1);
  assert.equal(new Headers(asked[0].init.headers).get("authorization"), "synthetic-key");
  assert.deepEqual(JSON.parse(String(asked[0].init.body)), {
    product: "streaming", expires_in_seconds: 60, max_session_duration_seconds: 180, access: { tts: { enabled: false } },
  });
});

test("only the family's own student and a server with a key get a pass", async () => {
  assert.equal((await post("hear", { student_id: OWN }, bases.voiced, "")).status, 401);
  assert.equal((await post("hear", { student_id: OTHERS })).status, 404);
  assert.equal((await post("hear", { student_id: OWN }, bases.mute)).status, 404);
  assert.equal(asked.length, 0);
});

test("the page may reach the provider only where the family can talk", async () => {
  const policy = async (base: string) =>
    (await real(base.replace("api/student/", ""))).headers.get("content-security-policy") ?? "";
  assert.match(await policy(bases.voiced), /connect-src [^;]*wss:\/\/streaming\.assemblyai\.com/);
  assert.doesNotMatch(await policy(bases.mute), /assemblyai/);
});

test("a provider that fails says nothing of its own, and an hour has its limit", async () => {
  provider = () => new Response("SECRET", { status: 500 });
  const failed = await post("hear", { student_id: OWN });
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "speech" });
  const statuses = [];
  for (let i = 0; i < 31; i++) statuses.push((await post("hear", { student_id: OWN })).status);
  assert.equal(statuses.at(-1), 429);
  assert.ok(asked.length <= 30);
});

test("the microphone is offered only while the provider gives passes, asked again after a while", async () => {
  let clock = 0;
  const family = hearing("synthetic-key", () => clock);
  assert.deepEqual(await Promise.all([family.hears(), family.hears()]), [true, true]);
  assert.equal(asked.length, 1, "asked once for both");
  // Without balance it refuses: known at the next question, and asked again within a minute or so.
  provider = () => new Response("SECRET", { status: 401 });
  clock += 5 * 60_000;
  assert.equal(await family.hears(), false);
  clock += 59_000;
  assert.equal(await family.hears(), false);
  assert.equal(asked.length, 2);
  provider = () => Response.json({ token: "one-answer" });
  clock += 2_000;
  assert.equal(await family.hears(), true);
  // An answer that got no pass says so for the next family.
  family.refused();
  assert.equal(await family.hears(), false);
  assert.equal(await hearing("").hears(), false);
  assert.equal(asked.length, 3);
});

test("speech is sent at a rate a phone's connection carries, without clipping round", () => {
  assert.deepEqual([...pcm(new Float32Array([1, 1, 1, -1, -1, -1, 0.5]), 3)], [32_767, -32_767]);
  assert.deepEqual([...pcm(new Float32Array([2, -2, 0]), 1)], [32_767, -32_767, 0]);
});
