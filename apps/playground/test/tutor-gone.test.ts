// The tutor's agent leaves the room while the session shows (it crashed, or
// its worker restarted). The page asks the platform until the tutor comes
// back or the platform closes the session (`agent_lost`), and only then ends:
// a tutor that drops and comes back within the platform's grace never ends it.
import assert from "node:assert/strict";
import { noTeacher, pageScript, statementSource } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { GONE_POLL_MS, TutorGone } from "../web/src/tutor-gone.ts";
import { seeYou } from "../web/src/class-days.ts";
import { GOOD_ENDINGS, farewellLines, farewellTitle } from "../web/src/farewell-words.ts";
import { farewell } from "../web/src/screens/Farewell/state.ts";
import { endedMessage, languageOf, recoveryMessage } from "../web/src/session-messages.ts";

const flush = () => new Promise((resolve) => setImmediate(resolve));

type Recovery = { available: boolean; session_id: string; end_reason?: string | null; language?: string };
type Participant = { kind: number; identity: string; attributes?: { state: string } };
type Farewell = Parameters<typeof farewell.set>[0];

/** The platform's answers, one per question, and how many were asked. */
function platform(...answers: (Recovery | null | Error)[]) {
  const asked: number[] = [];
  return {
    asked,
    ask: async () => {
      asked.push(Date.now());
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer instanceof Error) throw answer;
      return answer ?? null;
    },
  };
}

const OPEN = { available: true, session_id: "s1" };
// The room has no tutor and the platform's grace has not run out: still open.
const AWAY = { available: false, session_id: "s1", end_reason: null };
const LOST = { available: false, session_id: "s1", end_reason: "agent_lost", language: "es" };

test("a tutor that left is asked about at once and every few seconds, and the page ends when the platform says so", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { ask, asked } = platform(AWAY, AWAY, null, new Error("offline"), LOST);
  const ended: Recovery[] = [];
  const gone = new TutorGone({ ask, ended: (answer) => ended.push(answer) });
  gone.left();
  await flush();
  assert.equal(asked.length, 1, "asked at once");
  for (let poll = 2; poll <= 5; poll++) {
    t.mock.timers.tick(GONE_POLL_MS);
    await flush();
    assert.equal(asked.length, poll);
  }
  // Not knowing (null) and failing (offline) are not an end: only the platform's reason is.
  assert.deepEqual(ended, [LOST]);
  assert.equal(gone.away, false);
  t.mock.timers.tick(10 * GONE_POLL_MS);
  await flush();
  assert.equal(asked.length, 5, "nothing more is asked once it ended");
  assert.ok(GONE_POLL_MS <= 3000, "the page notices within a few seconds of the close");
});

test("a tutor that comes back within the grace stops the asking, and an answer on its way is not used", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending: ((reply: Recovery) => void)[] = [];
  const ended: Recovery[] = [];
  const gone = new TutorGone({ ask: () => new Promise<Recovery>((resolve) => pending.push(resolve)), ended: (a) => ended.push(a) });
  gone.left();
  gone.left();
  assert.equal(pending.length, 1, "a second departure does not ask twice");
  pending.shift()!(AWAY);
  await flush();
  t.mock.timers.tick(GONE_POLL_MS);
  assert.equal(pending.length, 1);
  // Back before the platform answers, and the platform (wrongly, late) answers ended.
  gone.back();
  pending.shift()!(LOST);
  await flush();
  t.mock.timers.tick(100 * GONE_POLL_MS);
  await flush();
  assert.deepEqual(ended, []);
  assert.equal(pending.length, 0, "nothing is asked while the tutor is there");
  // It leaves again later: the asking starts over.
  gone.left();
  assert.equal(pending.length, 1);
  pending.shift()!(LOST);
  await flush();
  assert.deepEqual(ended, [LOST]);
});

test("asked once (the engine's session is over), the page ends only if the platform says the session ended", async () => {
  const ended: Recovery[] = [];
  const open = new TutorGone({ ask: platform(OPEN).ask, ended: (a) => ended.push(a) });
  open.check();
  await flush();
  assert.equal(ended.length, 0);
  assert.equal(open.away, false, "one question does not start the asking");
  const closed = new TutorGone({ ask: platform(LOST).ask, ended: (a) => ended.push(a) });
  closed.check();
  await flush();
  assert.deepEqual(ended, [LOST]);
});

// --- The page, as app.ts wires it ------------------------------------------------------------

const app = await pageScript("app.ts");
const pieces = [
  statementSource(app, "const tutorGone ="),
  app.match(/\nconst RESTARTS = [^\n]*;/)?.[0],
  ...["tutorLeft", "tutorDeparted", "watchTutor", "leave", "tellEnded", "endedOptions", "sayGoodbye"]
    .map((name) => app.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0]),
];
for (const piece of pieces) assert.ok(piece);

/** A session page with the tutor in its room, and the platform's answers to api/session/recovery. */
function sessionPage(answers: Recovery[], classDays = false) {
  type Field = { id: string; hidden: boolean; textContent: string };
  const elements = new Map<string, Field>();
  const tutor = (identity: string): Participant => ({ kind: 4, identity, attributes: { state: "listening" } });
  const room = { remoteParticipants: new Map([["agent-1", tutor("agent-1")]]), disconnected: 0 };
  const state = {
    end: undefined as Farewell | undefined,
    farewell: { initial: farewell.initial, set: (next: Farewell) => { state.end = next; } },
    TutorGone, endedMessage, GOOD_ENDINGS, farewellLines, farewellTitle, seeYou, languageOf, Math, Date,
    // A class every day of the week: the next one is always tomorrow's.
    getAccount: () => ({ students: [{ id: "child-1", classPlan: classDays ? { days: [1, 2, 3, 4, 5, 6, 7], time: "17:00", studied: [], signedOn: null } : null }] }),
    call: async () => ({ sessions: [{ day: new Date().toISOString(), minutes: 9, kind: null, subject: null, skills: ["Sumar"], tried: 4, breaks: 0, ending: "budget_reached" }] }),
    recoveryText: (key: string, language = "es") => recoveryMessage(key, language),
    sessionRequest: () => ({ student_id: "child-1", language: "es" }), sessionLanguage: () => "es",
    $: (id: string) => {
      if (!elements.has(id)) elements.set(id, { id, hidden: false, textContent: "" });
      return elements.get(id)!;
    },
    write: (element: Field, text: string) => { element.textContent = text; },
    fetch: async () => {
      state.asked += 1;
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      return { ok: true, json: async () => answer };
    },
    asked: 0, tiles: [] as string[], screens: [] as string[],
    setTutorState: (tile: string) => state.tiles.push(tile),
    go: (screen: string) => state.screens.push(screen),
    teardown() {
      if (!state.room) return false;
      actions.tutorGone.stop();
      state.room.disconnected += 1;
      state.room = null;
      state.sessionId = null;
      return true;
    },
    ...noTeacher,
    room: room as typeof room | null, sessionId: "s1" as string | null, ended: null,
    ParticipantKind: { AGENT: 4 }, clearTimeout, tutorTimer: null, tutorIdentity: "agent-1", tutorCame: true,
    progressiveBoard: null, BOARD_RPC: "board", AGENT_STATE: "state", SHOW_WORK: "photos", HOMEWORK_ATTRIBUTE: "aule.homework", homeworkReady: false, TURNS: "turns",
    manualTurns: false, tutorReady: true, talking: false,
    usePhotos() {}, keepCard() {}, showTutorBuild() {}, showTalk() {}, showCamera() {}, syncMicrophone() {}, tutorArrived() {},
  };
  const actions: {
    tutorGone: TutorGone<Recovery>;
    tutorDeparted(active: typeof room, participant: Participant): void;
    watchTutor(participant: Participant): void;
  } = runInNewContext(`${pieces.join("\n")}\n({ tutorGone, tutorDeparted, watchTutor })`, state);
  const leaves = (identity: string) => {
    const participant = room.remoteParticipants.get(identity);
    room.remoteParticipants.delete(identity);
    assert.ok(participant);
    actions.tutorDeparted(room, participant);
  };
  const comes = (identity: string) => {
    const participant = tutor(identity);
    room.remoteParticipants.set(identity, participant);
    actions.watchTutor(participant);
  };
  return { state: Object.assign(state, actions), room, leaves, comes, el: state.$ };
}

test("the tutor killed mid-session: the page says so with «Empezar otra sesión» and leaves its room", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // LiveKit has no tutor in the room for the platform's grace, then the platform closes it.
  const page = sessionPage([AWAY, AWAY, LOST]);
  page.leaves("agent-1");
  assert.deepEqual(page.state.tiles, ["left"], "the tile says Aule left at once");
  await flush();
  t.mock.timers.tick(GONE_POLL_MS);
  await flush();
  assert.equal(page.room.disconnected, 0, "not before the platform says so");
  t.mock.timers.tick(GONE_POLL_MS);
  await flush();
  assert.equal(page.state.asked, 3);
  assert.equal(page.room.disconnected, 1, "the page's own connection is closed");
  assert.equal(page.state.room, null);
  assert.deepEqual(page.state.screens, ["session-end"]);
  assert.ok(page.state.end);
  assert.equal(page.state.end.line, "Aule se desconectó y la sesión se cortó; ya puedes empezar otra.");
  assert.equal(page.state.end.title, "La sesión terminó.");
  assert.equal(page.state.end.done, false);
  assert.equal(page.state.end.practised, "");
  assert.equal(page.state.end.action, "Empezar otra sesión");
  assert.equal(!page.state.end.onward, false);
  assert.equal(!page.state.end.onward, false);
  assert.equal(page.state.end.onward, true);
  t.mock.timers.tick(10 * GONE_POLL_MS);
  await flush();
  assert.equal(page.state.asked, 3, "nothing is asked after the end");
});

test("the tutor leaves and comes back within the grace: the session goes on and nothing more is asked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = sessionPage([AWAY]);
  page.leaves("agent-1");
  await flush();
  t.mock.timers.tick(GONE_POLL_MS);
  await flush();
  assert.equal(page.state.asked, 2);
  // A tutor in the room again, under the same identity or a new one.
  page.comes("agent-2");
  t.mock.timers.tick(100 * GONE_POLL_MS);
  await flush();
  assert.equal(page.state.asked, 2);
  assert.equal(page.room.disconnected, 0);
  assert.notEqual(page.state.room, null);
  assert.deepEqual(page.state.screens, []);
  assert.equal(page.state.tutorIdentity, "agent-2");
});

test("an old tutor's departure seen after its replacement joined does not start the asking", async () => {
  const page = sessionPage([LOST]);
  page.comes("agent-2");
  page.leaves("agent-1");
  await flush();
  assert.equal(page.state.asked, 0);
  assert.deepEqual(page.state.tiles.filter((tile) => tile === "left"), []);
  // A person leaving is not the tutor leaving.
  page.room.remoteParticipants.set("child", { kind: 0, identity: "child" });
  page.leaves("child");
  await flush();
  assert.equal(page.state.asked, 0);
});

test("a session another reason ended says goodbye with what they did and the usual «Volver»", async () => {
  const page = sessionPage([{ ...AWAY, end_reason: "budget_reached" }]);
  page.leaves("agent-1");
  await flush();
  assert.equal(page.room.disconnected, 1);
  assert.ok(page.state.end);
  assert.match(page.state.end.line ?? "", /4 ejercicios/);
  assert.equal(page.state.end.practised, "Practicamos: Sumar.");
  assert.equal(page.state.end.done, true);
  assert.equal(!page.state.end.onward, true);
  assert.equal(page.state.end.onward, false);
});

test("with class days the goodbye says when the next one is, and a class that was cut does not", async () => {
  const page = sessionPage([{ ...AWAY, end_reason: "budget_reached" }], true);
  page.leaves("agent-1");
  await flush();
  assert.equal((page.state.end?.line ?? "").replaceAll("\u00a0", " "), "Nos vemos mañana a las 5:00 p. m.");
  assert.equal(page.state.end?.practised, "Practicamos: Sumar.");
  const cut = sessionPage([LOST], true);
  cut.leaves("agent-1");
  await flush();
  assert.equal(cut.state.end?.line, "Aule se desconectó y la sesión se cortó; ya puedes empezar otra.");
});

test("an answer about another session is not this page's end", async () => {
  const page = sessionPage([{ ...LOST, session_id: "s2" }]);
  page.leaves("agent-1");
  await flush();
  assert.equal(page.room.disconnected, 0);
  assert.deepEqual(page.state.screens, []);
  assert.equal(page.state.tutorGone.away, true, "still asking about its own");
  page.state.tutorGone.stop();
});

test("«Empezar otra sesión» is in both languages", () => {
  assert.equal(recoveryMessage("restart", "es"), "Empezar otra sesión");
  assert.equal(recoveryMessage("restart", "en"), "Start another session");
});
