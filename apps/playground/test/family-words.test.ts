// What a family tells Aule: a stand-in platform, and a speech provider that is never called.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const TOKEN = "cd".repeat(32);
const OWN = "01a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const OTHERS = "05a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const SPEECH = { audio: Buffer.from("synthetic").toString("base64"), type: "audio/webm;codecs=opus" };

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
  const started = await Promise.all([{ ...settings, DEEPGRAM_API_KEY: "synthetic-key" }, settings].map(async (env) => {
    const server = createPlayground(readSettings(env));
    servers.push(server);
    return `http://127.0.0.1:${await listen(server)}/playground/api/student/`;
  }));
  bases = { voiced: started[0], mute: started[1] };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "api.deepgram.com") return real(input, init);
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
  provider = () => Response.json({ results: { channels: [{ alternatives: [{ transcript: " Le cuesta dividir. " }] }] } });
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

test("a recording is written down once by a provider asked to keep nothing", async () => {
  const response = await post("transcribe", { student_id: OWN, ...SPEECH, language: "es" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { words: "Le cuesta dividir." });
  assert.equal(asked.length, 1);
  const { url, init } = asked[0];
  assert.equal(url.searchParams.get("mip_opt_out"), "true");
  assert.equal(url.searchParams.get("language"), "es");
  assert.equal(Buffer.from(init.body as Uint8Array).toString(), "synthetic");
  assert.equal(new Headers(init.headers).get("authorization"), "Token synthetic-key");
});

test("only the family's own student, a real recording and a server with a key reach the provider", async () => {
  assert.equal((await post("transcribe", { student_id: OWN, ...SPEECH }, bases.voiced, "")).status, 401);
  assert.equal((await post("transcribe", { student_id: OTHERS, ...SPEECH })).status, 404);
  for (const bad of [{ type: "text/html" }, { audio: "<no>" }, { audio: "" }]) {
    assert.equal((await post("transcribe", { student_id: OWN, ...SPEECH, ...bad })).status, 400);
  }
  assert.equal((await post("transcribe", { student_id: OWN, ...SPEECH }, bases.mute)).status, 404);
  assert.equal(asked.length, 0);
});

test("a provider that fails says nothing of what it was sent, and an hour has its limit", async () => {
  provider = () => new Response("SECRET words", { status: 500 });
  const failed = await post("transcribe", { student_id: OWN, ...SPEECH });
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "speech" });
  const statuses = [];
  for (let i = 0; i < 31; i++) statuses.push((await post("transcribe", { student_id: OWN, ...SPEECH })).status);
  assert.equal(statuses.at(-1), 429);
  assert.ok(asked.length <= 30);
});
