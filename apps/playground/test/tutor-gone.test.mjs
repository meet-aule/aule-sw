// The tutor's agent leaves the room while the session shows (it crashed, or
// its worker restarted). The page asks the platform until the tutor comes
// back or the platform closes the session (`agent_lost`), and only then ends:
// a tutor that drops and comes back within the platform's grace never ends it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { GONE_POLL_MS, TutorGone } from "../web/src/tutor-gone.js";
import { endedMessage, recoveryMessage } from "../web/src/session-messages.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** The platform's answers, one per question, and how many were asked. */
function platform(...answers) {
  const asked = [];
  return {
    asked,
    ask: async () => {
      asked.push(Date.now());
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer instanceof Error) throw answer;
      return answer;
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
  const ended = [];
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
  const pending = [];
  const ended = [];
  const gone = new TutorGone({ ask: () => new Promise((resolve) => pending.push(resolve)), ended: (a) => ended.push(a) });
  gone.left();
  gone.left();
  assert.equal(pending.length, 1, "a second departure does not ask twice");
  pending.shift()(AWAY);
  await flush();
  t.mock.timers.tick(GONE_POLL_MS);
  assert.equal(pending.length, 1);
  // Back before the platform answers, and the platform (wrongly, late) answers ended.
  gone.back();
  pending.shift()(LOST);
  await flush();
  t.mock.timers.tick(100 * GONE_POLL_MS);
  await flush();
  assert.deepEqual(ended, []);
  assert.equal(pending.length, 0, "nothing is asked while the tutor is there");
  // It leaves again later: the asking starts over.
  gone.left();
  assert.equal(pending.length, 1);
  pending.shift()(LOST);
  await flush();
  assert.deepEqual(ended, [LOST]);
});

test("asked once (the engine's session is over), the page ends only if the platform says the session ended", async () => {
  const ended = [];
  const open = new TutorGone({ ask: platform(OPEN).ask, ended: (a) => ended.push(a) });
  open.check();
  await flush();
  assert.deepEqual(ended, []);
  assert.equal(open.away, false, "one question does not start the asking");
  const closed = new TutorGone({ ask: platform(LOST).ask, ended: (a) => ended.push(a) });
  closed.check();
  await flush();
  assert.deepEqual(ended, [LOST]);
});

// --- The page, as app.js wires it ------------------------------------------------------------

const app = await readFile(new URL("../web/src/app.js", import.meta.url), "utf8");
const pieces = [
  app.match(/\nconst tutorGone = new TutorGone\(\{[^]*?\n\}\);/)?.[0],
  app.match(/\nconst RESTARTS = [^\n]*;/)?.[0],
  ...["tutorLeft", "tutorDeparted", "watchTutor", "leave", "tellEnded", "endedOptions"]
    .map((name) => app.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0]),
];
for (const piece of pieces) assert.ok(piece);

/** A session page with the tutor in its room, and the platform's answers to api/session/recovery. */
function sessionPage(answers) {
  const elements = new Map();
  const tutor = (identity) => ({ kind: 4, identity, attributes: { state: "listening" } });
  const room = { remoteParticipants: new Map([["agent-1", tutor("agent-1")]]), disconnected: 0 };
  const state = {
    TutorGone, endedMessage,
    recoveryText: (key, language = "es") => recoveryMessage(key, language),
    sessionRequest: () => ({ language: "es" }), sessionLanguage: () => "es",
    $: (id) => {
      if (!elements.has(id)) elements.set(id, { id, hidden: false, textContent: "" });
      return elements.get(id);
    },
    write: (element, text) => { element.textContent = text; },
    fetch: async () => {
      state.asked += 1;
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      return { ok: true, json: async () => answer };
    },
    asked: 0, tiles: [], screens: [],
    setTutorState: (tile) => state.tiles.push(tile),
    go: (screen) => state.screens.push(screen),
    teardown() {
      if (!state.room) return false;
      state.tutorGone.stop();
      state.room.disconnected += 1;
      state.room = null;
      state.sessionId = null;
      return true;
    },
    room, sessionId: "s1", ended: null,
    ParticipantKind: { AGENT: 4 }, clearTimeout, tutorTimer: null, tutorIdentity: "agent-1", tutorCame: true,
    progressiveBoard: null, BOARD_RPC: "board", AGENT_STATE: "state", SHOW_WORK: "photos", TURNS: "turns",
    manualTurns: false, tutorReady: true, talking: false,
    usePhotos() {}, showTutorBuild() {}, showTalk() {}, showCamera() {}, syncMicrophone() {}, tutorArrived() {},
  };
  runInNewContext(`${pieces.join("\n")}\nthis.tutorGone = tutorGone;`, state);
  const leaves = (identity) => {
    const participant = room.remoteParticipants.get(identity);
    room.remoteParticipants.delete(identity);
    state.tutorDeparted(room, participant);
  };
  const comes = (identity) => {
    room.remoteParticipants.set(identity, tutor(identity));
    state.watchTutor(room.remoteParticipants.get(identity));
  };
  return { state, room, leaves, comes, el: (id) => state.$(id) };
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
  assert.equal(page.el("ended-text").textContent, "Aule se desconectó y la sesión se cortó; ya puedes empezar otra.");
  assert.equal(page.el("ended-title").textContent, "La sesión terminó.");
  assert.equal(page.el("ended-resume").textContent, "Empezar otra sesión");
  assert.equal(page.el("ended-resume").hidden, false);
  assert.equal(page.el("ended-back").hidden, false);
  assert.equal(page.el("ended-home").hidden, true);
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

test("a session another reason ended is said with its own words and the usual «Volver»", async () => {
  const page = sessionPage([{ ...AWAY, end_reason: "budget_reached" }]);
  page.leaves("agent-1");
  await flush();
  assert.equal(page.room.disconnected, 1);
  assert.equal(page.el("ended-text").textContent, endedMessage("budget_reached", "es"));
  assert.equal(page.el("ended-resume").hidden, true);
  assert.equal(page.el("ended-home").hidden, false);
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
