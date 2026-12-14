// Invented PCM and provider responses. The only actual HTTP traffic is to the
// loopback playground. Nothing in this suite needs an account or a model key.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { readStudent } from "../src/students.ts";
import { MAX_AUDIO_BYTES, SAMPLE_RATE } from "../web/src/contracts/interview.ts";
import { COMPLETE } from "./fixtures.ts";

const ID = "10000000-0000-4000-8000-000000000001";
const TOKEN = "ab".repeat(32);
const CLIP = new Uint8Array(SAMPLE_RATE * 2).fill(15);
const MODEL = "jev-1.14.0";

async function setup(t: TestContext, enabled = true) {
  const env = {
    ...COMPLETE, PLAYGROUND_VOICE_INTERVIEW: enabled ? "1" : "0",
    AULE_PLATFORM_URL: "https://platform.example.org", AULE_ADMIN_TOKEN: "test-admin",
    ASSEMBLYAI_API_KEY: "test-stt", TYPESAFE_API_KEY: "test-classifier",
  };
  const settings = readSettings(env);
  const server = createPlayground(settings);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const calls: Request[] = [];
  const replies = {
    profile: () => Response.json({ child: { id: ID, nickname: "Demo" }, consent: { voice: true } }),
    speech: () => Response.json({ text: " Cuarto de primaria. ", words: ["unused"] }),
    jev: () => Response.json({ model: MODEL, answers: { grade: { type: "choice", choice: "P4", confidence: 0.98 } } }),
  };
  const local = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(new Request(url, init));
    if (url === env.AULE_PLATFORM_URL + "/v1/children/" + ID) return replies.profile();
    if (url === "https://sync.assemblyai.com/v1/transcribe") return replies.speech();
    if (url === "https://api.typesafe.ai/v1/systemone") return replies.jev();
    throw new Error("unexpected request");
  });
  const send = (question = "grade", headers: Record<string, string> = {}, body = CLIP) =>
    local(origin + "/playground/api/student/interview", {
      method: "POST", body, headers: {
        origin, Cookie: `aule_guardian=${TOKEN}`, "Content-Type": "audio/pcm",
        "X-Aule-Question": question, "X-Aule-Student": ID, "X-Aule-Language": "es", ...headers,
      },
    });
  return { send, calls, replies, read: () => readStudent(settings, TOKEN, ID) };
}

test("the interview endpoint is absent by default", async t => {
  const { send, calls, read } = await setup(t, false);
  assert.equal((await send()).status, 404);
  assert.equal(calls.length, 0);
  assert.equal((await read()).voiceInterview, undefined);
});

test("the microphone is offered per consenting profile and provider keys never reach it", async t => {
  const { read, replies } = await setup(t);
  const student = await read();
  assert.equal(student.voiceInterview, true);
  assert.doesNotMatch(JSON.stringify(student), /test-stt|test-classifier/);
  replies.profile = () => Response.json({ child: { id: ID, nickname: "Demo" }, consent: { voice: false } });
  assert.equal((await read()).voiceInterview, undefined);
});

test("only a same-origin adult with current access and consent can send a bounded clip", async t => {
  const { send, calls, replies } = await setup(t);
  assert.equal((await send("grade", { Cookie: "" })).status, 401);
  assert.equal((await send("grade", { origin: "https://other.example.org" })).status, 403);
  assert.equal((await send("grade", { origin: "" })).status, 403);
  assert.equal((await send("unknown")).status, 400);
  for (const key of ["Content-Type", "X-Aule-Student", "X-Aule-Language"]) {
    assert.equal((await send("grade", { [key]: "invalid" })).status, 400);
  }
  for (const size of [0, 6, CLIP.length + 1, MAX_AUDIO_BYTES + 2]) {
    assert.equal((await send("grade", {}, new Uint8Array(size))).status, size > MAX_AUDIO_BYTES ? 413 : 400);
  }
  assert.equal(calls.length, 0);
  for (const profile of [
    () => Response.json({ error: { message: "private" } }, { status: 404 }),
    () => Response.json({ child: { id: "other", nickname: "Demo" }, consent: { voice: true } }),
    () => Response.json({ child: { id: ID, nickname: "Demo" }, consent: { voice: false } }),
    () => Response.json({ child: { id: ID, nickname: "Demo" } }),
  ]) {
    replies.profile = profile;
    const response = await send();
    assert.equal(response.status, 403);
    assert.doesNotMatch(await response.text(), /private/);
  }
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => call.method === "GET" && call.headers.get("authorization") === `Bearer ${TOKEN}`));
});

test("each service receives just its own input and the answer is a suggestion, never a write", async t => {
  const { send, calls } = await setup(t);
  const response = await send();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { text: "Cuarto de primaria.", grade: "P4" });
  assert.equal(calls.length, 3);
  const [profile, speech, jev] = calls;
  assert.equal(profile.method, "GET");
  assert.equal(speech.headers.get("authorization"), "test-stt");
  assert.equal(speech.headers.get("x-aai-model"), "universal-3-6-pro");
  const form = await speech.formData();
  assert.deepEqual(Array.from(form.keys()), ["audio", "config"]);
  const audio = form.get("audio") as File;
  assert.equal(audio.type, "audio/pcm");
  assert.deepEqual(new Uint8Array(await audio.arrayBuffer()), CLIP);
  assert.deepEqual(JSON.parse(await (form.get("config") as File).text()), { sample_rate: SAMPLE_RATE, channels: 1, language_codes: ["es"] });
  assert.equal(jev.headers.get("authorization"), "Bearer test-classifier");
  const body = await jev.json();
  assert.deepEqual(body.state, { answer: "Cuarto de primaria." });
  assert.deepEqual(Object.keys(body.questions), ["grade"]);
  assert.equal(Object.keys(body.questions.grade.criteria).length, 12);
  assert.equal(body.model, MODEL);
  assert.ok(!JSON.stringify(body).includes(ID));
  for (const request of [speech, jev]) {
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.has("cookie"), false);
    assert.equal(request.headers.has("x-aule-student"), false);
  }
});

test("expectations bypass the classifier, even when the text needs shortening", async t => {
  const { send, calls, replies } = await setup(t);
  const text = "a".repeat(212);
  replies.speech = () => Response.json({ text });
  assert.deepEqual(await (await send("expectation", { "X-Aule-Language": "en" })).json(), { text });
  assert.equal(calls.length, 2);
  const config = (await calls[1].formData()).get("config") as File;
  assert.deepEqual(JSON.parse(await config.text()).language_codes, ["en"]);
});

test("one batched request for interests, only known, strongly affirmed options suggested", async t => {
  const { send, calls, replies } = await setup(t);
  const text = "Le gusta la música y el fútbol, los videojuegos no.";
  replies.speech = () => Response.json({ text });
  replies.jev = () => Response.json({ model: MODEL, answers: {
    like0: { type: "noul", noul: 0.98 }, like1: { type: "noul", noul: 0.01 },
    like2: { type: "noul", noul: 0.52 }, like3: { type: "noul", noul: 2 },
    like4: { type: "noul", noul: 0.93 }, like5: { type: "noul", noul: "yes" },
    other: { type: "noul", noul: 1 },
  } });
  assert.deepEqual(await (await send("interests")).json(), { text, likes: ["Deportes", "Música y arte"] });
  assert.equal(calls.length, 3);
  const { questions } = await calls[2].json();
  assert.equal(Object.keys(questions).length, 6);
  assert.match(questions.like4.instructions, /painting/);
  assert.match(questions.like1.criteria.false, /dislikes/);
});

test("ambiguous or invalid grades and provider failures leave the transcript for manual choice", async t => {
  const { send, replies } = await setup(t);
  for (const [choice, confidence, model = MODEL] of [["unknown", 1], ["S6", 1], ["S4", 1], ["P4", 0.5], ["P4", 2], ["P4", 1, "other"]]) {
    replies.jev = () => Response.json({ model, answers: { grade: { type: "choice", choice, confidence } } });
    assert.deepEqual(await (await send()).json(), { text: "Cuarto de primaria." });
  }
  replies.jev = () => { throw new Error("private"); };
  assert.deepEqual(await (await send()).json(), { text: "Cuarto de primaria." });
});

test("a missing or conflicting level needs clarification without spending a classification call", async t => {
  const { send, replies, calls } = await setup(t);
  for (const text of ["Cuarto.", "¿Primaria o secundaria?", "Fourth grade."]) {
    replies.speech = () => Response.json({ text });
    assert.deepEqual(await (await send()).json(), { text });
  }
  assert.equal(calls.length, 6);
  const text = "Fourth year of secondary school.";
  replies.speech = () => Response.json({ text });
  replies.jev = () => Response.json({ model: MODEL, answers: { grade: { type: "choice", choice: "S4", confidence: 0.95 } } });
  assert.deepEqual(await (await send("grade", { "X-Aule-Language": "en" })).json(), { text, grade: "S4" });
});

test("silent clips, provider failures and daily limits never echo provider bodies or retry", async t => {
  const { send, calls, replies } = await setup(t);
  replies.speech = () => Response.json({ text: " " });
  assert.equal((await send()).status, 422);
  replies.speech = () => Response.json({ error: "private" }, { status: 500 });
  for (let i = 1; i < 12; i++) {
    const response = await send();
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "unavailable" });
  }
  assert.equal((await send()).status, 429);
  assert.equal(calls.filter(call => call.method === "POST").length, 12);
});
