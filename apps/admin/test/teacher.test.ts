// Synthetic PCM and account. No outside services, files of speech or real devices.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { decode, encode, Phrases } from "../web/src/screens/Live/LiveVoice.ts";
import { FakePlatform, logged, signIn, startConsole, write } from "./fake-platform.ts";

const platform = await new FakePlatform().listen();
let base = "";
let close = () => {};
let cookie = "";
const path = "/api/teacher";
const target = "/v1/admin/teacher";
const offer = "11111111-1111-4111-8111-111111111111";
const call = "22222222-2222-4222-8222-222222222222";
const poll = { action: "poll", call };
const invite = { action: "invite", offer };
const active = { state: "active", call };
const post = (body: unknown) => write(base, path, body, { cookie });

before(async () => {
  ({ base, close } = await startConsole(platform));
  cookie = await signIn(base);
});
after(() => {
  close();
  platform.close();
});

test("only the authenticated live page can ask for a microphone, never a camera", async () => {
  for (const [route, session, allowed] of [
    ["/live", "", false],
    ["/live?lang=en", cookie, true],
    ["/live", cookie, true],
    ["/teacher-mic.js", cookie, false],
    ["/families", cookie, false],
  ] as const) {
    const response = await fetch(base + route, { headers: { Cookie: session } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("permissions-policy"),
      "camera=(), microphone=" + (allowed ? "(self)" : "()") + ", geolocation=(), payment=(), usb=()");
    if (allowed) assert.equal(response.headers.get("cache-control"), "no-store");
    await response.arrayBuffer();
  }
});

test("the teacher route needs a team login and a same-origin write, and cannot accept", async () => {
  const from = platform.heard.length;
  assert.equal((await write(base, path, invite)).status, 401);
  assert.equal((await write(base, path, invite, { cookie, origin: "https://elsewhere.example.org" })).status, 403);
  assert.equal((await write(base, path, invite, { cookie, type: "text/plain" })).status, 415);
  assert.equal((await fetch(base + path, { headers: { Cookie: cookie } })).status, 405);
  for (const bad of [
    { action: "accept", call }, { action: "poll" }, { action: "invite", offer: "other" },
    ...["!", "", "AA==", "AA A=", "AAAA", "A".repeat(427_000)].map(audio => ({ action: "voice", call, audio })),
  ]) assert.equal((await post(bad)).status, 400);
  assert.equal(platform.heard.length, from);
});

test("only the login, call and one bounded phrase cross the console, never in a log", async () => {
  const audio = encode(new Int16Array(160_000).fill(1234));
  const voice = { action: "voice", call, audio };
  const pending = { state: "pending", call };
  const from = platform.heard.length;
  const log = await logged(async () => {
    for (const [body, result] of [
      [invite, pending], [voice, active], [poll, { ...active, audio }], [{ action: "leave", call }, { state: "idle" }],
    ] as const) {
      platform.once("POST " + target, { status: 200, body: { ...result, secret: "private" } });
      const response = await post({ ...body, extra: "not sent" });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), result);
      assert.deepEqual(platform.heard.at(-1)?.body, body);
    }
  });
  for (const heard of platform.heard.slice(from)) {
    assert.equal(heard.path, target);
    assert.equal(heard.headers.authorization, "Bearer " + [...platform.tokens][0]);
  }
  assert.ok(!log.join("").includes(audio.slice(0, 20)));
  assert.ok(!log.join("").includes(call));
});

test("unexpected and cross-call audio never reaches the caller", async () => {
  for (const reply of [{ ...active, audio: "!" }, { ...active, call: offer, audio: "AAA=" },
    { state: "pending", call, audio: "AAA=" }, { state: "idle", audio: "AAA=" }]) {
    platform.once("POST " + target, { status: 200, body: reply });
    assert.deepEqual(await (await post(poll)).json(), { state: "idle" });
  }
  platform.once("POST " + target, { status: 409, body: { error: "expired" } });
  const gone = await post(poll);
  assert.equal(gone.status, 409);
  assert.deepEqual(await gone.json(), { error: "call_unavailable" });
});

test("little-endian PCM round-trips signs and both extrema, rejecting partial samples", () => {
  const signed = new Int16Array([-32768, -256, -1, 0, 1, 255, 32767]);
  assert.deepEqual([...decode(encode(signed))], [...signed].map(sample => sample / 32768));
  for (const bad of ["AA==", "AA A=", "", "!", "A".repeat(426_672)]) assert.throws(() => decode(bad));
});

test("pause detection ignores silence and clicks and forgets the current phrase on mute", () => {
  const phrases = new Phrases();
  const quiet = new Int16Array(640);
  const spoken = new Int16Array(640).fill(-1300);
  for (let i = 0; i < 500; i++) assert.equal(phrases.take(quiet), undefined);
  phrases.take(spoken);
  for (let i = 0; i < 10; i++) assert.equal(phrases.take(quiet), undefined);
  phrases.take(spoken);
  phrases.take(spoken);
  phrases.reset();
  for (let i = 0; i < 10; i++) assert.equal(phrases.take(quiet), undefined);
  for (let i = 0; i < 2; i++) phrases.take(spoken);
  for (let i = 0; i < 9; i++) assert.equal(phrases.take(quiet), undefined);
  assert.equal(phrases.take(quiet)?.length, 16 * 640);
  for (let i = 1; i < 250; i++) assert.equal(phrases.take(spoken), undefined);
  assert.equal(phrases.take(spoken)?.length, 160_000);
});
