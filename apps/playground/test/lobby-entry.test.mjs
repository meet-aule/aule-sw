import assert from "node:assert/strict";
import { pageScript } from "./support/page-code.mjs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { LobbyEntry, connectFromLobby } from "../web/src/lobby-entry.ts";
import { words, micProblem } from "../web/src/first-steps.ts";
import { recoveryMessage } from "../web/src/session-messages.ts";

const app = await pageScript("app.ts");
const handlers = ["errorText", "askMicrophone", "showLobbyActions", "runLobbyAction", "watchTutor", "startSession", "resumeSession", "offerRecovery"].map(name => {
  const source = app.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\n\\}`));
  assert.ok(source, name);
  return source[0];
}).join("\n");

function lobby() {
  const permission = Promise.withResolvers();
  const elements = new Map();
  const state = {
    $: id => {
      if (!elements.has(id)) elements.set(id, id === "level" ? { querySelector: () => null } : {});
      return elements.get(id);
    },
    lobbyEntry: new LobbyEntry(), readySounds() {}, showMessage() {}, current: () => "a05", lobbyShown: 1, lobbyAsked: 0, joiningLobby: false,
    wanted: { mic: true }, mediaReady: false, micTrouble: null, preview: null,
    checkLine: null, check: null, meter: null, micProblem,
    navigator: { mediaDevices: { getUserMedia: () => permission.promise } },
    write: (element, text) => { element.textContent = text; },
    writeWords: (element, key) => { element.textContent = words(key, "es"); },
    recoveryText: key => recoveryMessage(key, "es"),
    stopLobbyMicrophone() {}, showCheck() {}, startCheck() {}, startMeter: () => null, onLobbyLevel() {}, browserNote: () => "test",
    ParticipantKind: { AGENT: 4 }, tutorTimer: null, tutorCame: true,
    clearTimeout, tutorIdentity: null, BOARD_RPC: "board", progressiveBoard: null, AGENT_STATE: "state", SHOW_WORK: "photos", TURNS: "turns",
    manualTurns: false, tutorReady: false, talking: false, room: null,
    setTutorState() {}, usePhotos() {}, showTutorBuild() {}, showTalk() {}, syncMicrophone() {}, tutorGone: { back() {} },
  };
  const actions = runInNewContext(
    handlers + "\nfunction showPreview() { showLobbyActions(); }\n({ askMicrophone, runLobbyAction, watchTutor, startSession, resumeSession, offerRecovery })", state,
  );
  return { state, permission, ...actions };
}

function readyTutor(watchTutor) {
  watchTutor({ kind: 4, identity: "synthetic-tutor", attributes: { state: "listening", turns: "manual" } });
}

test("starting by typing claims the action once and releases a late microphone grant", async () => {
  const { state, permission, askMicrophone, runLobbyAction, watchTutor } = lobby();
  const checked = askMicrophone();
  for (const [id, name] of [["join", "Empezar escribiendo"], ["resume", "Seguir escribiendo"], ["restart", "Empezar otra sesión escribiendo"]]) {
    assert.equal(state.$(id).textContent, name);
    assert.equal(state.$(id).disabled, false);
  }
  const connection = Promise.withResolvers();
  const opening = runLobbyAction(() => connection.promise);
  assert.equal(state.$("join-status").textContent, "Abriendo la sesión…");
  assert.equal(state.$("resume").disabled, true);
  await runLobbyAction(() => assert.fail("two start requests"));
  let stopped = false;
  permission.resolve({ getTracks: () => [{ stop() { stopped = true; } }] });
  await checked;
  assert.equal(stopped, true);
  assert.equal(state.preview, null);
  assert.equal(state.$("join").disabled, true, "a stale grant cannot enable a second request");
  readyTutor(watchTutor);
  assert.equal(state.wanted.mic, false);
  connection.resolve();
  await opening;
  assert.equal(state.$("join").disabled, false, "an attempt that stays in the lobby can be retried");
});

test("denying capture allows typing and granting permission keeps the voice path", async () => {
  for (const granted of [false, true]) {
    const { state, permission, askMicrophone, runLobbyAction, watchTutor } = lobby();
    const checked = askMicrophone();
    if (granted) permission.resolve({});
    else permission.reject(new DOMException("Permission denied", "NotAllowedError"));
    await checked;
    assert.equal(state.$("join").disabled, false);
    assert.equal(state.$("join").textContent, granted ? "Empezar la sesión" : "Empezar escribiendo");
    let entered = false;
    await runLobbyAction(() => { entered = true; });
    readyTutor(watchTutor);
    assert.equal(entered, true);
    assert.equal(state.wanted.mic, granted);
  }
});

test("Back drains the abandoned request before a second visit can enter", async () => {
  for (const resumed of [false, true]) {
    const { state, runLobbyAction, startSession, resumeSession } = lobby();
    const posted = Promise.withResolvers();
    const reply = Promise.withResolvers();
    const events = [];
    const session = { session_id: "first", token: "fixture" };
    Object.assign(state, {
      following: false, lines: new Set(), purposeAsked: () => true,
      recoverable: resumed ? session : null, sessionRequest: () => ({ student_id: "fixture" }),
      closing: async () => {}, setTimeout, CLOSING_NOTE_MS: 300, stopPreview() {},
      fetch: async () => {
        posted.resolve();
        return { ok: true, json: () => reply.promise };
      },
      sessionAction: async (action, { session_id }) => {
        if (action === "end") return events.push("ended " + session_id);
        assert.equal(action, "resume");
        posted.resolve();
        return reply.promise;
      },
      join: async () => assert.fail("the abandoned room opened"),
    });
    state.$("transcript").replaceChildren = () => {};
    const first = runLobbyAction(resumed ? resumeSession : startSession);
    await posted.promise;
    state.lobbyShown += 1;
    state.lobbyEntry.cancel();
    state.joiningLobby = false;
    const next = runLobbyAction(() => events.push("next"));
    assert.deepEqual(events, []);
    reply.resolve(session);
    await Promise.all([first, next]);
    assert.deepEqual(events, resumed ? ["next"] : ["ended first", "next"]);
  }
});

test("Back while connecting or unlocking audio releases the next entry even if the SDK is slow", async () => {
  for (const stage of ["connect", "audio"]) {
    const gate = Promise.withResolvers();
    const waiting = Promise.withResolvers();
    const controller = new AbortController();
    let audioCalls = 0;
    const room = {
      async connect() {
        if (stage === "connect") { waiting.resolve(); await gate.promise; }
      },
      async startAudio() {
        audioCalls++;
        if (stage === "audio") { waiting.resolve(); await gate.promise; }
      },
    };
    const result = connectFromLobby(room, {}, controller.signal);
    await waiting.promise;
    controller.abort();
    assert.equal(await result, "cancelled");
    gate.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(audioCalls, stage === "connect" ? 0 : 1);
  }
});

test("a second visit keeps Resume for the same student while checking recovery", async () => {
  for (const student of ["first", "another"]) {
    const { state, offerRecovery } = lobby();
    const pending = Promise.withResolvers();
    const previous = { student_id: "first", session_id: "session" };
    Object.assign(state, {
      recoverable: previous, closing: async () => {},
      sessionRequest: () => ({ student_id: student }),
      showRecoverable(answer) { state.recoverable = answer; },
      fetch: async () => ({ ok: true, json: () => pending.promise }),
    });
    const check = offerRecovery();
    assert.equal(state.recoverable, student === "first" ? previous : undefined);
    pending.resolve({ available: false });
    await check;
    assert.equal(state.recoverable, null);
  }
});
