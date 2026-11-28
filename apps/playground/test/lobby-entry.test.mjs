import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { words, micProblem } from "../public/first-steps.js";
import { recoveryMessage } from "../public/session-messages.js";

const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const handlers = ["askMicrophone", "showLobbyActions", "runLobbyAction", "watchTutor"].map(name => {
  const source = app.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\n\\}`));
  assert.ok(source, name);
  return source[0];
}).join("\n");

function lobby() {
  const permission = Promise.withResolvers();
  const elements = new Map();
  const state = {
    $: id => {
      if (!elements.has(id)) elements.set(id, {});
      return elements.get(id);
    },
    showMessage() {}, current: () => "a05", lobbyShown: 1, lobbyAsked: 0, joiningLobby: false,
    wanted: { mic: true }, mediaReady: false, micTrouble: null, preview: null,
    checkLine: null, check: null, meter: null, micProblem,
    navigator: { mediaDevices: { getUserMedia: () => permission.promise } },
    write: (element, text) => { element.textContent = text; },
    writeWords: (element, key) => { element.textContent = words(key, "es"); },
    recoveryText: key => recoveryMessage(key, "es"),
    stopLobbyMicrophone() {}, showCheck() {}, startCheck() {}, startMeter: () => null, onLobbyLevel() {},
    ParticipantKind: { AGENT: 4 }, tutorTimer: null, tutorCame: true,
    clearTimeout, tutorIdentity: null, BOARD_RPC: "board", progressiveBoard: null, AGENT_STATE: "state", SHOW_WORK: "photos", TURNS: "turns",
    manualTurns: false, tutorReady: false, talking: false, room: null,
    setTutorState() {}, usePhotos() {}, showTalk() {}, syncMicrophone() {},
  };
  const actions = runInNewContext(
    handlers + "\nfunction showPreview() { showLobbyActions(); }\n({ askMicrophone, runLobbyAction, watchTutor })", state,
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
