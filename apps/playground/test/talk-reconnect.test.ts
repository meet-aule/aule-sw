import assert from "node:assert/strict";
import { functionsSource, pageScript } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const app = await pageScript("app.ts");
// Run the actual page handlers with controllable microphone/RPC promises. This
// exercises races without a browser, a real microphone or an outside service.
const handlers = functionsSource(app, ["turn", "startTalking", "stopTalking", "showConnection", "syncMicrophone", "showTalk"]);
const deferred = () => Promise.withResolvers<void>();
const tick = () => new Promise(resolve => setImmediate(resolve));

function page() {
  const mic: boolean[] = [], rpc: string[] = [], messages: string[] = [], reports: string[] = [];
  const button = { disabled: false, setAttribute() {} };
  const state = {
    progressiveBoard: null, sounds: null,
    manualTurns: true, talking: false, tutorReady: true, tutorIdentity: "synthetic-tutor",
    wanted: { mic: true }, connectionLost: false, turnGeneration: 0,
    talkStarted: Promise.resolve(false), closingTurn: false,
    heldAt: 0, talkVoice: null, heldLines: [], touchOnly: true,
    performance, setTimeout: setTimeout as (done: () => void, ms: number) => unknown, TALK_TAIL_MS: 5, ParticipantKind: { AGENT: 4 },
    room: {
      remoteParticipants: new Map([["tutor", { kind: 4 }]]),
      localParticipant: {
        async setMicrophoneEnabled(on: boolean) { mic.push(on); },
        async performRpc({ method }: { method: string }) { rpc.push(method); },
      },
    },
    $: () => button, document: { querySelector: () => ({ classList: { toggle() {} } }) },
    writeWords() {}, showCoach() {}, coachAfter() {}, startTalkMeter() {}, stopTalkMeter() {},
    watchTutor() {}, setTutorState() {}, showMessage: (message: string) => messages.push(message),
    // A failed press says so in a line that passes (showPassingMessage), over the board.
    showPassingMessage: (message: string) => messages.push(message),
    // The session's microphone is in the room, closed, before any press (ensureMicrophone).
    microphoneOpening: null as Promise<void> | null, ensureMicrophone: async () => {},
    report: (note: string) => { reports.push(note); }, errorText: (error: { name?: string }) => error?.name,
    micProblem: (name?: string) => (name === "NotAllowedError" ? "mic_blocked" : "mic_unavailable"),
    // What went wrong with a turn is said in the student's language (first-steps.js).
    sessionLanguage: () => "es", words: (key: string) => key,
  };
  const actions: {
    startTalking(): Promise<void>;
    stopTalking(): Promise<void>;
    showConnection(lost: boolean): Promise<void>;
  } = runInNewContext(`${handlers}\n({ startTalking, stopTalking, showConnection })`, state);
  return { state: Object.assign(state, actions), mic, rpc, messages, reports, button };
}

test("a signalling cut mutes immediately, cancels the held turn and needs a fresh press", async () => {
  const { state, mic, rpc, button } = page();
  await state.startTalking();
  assert.deepEqual(rpc, ["start_turn"]);
  await state.showConnection(true);
  assert.equal(mic.at(-1), false);
  assert.equal(state.talking, false);
  assert.equal(button.disabled, true);
  await state.startTalking();
  await tick();
  assert.deepEqual(rpc, ["start_turn"], "no RPC can commit partial speech while offline");
  await state.showConnection(false);
  assert.deepEqual(rpc, ["start_turn", "cancel_turn"]);
  assert.equal(button.disabled, false);
  assert.equal(mic.at(-1), false, "reconnect must not reopen a held microphone");
  await state.startTalking();
  await state.stopTalking();
  assert.deepEqual(rpc, ["start_turn", "cancel_turn", "start_turn", "end_turn"]);
  assert.equal(mic.at(-1), false);
});

test("a microphone opening after the cut is muted without starting or ending a turn", async () => {
  const { state, mic, rpc } = page();
  const opening = deferred();
  state.room.localParticipant.setMicrophoneEnabled = async on => {
    mic.push(on);
    if (on) await opening.promise;
  };
  const pressed = state.startTalking();
  await state.showConnection(true);
  opening.resolve();
  await pressed;
  await tick();
  assert.equal(mic.at(-1), false);
  assert.deepEqual(rpc, []);
  await state.showConnection(false);
  assert.deepEqual(rpc, ["cancel_turn"]);
});

test("a delayed start RPC cannot send an end turn after the network is lost", async () => {
  const { state, rpc, mic } = page();
  const starting = deferred();
  state.room.localParticipant.performRpc = async ({ method }) => {
    rpc.push(method);
    if (method === "start_turn") await starting.promise;
  };
  const pressed = state.startTalking();
  await tick();
  const released = state.stopTalking();
  await state.showConnection(true);
  starting.resolve();
  await Promise.all([pressed, released]);
  await state.showConnection(false);
  assert.deepEqual(rpc, ["start_turn", "cancel_turn"]);
  assert.equal(mic.at(-1), false);
});

test("a cut during the final audio tail cancels the queued end", async () => {
  const { state, rpc } = page();
  const tail = deferred();
  state.setTimeout = done => tail.promise.then(done);
  await state.startTalking();
  const released = state.stopTalking();
  await tick();
  await state.showConnection(true);
  tail.resolve();
  await released;
  await state.showConnection(false);
  assert.deepEqual(rpc, ["start_turn", "cancel_turn"]);
});

test("release closes the microphone before waiting for a slow start acknowledgement", async () => {
  const { state, mic, rpc } = page();
  const starting = deferred();
  const tail = deferred();
  state.setTimeout = done => tail.promise.then(done);
  state.room.localParticipant.performRpc = async ({ method }) => {
    rpc.push(method);
    if (method === "start_turn") await starting.promise;
  };
  const pressed = state.startTalking();
  await tick();
  const released = state.stopTalking();
  tail.resolve();
  await tick();
  assert.equal(mic.at(-1), false, "capture closes independently of the RPC response");
  assert.deepEqual(rpc, ["start_turn"]);
  starting.resolve();
  await Promise.all([pressed, released]);
  assert.deepEqual(rpc, ["start_turn", "end_turn"]);
});

test("another cut while clearing the old turn keeps controls disabled", async () => {
  const { state, button } = page();
  await state.showConnection(true);
  const cancel = deferred();
  state.room.localParticipant.performRpc = () => cancel.promise;
  const reconnect = state.showConnection(false);
  await tick();
  await state.showConnection(true);
  cancel.resolve();
  await reconnect;
  assert.equal(state.connectionLost, true);
  assert.equal(button.disabled, true);
});

// Regression: a press whose microphone the browser refused said «No pudimos avisarle a Aule»,
// the tutor's line, and nothing reached the log (2026-12-13, Safari on a Mac).
test("a press without a microphone says the microphone's own problem, tells the log which half failed, and sends the tutor nothing", async () => {
  const { state, rpc, mic, messages, reports } = page();
  state.ensureMicrophone = async () => { throw Object.assign(new Error("synthetic refusal"), { name: "NotAllowedError" }); };
  await state.startTalking();
  assert.deepEqual(rpc, [], "no turn starts without a microphone");
  assert.deepEqual(messages, ["mic_blocked"]);
  assert.match(reports[0], /^talk not started: microphone NotAllowedError/);
  assert.equal(state.talking, false);
  assert.equal(mic.at(-1), false);
  // The next press asks again, and with a microphone it starts.
  state.ensureMicrophone = async () => {};
  await state.startTalking();
  assert.deepEqual(rpc, ["start_turn"]);
});

test("a failed start cannot commit an end, and the child can try a fresh press", async () => {
  const { state, rpc, mic, messages } = page();
  state.room.localParticipant.performRpc = async ({ method }) => {
    rpc.push(method);
    if (method === "start_turn") throw new Error("synthetic failure");
  };
  const pressed = state.startTalking();
  await tick();
  await state.stopTalking();
  await pressed;
  assert.deepEqual(rpc, ["start_turn"]);
  assert.equal(mic.at(-1), false);
  assert.deepEqual(messages, ["talk_not_started"]);
  assert.equal(state.talking, false);
  assert.equal(state.closingTurn, false);
});

test("automatic turns respect the microphone switch when reconnecting", async () => {
  const { state, mic, rpc } = page();
  state.manualTurns = false;
  state.wanted.mic = false;
  await state.showConnection(true);
  await state.showConnection(false);
  assert.equal(mic.at(-1), false);
  assert.deepEqual(rpc, []);
  state.wanted.mic = true;
  await state.showConnection(true);
  assert.equal(mic.at(-1), false);
  await state.showConnection(false);
  assert.equal(mic.at(-1), true);
});
