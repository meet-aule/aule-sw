import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { objectiveFrom, profileFrom } from "../src/students.ts";
import { rememberedSketch } from "../src/student-sketch.ts";
import { readTeachingContent } from "../src/teaching-content.ts";
import { COMPLETE } from "./fixtures.ts";
import { GRADES, INTERESTS } from "../web/src/contracts/student.ts";
import { teachingResource } from "../web/src/teaching-resources.ts";

const teachingContent = readTeachingContent(COMPLETE.AULE_CONTENT_DIR);
const TOKEN = "cd".repeat(32);
const LIAM = "01a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const SOFIA = "02a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const NEW = "03a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const MEMORY = "04a1f5f4-ede7-7028-a524-9d8e2f36b92c";
// A student of another family, and an id that is nobody's.
const OTHERS = "05a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const NOBODY = "06a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const EXAM = "07a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const SUBJECTS = ["matematica", "comunicacion", "ciencia", "personal_social", "ingles"];

// Stands in for the platform: one family with two students. Sofía cannot be
// read, as when the platform is slow or the student was just removed.
let recentReviews: unknown[] | null = [];
const seen: { method: string; path: string; auth: string | undefined; body: unknown }[] = [];
let keepsSubjects = true;
let memoryConsent = true;
let memories: unknown[] | null = [];
// Whether the platform says that Liam's diagnosis is still to be finished, and what.
let freeDiagnosis: boolean | undefined;
// How the platform says Liam's exam stands, what its routes for it answer, and what they were sent.
let examStanding: unknown;
let examAnswer: { status: number; value: unknown } = { status: 200, value: {} };
// The type its recording of a question is sent with. The bytes are invented, no recording.
let recordingType = "audio/mpeg";
const RECORDING = Buffer.from([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4]);
// Whether the platform has methods a student's school may teach with (AUL-19), and what it sends of them.
let keepsMethods = false;
const METHODS = [
  {
    subject: "math",
    family_subject: "matematica",
    methods: [
      { id: "minedu", name: "Currículo nacional (ejemplo)", for_families: "Texto inventado para las familias, número uno." },
      { id: "fichas", name: "Método de las fichas (ejemplo)", for_families: "Texto inventado para las familias, número dos." },
    ],
  },
];
// More students of the same family, and how many of them are being read now and at most. Invented.
let crowd: { id: string; nickname: string }[] = [];
let reading = 0;
let mostRead = 0;
// The platform's skills answer 500 while this is set.
let failSkills = false;
// Names the platform does not keep, and the code it answers each with (families.rs): one the
// tutor would not say to a child, and one with what a name does not have once cleaned. Invented.
const REFUSED_NAMES: Record<string, string> = { Nombremalo: "name_refused", "Mati 2": "name_invalid" };
const liam = () => ({
  id: LIAM,
  family_id: "fam-1",
  nickname: "Liam",
  birth_year: 2016,
  grade: "P4",
  language: "es",
  interests: ["fútbol", "robots"],
  notes: "from the team",
  tutor_name: "Aule",
  tutor_persona: "aventurero",
  tutor_persona_note: "Ve despacio.",
  tutor_mascot: "rex",
  ...(keepsSubjects ? { subjects: ["matematica", "latin"] } : {}),
  ...(keepsMethods ? { school_methods: { math: "fichas" } } : {}),
});
const platform = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  const body = text ? JSON.parse(text) : null;
  const path = request.url ?? "";
  const method = request.method ?? "";
  seen.push({ method, path, auth: request.headers.authorization, body });
  const answer = (status: number, value: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
  };
  const one = crowd.find(({ id }) => path === `/v1/children/${id}`);
  if (one) {
    mostRead = Math.max(mostRead, ++reading);
    await new Promise((done) => setTimeout(done, 5));
    reading--;
    if (one.nickname === "Demo 7") return answer(500, { error: { message: "broken" } });
    return answer(200, { child: { ...liam(), id: one.id, nickname: one.nickname }, consent: {} });
  }
  if (path === "/v1/auth/google") return answer(200, { client_id: "client-1" });
  if (request.headers.authorization !== `Bearer ${TOKEN}`) return answer(401, { error: { message: "who?" } });
  if (path === "/v1/me") {
    return answer(200, {
      guardian: { name: "Ana" },
      family_id: "fam-1",
      children: [
        { id: LIAM, nickname: "Liam" },
        { id: SOFIA, nickname: "Sofía" },
        ...crowd,
      ],
      ...(keepsSubjects ? { subjects: SUBJECTS } : {}),
      ...(keepsMethods
        ? { school_methods: [...METHODS, { subject: "Not An Id", methods: METHODS[0]?.methods }, { subject: "ciencia", methods: [{ id: "sin-nombre" }] }, "texto"] }
        : {}),
    });
  }
  // As the platform does (families.rs child_for): another family's student does not exist for this guardian.
  if ([OTHERS, NOBODY].some((id) => path.startsWith(`/v1/children/${id}`) || (path === "/v1/sessions" && body?.child_id === id))) {
    return answer(404, { error: { code: "not_found", message: "child not found" } });
  }
  if (path === `/v1/children/${LIAM}/skills` && failSkills) return answer(500, { error: { message: "broken" } });
  const refusedName = typeof body?.nickname === "string" ? REFUSED_NAMES[body.nickname] : undefined;
  if (refusedName && (path === "/v1/families/fam-1/children" || (path === `/v1/children/${LIAM}` && method === "PUT"))) {
    return answer(422, { error: { code: refusedName, message: "the platform's own words" } });
  }
  if (path === `/v1/children/${LIAM}` && method === "GET") {
    return answer(200, {
      child: liam(), consent: { voice: true, memory: memoryConsent, transcripts: false }, relationship: "GRMTH",
      first_session: { status: "in_progress" },
      ...(freeDiagnosis === undefined ? {} : { free_diagnosis: freeDiagnosis }),
      ...(examStanding === undefined ? {} : { exam: examStanding }),
    });
  }
  if (path.startsWith(`/v1/exams/${EXAM}/questions/`) && examAnswer.status === 200) {
    response.writeHead(200, { "Content-Type": recordingType });
    return response.end(RECORDING);
  }
  if (path === `/v1/children/${LIAM}/exam` || path.startsWith(`/v1/exams/${EXAM}/`)) return answer(examAnswer.status, examAnswer.value);
  if (path === `/v1/children/${LIAM}` && method === "PUT") return answer(200, liam());
  if (path === `/v1/children/${LIAM}/tutor_mascot` && method === "PUT") return answer(200, { ...liam(), tutor_mascot: body.mascot });
  if (path === "/v1/families/fam-1/children") return answer(201, { id: NEW, nickname: body.nickname });
  if (path.endsWith("/consents")) return answer(201, {});
  if (path === `/v1/children/${LIAM}/skills`) {
    return answer(200, {
      ability: -0.8,
      skills: [
        { skill_id: "a", attempts: 3, mastered: true },
        { skill_id: "b", attempts: 2, mastered: false },
        { skill_id: "c", attempts: 0, mastered: false },
      ],
      next: [
        { skill_id: "b", name: "Comparar fracciones", reason: "in_progress", p_now: 0.4 },
        { skill_id: "d", name: null },
        { skill_id: "e", name: "Fracciones equivalentes", reason: "ready" },
        { skill_id: "a", name: "Sumar hasta 20", reason: "review_due" },
        { skill_id: "c", name: "Restar hasta 10", reason: "in_progress" },
      ],
      reinforce: toReinforce,
    });
  }
  if (path === `/v1/children/${LIAM}/memories?limit=20`) {
    return memories ? answer(200, { memories }) : answer(503, {});
  }
  if (path === `/v1/children/${LIAM}/memories?limit=20&groups=true`) {
    return answer(200, {
      memories: [{ id: MEMORY, kind: "preference", content: "Le gusta el fútbol.", created_at: "2026-11-15T10:00:00Z" }],
    });
  }
  if (path === `/v1/children/${LIAM}/memories?limit=20&groups=true&before=older%2Bpage`) {
    return answer(200, { memories: [{ id: MEMORY, content: "Un recuerdo anterior." }], next: null });
  }
  if (path === `/v1/children/${LIAM}/sessions?limit=3`) {
    return recentReviews ? answer(200, { sessions: recentReviews }) : answer(503, { error: "unavailable" });
  }
  if (path === `/v1/children/${LIAM}/reviews`) {
    return answer(200, {
      reviews: [
        { session_id: "s-0", summary: "Practicó fracciones.", next_step: "Sigue comparar.", flags: [], created_at: "2026-11-17T23:10:00Z" },
      ],
    });
  }
  if (path === `/v1/children/${LIAM}/memories/${MEMORY}` && method === "DELETE") return answer(204, {});
  if (path === `/v1/children/${LIAM}/sessions/facts?limit=3`) return answer(200, { sessions: LATEST });
  if (path === "/v1/sessions") return answer(201, { session_id: "s-1", serverUrl: "wss://x", token: "jwt", room: "r" });
  answer(404, { error: { message: "no such path" } });
});

// What the platform's GET /v1/children/{id}/sessions/facts could send, with what the page must never show.
const MARK = "written-by-the-child";
const LATEST = [
  {
    started_at: "2026-11-24T15:10:00Z",
    seconds: 372.4,
    end_reason: "child_ended",
    breaks: 1,
    objective: { kind: "homework", subject: "matematica", topic: MARK, due: "2026-11-27" },
    exercises: { tried: 4, right: 3 },
    skills: ["Sumar hasta 20", "x".repeat(81), 7, "Restar hasta 10", "Contar hasta 100"],
    id: "s-1",
    child_turns: 22,
    guardian_summary: MARK,
  },
  {
    started_at: "2026-11-23T20:00:00Z",
    seconds: null,
    end_reason: "a_reason_from_a_newer_platform",
    breaks: -1,
    objective: { kind: "play", subject: "latin" },
    exercises: { tried: -2, right: 5 },
    skills: "Sumar hasta 20",
  },
  { started_at: "2026-11-22T20:00:00Z", seconds: 12, end_reason: "idle", breaks: 99, objective: { kind: "experiment", subject: null }, exercises: { tried: 2, right: 3 }, skills: [] },
  { started_at: "yesterday", seconds: 60, end_reason: "idle" },
  { started_at: "2026-11-20T20:00:00Z", seconds: 60, end_reason: "error", objective: { kind: "explore", subject: "other" } },
];

let base = "";
let server: ReturnType<typeof createPlayground>;
// What the platform says to reinforce: nothing, as from one that does not say it, unless a test sets it.
let toReinforce: unknown;

before(async () => {
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  server = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin" }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground`;
});
after(() => {
  server.close();
  platform.close();
});
beforeEach(() => {
  seen.length = 0;
  memoryConsent = true;
  memories = [];
  keepsSubjects = true;
  keepsMethods = false;
});

const COOKIE = `aule_guardian=${TOKEN}`;
const post = (path: string, body: unknown, cookie: string | null = COOKIE, extraHeaders: Record<string, string> = {}) =>
  fetch(`${base}/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders },
    body: JSON.stringify(body),
  });
const REQUIRED = { name: "Liam", grade: "P5" };
const PROFILE = {
  ...REQUIRED,
  language: "es",
  interests: ["fútbol", "ajedrez"],
  tone: "tranquilo",
  note: "",
  subjects: ["matematica", "ingles"],
  remembers: true,
  keeps_transcripts: false,
};

test("creation and full profile saves require a school grade before contacting the platform", async () => {
  for (const grade of [undefined, null, "", " ", "later", "P0", "P7", "S6", "p2", 3]) {
    assert.equal((await post("student", { ...PROFILE, grade, consent: true })).status, 400, String(grade));
    assert.equal((await post("student/save", { ...PROFILE, grade, student_id: LIAM })).status, 400, String(grade));
  }
  assert.deepEqual(seen, []);
});

test("a profile requires a name and grade and accepts only what the page offers", () => {
  // What the page did not answer is left out: never a refusal nobody gave, and nothing is kept without a yes.
  assert.deepEqual(profileFrom({ ...REQUIRED, name: " Liam " }), {
    ...REQUIRED,
    language: "es",
    interests: [],
    tone: "calido",
    note: "",
    subjects: null,
    relationship: null,
  });
  assert.equal(profileFrom({ ...REQUIRED, remembers: true })?.remembers, true);
  assert.equal(profileFrom({ ...REQUIRED, keeps_transcripts: false })?.keepsTranscripts, false);
  assert.deepEqual(profileFrom({ ...REQUIRED, interests: [" fútbol ", "fútbol"] })?.interests, ["fútbol"]);
  for (const grade of GRADES) assert.equal(profileFrom({ ...REQUIRED, grade })?.grade, grade);
  assert.equal(profileFrom({ ...REQUIRED, relationship: "" })?.relationship, null, "the relationship is optional");
  assert.equal(profileFrom({ ...REQUIRED, relationship: "MTH" })?.relationship, "MTH");
  for (const wrong of [
    {},
    { name: "x".repeat(41) },
    { name: "Liam", grade: "P7" },
    { name: "Liam", tone: "estricto" },
    { name: "Liam", interests: Array(11).fill("a").map((text, index) => `${text}${index}`) },
    { name: "Liam", interests: ["x".repeat(41)] },
    { name: "Liam", interests: "fútbol" },
    { name: "Liam", note: "x".repeat(201) },
    { name: "Liam", subjects: ["latin"] },
    { name: "Liam", remembers: "yes" },
    { name: "Liam", relationship: "MOM" },
  ]) {
    assert.equal(profileFrom({ grade: REQUIRED.grade, ...wrong }), null, JSON.stringify(wrong).slice(0, 60));
  }
});

test("what a session is for is one of four kinds, a subject, and a real day", () => {
  assert.equal(objectiveFrom(undefined), undefined);
  assert.deepEqual(objectiveFrom({ kind: "homework", subject: "matematica", topic: " fracciones ", due: "2026-11-27" }), {
    kind: "homework",
    subject: "matematica",
    topic: "fracciones",
    due: "2026-11-27",
  });
  assert.deepEqual(objectiveFrom({ kind: "explore", subject: "other" }), {
    kind: "explore",
    subject: "other",
    topic: "",
    due: null,
  });
  for (const wrong of [
    "homework",
    { kind: "play", subject: "matematica" },
    { kind: "homework", subject: "latin" },
    { kind: "homework", subject: "matematica", topic: "x".repeat(201) },
    { kind: "homework", subject: "matematica", due: "2026-02-30" },
    { kind: "homework", subject: "matematica", due: "mañana" },
  ]) {
    assert.equal(objectiveFrom(wrong), null, JSON.stringify(wrong).slice(0, 60));
  }
});

test("the account lists each student as the family set them up, and the subjects the platform keeps", async () => {
  const response = await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } });

  const body = await response.json();
  assert.deepEqual(body.subjects, SUBJECTS);
  assert.deepEqual(body.students, [
    {
      id: LIAM,
      name: "Liam",
      grade: "P4",
      language: "es",
      interests: ["fútbol", "robots"],
      tone: "aventurero",
      note: "Ve despacio.",
      // A subject the page does not know is left out.
      subjects: ["matematica"],
      remembers: true,
      keepsTranscripts: false,
      relationship: "GRMTH",
      // The tutor's mascot of the latest session, offered first on A05.
      mascot: "rex",
      // A first meeting cut short, which the student's next session takes up.
      firstMeeting: "in_progress",
    },
    // A student that cannot be read is still there to choose.
    { id: SOFIA, name: "Sofía" },
  ]);
  // The team's notes and the year of birth are not the page's to show.
  assert.ok(!JSON.stringify(body).includes("from the team"));
  assert.ok(!JSON.stringify(body).includes("2016"));
  assert.ok(seen.slice(1).every((call) => call.auth === `Bearer ${TOKEN}`), "every call is the guardian's own");
});

test("the account says whether each student's diagnosis is still to be finished, both answers kept, and nothing of one that cannot be read", async () => {
  const students = async () => (await (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json()).students;
  try {
    for (const answer of [true, false]) {
      freeDiagnosis = answer;
      const [liam, sofia] = await students();
      assert.equal(liam.freeDiagnosis, answer);
      assert.ok(!("freeDiagnosis" in sofia), "her profile could not be read");
    }
  } finally {
    freeDiagnosis = undefined;
  }
  assert.ok(!("freeDiagnosis" in (await students())[0]), "a platform that does not say it adds nothing");
});

test("how a student's exam stands reaches the page as the platform says it, and nothing that is not one", async () => {
  const exam = async () => (await (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json()).students[0].exam;
  try {
    examStanding = { status: "in_progress", due: true, again: false, result: false, exam: EXAM };
    assert.deepEqual(await exam(), { status: "in_progress", due: true, result: false });
    for (const unknown of [null, "finished", { status: "lost", due: true }]) {
      examStanding = unknown;
      assert.equal(await exam(), undefined);
    }
  } finally {
    examStanding = undefined;
  }
});

test("an exam's sheet reaches the page with its questions and what was answered, and nothing else the platform sent", async () => {
  const question = { n: 1, text: "¿Cuánto es 3 + 4?", figure: null, options: ["7", "8", "9"], unit: null, keys: null, audio: true, answer: MARK };
  const typed = { n: 2, text: "¿Cuánto mide?", figure: { kind: "number_line", min: 0, max: 5 }, options: [], unit: "cm", keys: "decimal" };
  const sheet = { id: EXAM, grade: "P4", form: 1, total: 2, status: "in_progress", questions: [question, typed], answers: { 1: { choice: 0 }, 2: {} } };
  const shown = {
    id: EXAM,
    questions: [
      { n: 1, text: "¿Cuánto es 3 + 4?", figure: null, options: ["7", "8", "9"], unit: "", keys: "text", audio: true },
      { n: 2, text: "¿Cuánto mide?", figure: typed.figure, options: [], unit: "cm", keys: "decimal", audio: false },
    ],
    answers: { 1: { choice: 0 }, 2: {} },
  };
  examAnswer = { status: 200, value: sheet };
  const started = await post("student/exam/start", { student_id: LIAM });
  assert.equal(started.status, 200);
  assert.deepEqual(await started.json(), shown);
  assert.deepEqual(seen.at(-1), { method: "POST", path: `/v1/children/${LIAM}/exam`, auth: `Bearer ${TOKEN}`, body: {} });

  examAnswer = { status: 200, value: { open: sheet, finished: null } };
  assert.deepEqual(await (await post("student/exam", { student_id: LIAM })).json(), { open: shown, finished: null });
  assert.equal(seen.at(-1)?.method, "GET");

  // A sheet with a question that cannot be shown is no sheet.
  examAnswer = { status: 200, value: { ...sheet, questions: [question, { n: 2 }] } };
  assert.equal((await post("student/exam/start", { student_id: LIAM })).status, 502);
});

test("an answer is an option, a short text or neither, and each refusal has its own word for the page", async () => {
  examAnswer = { status: 200, value: {} };
  const reply = (value: unknown, more: Record<string, unknown> = {}) =>
    post("student/exam/answer", { student_id: LIAM, exam_id: EXAM, question: 3, reply: value, ...more });
  for (const [sent, kept] of [[{ choice: 2 }, { choice: 2 }], [{ typed: " 12,5 " }, { typed: "12,5" }], [{}, {}]]) {
    assert.deepEqual(await (await reply(sent)).json(), { kept: 3 });
    assert.deepEqual(seen.at(-1), { method: "PUT", path: `/v1/exams/${EXAM}/answers/3`, auth: `Bearer ${TOKEN}`, body: kept });
  }
  // How long the question was in front of the student goes on with its reply when it is a whole number of
  // milliseconds. Anything else in its place is left out, and the reply goes on as one from a page that sent none.
  for (const [shown_ms, kept] of [[41250, { choice: 2, shown_ms: 41250 }], [-1, { choice: 2 }], [1.5, { choice: 2 }], ["41250", { choice: 2 }], [null, { choice: 2 }], [{}, { choice: 2 }]]) {
    assert.deepEqual(await (await reply({ choice: 2 }, { shown_ms })).json(), { kept: 3 }, JSON.stringify(shown_ms));
    assert.deepEqual(seen.at(-1)?.body, kept, JSON.stringify(shown_ms));
  }
  assert.deepEqual(await (await reply({}, { shown_ms: 900 })).json(), { kept: 3 });
  assert.deepEqual(seen.at(-1)?.body, { shown_ms: 900 }, "«No lo sé» has its time too");
  seen.length = 0;
  for (const wrong of [undefined, null, "7", { choice: -1 }, { choice: 1.5 }, { choice: 1, typed: "7" }, { typed: "" }, { typed: "1".repeat(21) }]) {
    assert.equal((await reply(wrong)).status, 400, JSON.stringify(wrong));
  }
  for (const wrong of [{ question: 0 }, { question: "3" }, { exam_id: "../me" }]) assert.equal((await reply({}, wrong)).status, 400);
  assert.equal(seen.length, 0, "nothing that is not an answer is sent");
  for (const [status, shown, word] of [[400, 422, "unreadable"], [409, 409, "exam_moved"], [503, 503, "exam_unavailable"], [404, 404, "not_found"], [500, 502, "platform"]] as const) {
    examAnswer = { status, value: { error: { message: "the platform's own words" } } };
    const refused = await reply({ typed: "siete" });
    assert.deepEqual([refused.status, (await refused.json()).error], [shown, word]);
  }
});

test("a question's recording reaches the page as the platform keeps it, asked for as the guardian", async () => {
  examAnswer = { status: 200, value: {} };
  const hear = (more: Record<string, unknown> = {}) => post("student/exam/audio", { student_id: LIAM, exam_id: EXAM, question: 3, ...more });
  const heard = await hear();
  assert.deepEqual([heard.status, heard.headers.get("content-type"), heard.headers.get("cache-control")], [200, "audio/mpeg", "no-store"]);
  assert.deepEqual(Buffer.from(await heard.arrayBuffer()), RECORDING);
  assert.deepEqual(seen.at(-1), { method: "GET", path: `/v1/exams/${EXAM}/questions/3/audio`, auth: `Bearer ${TOKEN}`, body: null });
  seen.length = 0;
  for (const wrong of [{ question: 0 }, { question: "3" }, { question: 101 }, { exam_id: "../me" }]) assert.equal((await hear(wrong)).status, 400);
  assert.equal(seen.length, 0, "nothing that is not a question of a sheet is asked for");
  assert.equal((await fetch(`${base}/api/student/exam/audio`, { headers: { Cookie: COOKIE } })).status, 405);
  assert.equal((await post("student/exam/audio", { student_id: LIAM, exam_id: EXAM, question: 3 }, null)).status, 401);
  // What is not a recording is not passed on, and a question that has none is a plain 404.
  recordingType = "application/json";
  const other = await hear();
  recordingType = "audio/mpeg";
  assert.deepEqual([other.status, (await other.json()).error], [502, "platform"]);
  examAnswer = { status: 404, value: { error: { message: "the platform's own words" } } };
  const none = await hear();
  assert.deepEqual([none.status, await none.json()], [404, { error: "not_found" }]);
});

test("what an exam says is read with its level's place, its areas and the question to go over", async () => {
  const names = (es: string) => ({ es, en: `${es} (en)` });
  const levels = ["Uno", "Dos", "Tres", "Cuatro"].map(names);
  const result = {
    id: EXAM, grade: "P4", form: 1, total: 20, status: "finished", finished_at: "2026-12-30T15:00:00Z", again_at: "2027-01-29T15:00:00Z", right: 12,
    level: { id: "tres", position: 2, says: names("Algo") }, levels, areas: [{ id: "a", name: names("Números"), right: 3, total: 5 }],
    plan: [{ name: "Comparar fracciones", learned: true, skill: MARK }, { name: " ", learned: false }, { name: "Medir con regla" }], review: 7, before: null, answers: MARK,
  };
  examAnswer = { status: 200, value: result };
  const finished = await post("student/exam/finish", { student_id: LIAM, exam_id: EXAM });
  assert.deepEqual(await finished.json(), {
    id: EXAM, grade: "P4", right: 12, total: 20, level: 2, levels, areas: [{ name: names("Números"), right: 3, total: 5 }],
    plan: [{ name: "Comparar fracciones", learned: true }, { name: "Medir con regla", learned: false }], review: 7, againAt: "2027-01-29T15:00:00Z", before: null,
  });
  assert.deepEqual(seen.at(-1), { method: "POST", path: `/v1/exams/${EXAM}/finish`, auth: `Bearer ${TOKEN}`, body: {} });
  examAnswer = { status: 200, value: { ...result, level: { position: 4 } } };
  assert.equal((await post("student/exam/finish", { student_id: LIAM, exam_id: EXAM })).status, 502, "a level that is not on the scale");
});

test("a card follows a consented conversation, independently of profile interests, without sending memory text", async () => {
  const account = async () => (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json();
  memories = [{ id: MEMORY, kind: "preference", content: "Le encanta el tiranosaurio." }];
  memoryConsent = false;
  assert.equal((await account()).students[0].sketch, undefined);
  assert.ok(!seen.some(call => call.path.includes("/memories")));
  memoryConsent = true;
  const body = await account();
  assert.equal(body.students[0].sketch, "dinosaurios");
  assert.deepEqual(body.students[0].interests, ["fútbol", "robots"]);
  assert.equal(body.students[1].sketch, undefined);
  assert.ok(!JSON.stringify(body).includes("tiranosaurio"));
  assert.ok(!JSON.stringify(body).includes(MEMORY));
  assert.deepEqual(seen.filter(call => call.path.includes("/memories")), [
    { method: "GET", path: `/v1/children/${LIAM}/memories?limit=20`, auth: `Bearer ${TOKEN}`, body: null },
  ]);
  memories = [{ kind: "preference", content: "Loves singing." }];
  assert.equal((await account()).students[0].sketch, "música");
  memories = null;
  assert.equal((await account()).students[0].sketch, undefined);
});

test("an account with many students is read a few at a time, in order, and one that fails keeps its name", async () => {
  crowd = Array.from({ length: 60 }, (_, n) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, nickname: `Demo ${n}` }));
  try {
    const { students } = await (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json();
    assert.deepEqual(students.slice(2).map(({ name }: { name: string }) => name), crowd.map(({ nickname }) => nickname));
    assert.equal(students[2 + 6].grade, "P4");
    assert.equal(students[2 + 7].grade, undefined);
    assert.ok(mostRead > 1 && mostRead <= 8, `${mostRead} at once`);
  } finally {
    crowd = [];
  }
});

test("only a current, recognizable preference supplies a sketch", () => {
  const old = { kind: "preference", content: "Le gusta el FÚTBOL." };
  assert.equal(rememberedSketch([{ kind: "struggle", content: "leer" }, { ...old, related_to: MEMORY, content: "Piano" }, old]), "fútbol");
  for (const content of ["No le gusta el fútbol.", "Doesn’t like dogs", "Le gusta otra cosa.", 5]) {
    assert.equal(rememberedSketch([{ kind: "preference", content }, old]), undefined);
  }
  for (const topic of INTERESTS) assert.equal(rememberedSketch([{ kind: "preference", content: topic }]), topic);
});

test("a platform that keeps no subjects is shown as one", async () => {
  keepsSubjects = false;

  const body = await (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json();

  assert.equal(body.subjects, null);
  assert.equal(body.students[0].subjects, null);
});

// Regression: #649, the child was made before its consents: one whose voice consent then failed was refused
// by every session, and a second press made another child.
test("a new student and the consents the guardian chose are one request, in the language they read them in", async () => {
  assert.equal((await post("student", { ...PROFILE, name: "Mateo", consent: true }, null)).status, 401);
  assert.equal((await post("student", { ...PROFILE, name: "Mateo" })).status, 400, "not without the guardian's yes");
  assert.equal((await post("student", { ...PROFILE, grade: "P7", consent: true })).status, 400);
  seen.length = 0;

  // Read in English, for a student whose sessions are in Spanish: the locale is the reading's, not the student's.
  const response = await post("student", {
    ...PROFILE,
    name: "Mateo",
    remembers: false,
    keeps_transcripts: true,
    relationship: "FTH",
    consent: true,
    consent_locale: "en-GB",
  });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { id: NEW, name: "Mateo" });
  // The child and its consents in one request, written together: nothing is asked of /consents after it.
  assert.deepEqual(seen.map((call) => [call.method, call.path]), [["GET", "/v1/me"], ["POST", "/v1/families/fam-1/children"]]);
  assert.deepEqual(seen[1]?.body, {
    nickname: "Mateo",
    grade: "P5",
    language: "es",
    interests: ["fútbol", "ajedrez"],
    tutor_persona: "tranquilo",
    tutor_persona_note: "",
    relationship: "FTH",
    subjects: ["matematica", "ingles"],
    consents: { voice: true, memory: false, transcripts: true, policy_version: "playground-2026-12-v9", locale: "en-GB" },
  });
  assert.ok(seen.every((call) => call.auth === `Bearer ${TOKEN}`), "every call is the guardian's own");
});

test("a student made in the onboarding carries its answers and its consents in the request that makes it", async () => {
  seen.length = 0;
  // The name step asks for the grade. The family questions come later, from home.
  const response = await post("student", {
    consent: true,
    consent_locale: "es-PE",
    name: "Mati",
    grade: "P4",
    language: "es",
    interests: [],
    tone: "calido",
    note: "",
    remembers: true,
    keeps_transcripts: false,
  });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { id: NEW, name: "Mati" });
  assert.deepEqual(
    seen.filter((call) => call.method !== "GET").map((call) => [call.path, call.body]),
    [[
      "/v1/families/fam-1/children",
      {
        nickname: "Mati",
        grade: "P4",
        language: "es",
        interests: [],
        tutor_persona: "calido",
        tutor_persona_note: "",
        relationship: "",
        consents: { voice: true, memory: true, transcripts: false, policy_version: "playground-2026-12-v9", locale: "es-PE" },
      },
    ]],
  );

  // A page that did not ask what is kept, nor say the language: no answer is sent for either, never a refusal,
  // and the platform records the answers in its own locale.
  seen.length = 0;
  assert.equal((await post("student", { consent: true, name: "Mati", grade: "P4" })).status, 201);
  assert.deepEqual((seen.find((call) => call.path.endsWith("/children"))?.body as Record<string, unknown>).consents, {
    voice: true,
    policy_version: "playground-2026-12-v9",
  });
});

test("the mascot a student chooses on A05 is kept for their next session, and only one the page draws", async () => {
  assert.equal((await post("student/mascot", { student_id: LIAM, mascot: "hop" }, null)).status, 401);
  seen.length = 0;
  for (const mascot of ["dragon", "", "Rex", 3, undefined]) {
    assert.equal((await post("student/mascot", { student_id: LIAM, mascot })).status, 400, String(mascot));
  }
  assert.deepEqual(seen, [], "nothing that is not a mascot reaches the platform");

  const response = await post("student/mascot", { student_id: LIAM, mascot: "hop" });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { mascot: "hop" });
  assert.deepEqual(seen, [{ method: "PUT", path: `/v1/children/${LIAM}/tutor_mascot`, auth: `Bearer ${TOKEN}`, body: { mascot: "hop" } }]);
});

test("the three family choices update the current profile once and never write consents or school settings", async () => {
  keepsMethods = true;
  const choices = {
    student_id: LIAM, scope: "preferences", interests: ["dibujo", "música"],
    note: "Ayuda con las tareas. Prepararse para los exámenes.", tone: "jugueton",
  };
  // Even stale or extra fields must not override the profile the platform has now.
  const response = await post("student/save", {
    ...choices, grade: "S1", language: "en", remembers: false, keeps_transcripts: true,
    relationship: "FTH", school_methods: null, subjects: [],
  });
  assert.equal(response.status, 200);
  assert.deepEqual(seen.map(call => call.method), ["GET", "PUT", "GET"]);
  assert.deepEqual(seen[1].body, {
    nickname: "Liam", grade: "P4", language: "es", relationship: "GRMTH",
    birth_year: 2016, notes: "from the team", interests: choices.interests,
    tutor_persona: choices.tone, tutor_persona_note: choices.note,
  });
  assert.ok(seen.every(call => call.auth === `Bearer ${TOKEN}` && call.path === `/v1/children/${LIAM}`));
});

test("a family choice needs all three fields, with up to ten of the editor's interests", async () => {
  const choices = { student_id: LIAM, scope: "preferences", interests: INTERESTS.slice(0, 10), tone: "calido", note: "" };
  assert.equal((await post("student/save", choices, null)).status, 401);
  for (const invalid of [
    { interests: undefined }, { interests: ["unknown"] }, { interests: INTERESTS.slice(0, 11) },
    { tone: undefined }, { tone: "unknown" }, { note: undefined }, { note: "x".repeat(201) },
  ]) {
    assert.equal((await post("student/save", { ...choices, ...invalid })).status, 400);
  }
  assert.equal(seen.length, 0);
  assert.equal((await post("student/save", choices)).status, 200);
  assert.equal((await post("student/save", { ...choices, student_id: OTHERS })).status, 404);
  assert.equal(seen.filter(call => call.method === "PUT").length, 1);
});

test("saving keeps what the page does not show and records only the consent that changed", async () => {
  assert.equal((await post("student/save", { student_id: LIAM, ...PROFILE }, null)).status, 401);
  assert.equal((await post("student/save", { student_id: "nope", ...PROFILE })).status, 400);
  assert.equal((await post("student/save", { student_id: LIAM, ...PROFILE, tone: "estricto" })).status, 400);
  seen.length = 0;

  const response = await post("student/save", { student_id: LIAM, ...PROFILE, remembers: false });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).id, LIAM);
  assert.deepEqual(seen.find((call) => call.method === "PUT")?.body, {
    nickname: "Liam",
    grade: "P5",
    language: "es",
    interests: ["fútbol", "ajedrez"],
    tutor_persona: "tranquilo",
    // An empty note removes the one that was there; so does an empty relationship.
    tutor_persona_note: "",
    relationship: "",
    subjects: ["matematica", "ingles"],
    birth_year: 2016,
    notes: "from the team",
  });
  assert.deepEqual(
    seen.filter((call) => call.path.endsWith("/consents")).map((call) => call.body),
    [{ purpose: "memory", granted: false, policy_version: "playground-2026-12-v9" }],
  );
  assert.ok(seen.every((call) => call.auth === `Bearer ${TOKEN}`), "every call is the guardian's own");

  // What the page did not answer stays as the family chose it: Liam keeps his memory, and nothing is recorded.
  seen.length = 0;
  assert.equal((await post("student/save", { student_id: LIAM, ...PROFILE, remembers: undefined, keeps_transcripts: undefined })).status, 200);
  assert.deepEqual(seen.filter((call) => call.path.endsWith("/consents")), []);
});

test("a name the platform does not keep is passed on by its code, for the page to say why, never in its words", async () => {
  for (const [name, code] of Object.entries(REFUSED_NAMES)) {
    const made = await post("student", { ...PROFILE, name, consent: true });
    assert.equal(made.status, 422, name);
    assert.deepEqual(await made.json(), { error: code });
    const saved = await post("student/save", { student_id: LIAM, ...PROFILE, name });
    assert.equal(saved.status, 422, name);
    assert.deepEqual(await saved.json(), { error: code });
  }
});

test("subjects are not sent to a platform that does not keep them", async () => {
  keepsSubjects = false;

  await post("student/save", { student_id: LIAM, ...PROFILE });

  const sent = seen.find((call) => call.method === "PUT")?.body as Record<string, unknown>;
  assert.equal("subjects" in sent, false);
});

test("the methods a school may teach with are the platform's, and a student's is what the family chose from them", async () => {
  // A platform without methods offers none, and its students have no such choice.
  const without = await (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json();
  assert.equal("school_methods" in without, false);
  assert.equal("schoolMethods" in without.students[0], false);

  keepsMethods = true;
  const body = await (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json();
  // Each subject with its methods by id, name and line for families; what is not one is left out.
  assert.deepEqual(body.school_methods, METHODS);
  assert.deepEqual(body.students[0].schoolMethods, { math: "fichas" });
});

test("a student's school method is one of a list, by its id, and never a text someone typed", () => {
  assert.deepEqual(profileFrom({ ...REQUIRED, school_methods: { math: "fichas" } })?.schoolMethods, { math: "fichas" });
  // «No lo sé», said as null or as nothing chosen.
  assert.equal(profileFrom({ ...REQUIRED, school_methods: null })?.schoolMethods, null);
  assert.equal(profileFrom({ ...REQUIRED, school_methods: {} })?.schoolMethods, null);
  // Not asked: the profile says nothing of it, so what was chosen stays.
  assert.equal("schoolMethods" in (profileFrom(REQUIRED) ?? {}), false);
  for (const wrong of [
    "fichas",
    "Colegio de Ejemplo",
    ["fichas"],
    { math: "Colegio de Ejemplo" },
    { math: 3 },
    { math: null },
    { "Mi colegio": "fichas" },
    Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`materia${index}`, "fichas"])),
  ]) {
    assert.equal(profileFrom({ ...REQUIRED, school_methods: wrong }), null, JSON.stringify(wrong).slice(0, 60));
  }
});

test("the family's choice of method is sent as chosen, cleared with «No lo sé», and left alone when the page does not ask", async () => {
  keepsMethods = true;
  const sent = async (extra: Record<string, unknown>) => {
    seen.length = 0;
    const response = await post("student/save", { student_id: LIAM, ...PROFILE, ...extra });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).schoolMethods, { math: "fichas" }, "as the platform has it");
    return seen.find((call) => call.method === "PUT")?.body as Record<string, unknown>;
  };
  assert.deepEqual((await sent({ school_methods: { math: "minedu" } })).school_methods, { math: "minedu" });
  assert.equal((await sent({ school_methods: null })).school_methods, null);
  // A page that does not ask for a method sends nothing of it: the platform keeps what it has.
  assert.equal("school_methods" in (await sent({})), false);
  // A text is refused here, before the platform is asked anything.
  seen.length = 0;
  assert.equal((await post("student/save", { student_id: LIAM, ...PROFILE, school_methods: { math: "Colegio de Ejemplo" } })).status, 400);
  assert.equal(seen.length, 0);
  // A new student carries the choice too.
  await post("student", { ...PROFILE, name: "Mateo", school_methods: { math: "fichas" }, consent: true });
  assert.deepEqual((seen.find((call) => call.path.endsWith("/children"))?.body as Record<string, unknown>).school_methods, { math: "fichas" });
});

test("what is kept about a student is short enough to read, and one memory can be forgotten", async () => {
  assert.equal((await post("student/known", { student_id: LIAM }, null)).status, 401);

  const known = await post("student/known", { student_id: LIAM });

  assert.deepEqual(await known.json(), {
    mastered: 1,
    practising: 1,
    practice: { reinforce: [], revisit: ["Sumar hasta 20"], ongoing: ["Comparar fracciones"] },
    next: ["Comparar fracciones", "Fracciones equivalentes", "Sumar hasta 20"],
    memories: [{ id: MEMORY, text: "Le gusta el fútbol." }],
    // Each summary says which session it is of, so the family can report it (src/ai-report.ts).
    sessions: [{ day: "2026-11-17T23:10:00Z", summary: "Practicó fracciones.", next: "Sigue comparar.", session_id: "s-0" }],
  });

  assert.equal((await post("student/forget", { student_id: LIAM, memory_id: "nope" })).status, 400);
  const forgotten = await post("student/forget", { student_id: LIAM, memory_id: MEMORY });
  assert.equal(forgotten.status, 200);
  assert.deepEqual(seen.at(-1), {
    method: "DELETE",
    path: `/v1/children/${LIAM}/memories/${MEMORY}`,
    auth: `Bearer ${TOKEN}`,
    body: null,
  });
});

test("what to reinforce comes first, once, and in place of what is merely under way", async () => {
  toReinforce = ["Sumar hasta 20", 7, "  ", " Medir ángulos "];
  try {
    const known = await (await post("student/known", { student_id: LIAM, scope: "summaries" })).json();
    assert.deepEqual(known.practice, { reinforce: ["Sumar hasta 20", "Medir ángulos"], revisit: [], ongoing: [] });
  } finally {
    toReinforce = undefined;
  }
});

test("older memories use the guardian's cookie and do not depend on reviews", async () => {
  const body = { student_id: LIAM, before: "older+page" };
  assert.equal((await post("student/memories", body, null)).status, 401);
  assert.equal((await post("student/memories", { ...body, before: {} })).status, 400);
  const page = await post("student/memories", body);
  assert.deepEqual(await page.json(), { memories: [{ id: MEMORY, text: "Un recuerdo anterior." }] });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].auth, `Bearer ${TOKEN}`);
});

test("a student's latest sessions are facts the page can show, and nothing else the platform sent", async () => {
  assert.equal((await post("student/sessions", { student_id: LIAM }, null)).status, 401);
  assert.equal((await post("student/sessions", { student_id: "nope" })).status, 400);
  seen.length = 0;

  const response = await post("student/sessions", { student_id: LIAM });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, {
    sessions: [
      {
        day: "2026-11-24T15:10:00Z",
        minutes: 6,
        kind: "homework",
        subject: "matematica",
        // Two at most, each a name of the catalogue's length.
        skills: ["Sumar hasta 20", "Restar hasta 10"],
        // How many were tried; how many were right is not the home's (a child lands there).
        tried: 4,
        breaks: 1,
        ending: "child_ended",
      },
      // What is not one of the platform's values is left out, and counts that are not counts are none.
      { day: "2026-11-23T20:00:00Z", minutes: null, kind: null, subject: null, skills: [], tried: 0, breaks: 0, ending: null },
      // A session shorter than a minute is one minute; more right than tried is no count at all. One of the team's experiments says so.
      { day: "2026-11-22T20:00:00Z", minutes: 1, kind: "experiment", subject: null, skills: [], tried: 0, breaks: 0, ending: "idle" },
    ],
  });
  // A start that is not a date is not shown; three at most.
  assert.equal(body.sessions.length, 3);
  // The topic typed on A04 · Detalles, the review's words and the platform's ids never reach the page.
  const sent = JSON.stringify(body);
  assert.ok(!sent.includes(MARK));
  assert.ok(!sent.includes("Practicó fracciones"), "the review's summary stays behind");
  for (const key of ["topic", "due", "id", "guardian_summary", "child_turns", "content", "right", "summary", "next_step"]) {
    assert.ok(!sent.includes(`"${key}"`), key);
  }
  assert.deepEqual(
    seen.map((call) => [call.method, call.path, call.auth]).sort(),
    [
      ["GET", `/v1/children/${LIAM}/sessions/facts?limit=3`, `Bearer ${TOKEN}`],
    ],
  );
});

test("a student who is not the family's, or is nobody's, is a plain 404 on every route, the same for both", async () => {
  const routes: [string, Record<string, unknown>][] = [
    ["student/read", {}],
    ["student/known", {}],
    ["student/memories", {}],
    ["student/sessions", {}],
    ["student/exam", {}],
    ["student/exam/start", {}],
    ["student/save", PROFILE],
    ["student/mascot", { mascot: "rex" }],
    ["student/days", { days: [] }],
    ["student/days/sign", {}],
    ["student/forget", { memory_id: MEMORY }],
    ["student/remove", {}],
  ];
  for (const [route, more] of routes) {
    const answers: string[] = [];
    for (const id of [OTHERS, NOBODY]) {
      const response = await post(route, { student_id: id, ...more });
      assert.equal(response.status, 404, `${route} for ${id}`);
      assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
      answers.push(await response.text());
    }
    // Nothing of the platform's words, and nothing that tells one from the other.
    assert.deepEqual(answers, ['{"error":"not_found"}', '{"error":"not_found"}'], route);
  }
  // A memory that is not this student's is no different.
  const stray = await post("student/forget", { student_id: LIAM, memory_id: OTHERS });
  assert.equal(stray.status, 404);
  assert.deepEqual(await stray.json(), { error: "not_found" });
});

test("a session cannot be started for a student who is not the family's: the same plain 404", async () => {
  // A server of its own: an attempt counts towards the day's sessions of the shared one.
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  const own = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin" }));
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  try {
    for (const id of [OTHERS, NOBODY]) {
      const response = await fetch(`http://127.0.0.1:${(own.address() as AddressInfo).port}/playground/api/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: COOKIE },
        body: JSON.stringify({ student_id: id, language: "es" }),
      });
      assert.equal(response.status, 404, id);
      assert.equal(await response.text(), '{"error":"not_found"}');
      assert.equal(response.headers.get("set-cookie"), null, "no recovery ticket for a session that was not started");
    }
  } finally {
    own.close();
  }
});

test("a platform that fails is still a 502, not a student who is missing", async () => {
  failSkills = true;
  try {
    const response = await post("student/known", { student_id: LIAM });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).error, "platform");
  } finally {
    failSkills = false;
  }
});

test("a session carries what the family said it is for, and nothing when they said nothing", async () => {
  const objective = { kind: "exam_prep", subject: "comunicacion", topic: "el resumen", due: "2026-11-27" };
  assert.equal((await post("session", { student_id: LIAM, objective: { kind: "play" } })).status, 400);
  assert.equal(seen.length, 0, "a session is not asked for with an objective that is not one");

  await post("session", { student_id: LIAM, language: "es", objective, tutor_mascot: "hummingbird" }, COOKIE, { "X-Aule-Speech-Locale": "es-419" });
  assert.deepEqual(seen.at(-1)?.body, {
    audience: "child", progressive_board: true, language: "es", speech_locale: "es-419", child_id: LIAM, objective, tutor_mascot: "hummingbird",
  });

  // Only the edge supplies the recognition hint. Arbitrary voices never reach the agent.
  await post("session", { student_id: LIAM, language: "es", speech_locale: "es-419", tutor_mascot: "custom", pitch: 12, spanish_tutor_voice: "custom" });
  assert.deepEqual(seen.at(-1)?.body, { audience: "child", progressive_board: true, language: "es", child_id: LIAM });
});

test("a page set to the engine asks for it on an ordinary family session", async () => {
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  const withEngine = createPlayground(
    readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin", PLAYGROUND_ENGINE: "1" }),
  );
  await new Promise<void>((resolve) => withEngine.listen(0, "127.0.0.1", resolve));
  try {
    const objective = { kind: "homework", subject: "matematica", topic: "fracciones", due: null };
    await fetch(`http://127.0.0.1:${(withEngine.address() as AddressInfo).port}/playground/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: COOKIE },
      body: JSON.stringify({ student_id: LIAM, language: "es", objective }),
    });
  } finally {
    withEngine.close();
  }

  assert.deepEqual(seen.at(-1)?.body, {
    audience: "child",
    progressive_board: true,
    language: "es",
    child_id: LIAM,
    objective: { kind: "homework", subject: "matematica", topic: "fracciones", due: null },
    engine: true,
  });
});

test("an experiment is asked for by its own name, never with the engine or an objective", async () => {
  const objective = { kind: "explore", subject: "matematica", topic: null, due: null };
  for (const wrong of [{ experiment: "party" }, { experiment: "teach", objective }, { experiment: "teach", language: "en" }]) {
    assert.equal((await post("session", { student_id: LIAM, language: "es", ...wrong })).status, 400);
  }
  assert.equal(seen.length, 0);
  await post("session", { student_id: LIAM, language: "es", experiment: "teach" });
  assert.deepEqual(seen.at(-1)?.body, {
    audience: "child", progressive_board: true, language: "es", child_id: LIAM, experiment: "teach",
  });
});

test("a question of the diagnosis is gone over in a session of its own, never with an objective", async () => {
  const exam_question = { exam: EXAM, question: 7 };
  const objective = { kind: "explore", subject: "matematica", topic: null, due: null };
  for (const wrong of [{ exam_question: null }, { exam_question: { exam: EXAM } }, { exam_question: { exam: "me", question: 7 } }, { exam_question, objective }]) {
    assert.equal((await post("session", { student_id: LIAM, language: "es", ...wrong })).status, 400, JSON.stringify(wrong));
  }
  assert.equal(seen.length, 0);
  await post("session", { student_id: LIAM, language: "es", exam_question });
  assert.deepEqual(seen.at(-1)?.body, { audience: "child", progressive_board: true, language: "es", child_id: LIAM, exam_question });
});

test("the BFF uses the child's selected guided activity only for the authorized, unedited question", async () => {
  const spanish = teachingResource(teachingContent, "add-fractions", "es")!.practiceTopic;
  const english = teachingResource(teachingContent, "add-fractions", "en")!.practiceTopic;
  const url = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  const server = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: url, AULE_ADMIN_TOKEN: "admin", PLAYGROUND_ENGINE: "1" }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const session = (data: object) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/playground/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: COOKIE },
      body: JSON.stringify(data),
    });
    const objective = { kind: "explore", subject: "matematica", topic: spanish, due: null };
    const wanted = { student_id: LIAM, language: "es", objective, practice: "add-fractions" };
    for (const change of [
      { practice: "unknown" }, { practice: "compare-fractions" }, { language: "es-PE" }, { language: "en" },
      { objective: { ...objective, topic: "my own question" } },
    ]) assert.equal((await session({ ...wanted, ...change })).status, 400);
    assert.equal(seen.length, 0, "a mismatched handoff never reaches the platform");
    assert.equal((await session({ ...wanted, language: "en", objective: { ...objective, topic: english } })).status, 400);
    assert.equal(seen.at(-1)?.path, `/v1/children/${LIAM}`, "the language is checked as the guardian");
    assert.equal((await session(wanted)).status, 200);
    assert.deepEqual(seen.at(-1), { method: "POST", path: "/v1/sessions", auth: `Bearer ${TOKEN}`, body: {
      audience: "child", progressive_board: true, child_id: LIAM, language: "es", objective,
    } });
    assert.equal((await session({ ...wanted, practice: undefined, engine: false })).status, 200);
    assert.deepEqual(seen.at(-1)?.body, { audience: "child", progressive_board: true, child_id: LIAM, language: "es", objective, engine: true });
  } finally {
    server.close();
  }
});

// #597: an older report can already be on screen while the next one is being prepared.
test("the summaries scope checks a recent review as the guardian without fetching memories or disclosing the session list", async () => {
  const request = { student_id: LIAM, scope: "summaries" };
  assert.equal((await post("student/known", request, null)).status, 401);
  assert.equal((await post("student/known", { ...request, student_id: OTHERS })).status, 404);
  const now = new Date().toISOString();
  const waiting = { id: "synthetic-unlisted", started_at: now, ended_at: now, reviewed: false };
  for (const [sessions, pending] of [
    [[], false],
    [[{ ...waiting, started_at: null }], false],
    [[{ ...waiting, ended_at: null }], false],
    [[{ ...waiting, ended_at: "not a date" }], false],
    [[{ ...waiting, ended_at: new Date(Date.now() - 3600_000).toISOString() }], false],
    [[{ ...waiting, reviewed: true }], false],
    [[{ started_at: null }, waiting], true],
  ] as const) {
    recentReviews = [...sessions];
    seen.length = 0;
    const response = await post("student/known", request);
    assert.equal(response.status, 200);
    const view = await response.json();
    assert.deepEqual(Object.keys(view).sort(), ["pending", "practice", "sessions"]);
    assert.equal(view.pending, pending);
    assert.equal(view.sessions[0].session_id, "s-0");
    assert.deepEqual(view.practice.revisit, ["Sumar hasta 20"]);
    assert.ok(!JSON.stringify(view).includes("synthetic-unlisted"));
    assert.ok(seen.every(({ path, auth }) => !path.includes("/memories") && auth === `Bearer ${TOKEN}`));
  }
  recentReviews = null;
  const uncertain = await post("student/known", request);
  const view = await uncertain.json();
  assert.equal(uncertain.status, 200);
  assert.equal(view.sessions[0].session_id, "s-0", "a missed status read does not hide existing summaries");
  assert.equal(view.pending, null, "unable to check is different from a completed review");
  recentReviews = [];
});
