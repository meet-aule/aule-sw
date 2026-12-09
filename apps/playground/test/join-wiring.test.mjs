// What join() wires a session's room to: app.js's own join, run with node:vm
// against a stand-in Room that keeps the handlers it is given, so each room
// event can be sent and what it reached counted. The functions it hands
// events to have tests of their own (face, choices, engine-session,
// right-answer); this one holds that the right events reach them, and only
// from the tutor.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { functionSource, functionsSource, pageScript } from "./support/page-code.mjs";

const app = await pageScript("app.ts");
const JOIN = functionSource(app, "join");

const AGENT = 4;
const STANDARD = 0;

/** A page with join() and a stand-in for everything it calls; `calls` lists what was reached. */
function page({ apple = false, team = false, old = false } = {}) {
  const calls = [];
  const record = (name) => (...args) => {
    calls.push([name, ...args]);
  };
  const elements = new Map();
  const $ = (id) => {
    if (!elements.has(id)) {
      elements.set(id, { id, hidden: false, disabled: false, classList: { toggle() {} }, append() {} });
    }
    return elements.get(id);
  };
  const rooms = [];
  class Room {
    constructor(options) {
      this.options = options;
      this.handlers = {};
      this.streams = {};
      this.remoteParticipants = new Map();
      this.localParticipant = { identity: "student", isSpeaking: false };
      this.canPlaybackAudio = true;
      rooms.push(this);
    }
    on(event, handler) {
      this.handlers[event] = handler;
      return this;
    }
    registerTextStreamHandler(topic, handler) {
      this.streams[topic] = handler;
    }
  }
  const RoomEvent = new Proxy({}, { get: (_target, name) => String(name) });
  const sounds = { name: "the page's audio context" };
  const state = {
    // The page's state join() writes.
    tutorCame: true, tutorLate: true, tutorVoiceCame: true, reportsLeft: 0, MAX_REPORTS: 3, liveKitNotes: 0, LIVEKIT_NOTES: 3,
    firstSession: false, coaching: false, inkMode: false, engineBoard: false, progressiveBoard: null,
    room: null, sessionId: null, recoverable: { session_id: "earlier" }, tutorTimer: null, tutorIdentity: null,
    talking: false, manualTurns: false, connectionLost: false, wanted: { mic: true },
    // The page's pieces, as stand-ins.
    $, Room, RoomEvent, sounds, CAMERA: {}, LOST: new Set(), NO_VOICE_MS: 20_000, TUTOR_WAIT_MS: 15_000,
    ParticipantKind: { AGENT, STANDARD },
    Track: { Kind: { Audio: "audio", Video: "video" } },
    TRANSCRIPTION_TOPIC: "lk.transcription", VISUAL_TOPIC: "aule.visual", CHOICES_TOPIC: "aule.choices",
    document: { hidden: false },
    appleTouch: () => apple,
    firstRun: () => false,
    getAccount: () => ({ team }),
    current: () => "session",
    boardHistory: { selected: null, live: null, timer: null, toggle() {} },
    Board: class { ask() {} },
    connectFromLobby: async () => undefined,
    setTimeout: () => 0,
    recoveryText: (key) => key,
    soundRight: record("soundRight"),
    hearRightAnswers: (...args) => calls.push(["hearRightAnswers", ...args]),
    syncMicrophone: async () => undefined,
    attachVoice: (voice) => voice.attach(),
    beforeIOS16: () => old,
  };
  for (const name of [
    "sessionWords", "setToggle", "paintBoard", "sessionLanguage", "displayVisual", "rememberBoard", "registerBoard",
    "heardTutor", "watchTutor", "showTutorBuild", "shortCommit", "tutorDeparted", "report", "followVoice", "reportVoice", "forgetVoice", "showCamera",
    "showConnection", "leave", "explainClose", "onTranscription", "onVisual", "onChoices", "setTutorState", "tutorMissing",
    "showIntro", "startClock", "followSteps", "go", "showFromTheTop", "showInk", "play", "hello", "nameRound", "setRound",
    "showTalk", "followSessionLink",
  ]) {
    state[name] = record(name);
  }
  state.onTranscription = (...args) => {
    calls.push(["onTranscription", ...args]);
    return Promise.resolve();
  };
  const join = runInNewContext(`${JOIN}\n${functionSource(app, "roomConnection")}\njoin`, state);
  const named = (name) => calls.filter(([found]) => found === name).map(([, ...args]) => args);
  return { state, rooms, calls, named, join, sounds };
}

/** A track as livekit-client hands it: attach() gives an element, detach() the ones it gave. */
const track = (kind) => ({ kind, attach: () => ({ kind }), detach: () => [{ remove() {} }] });

test("the tutor's voice is followed by the face, and forgotten when it goes; nobody else's is", async () => {
  const { rooms, named, join } = page();
  await join({ session_id: "s1" }, new AbortController().signal);
  const [room] = rooms;
  const voice = track("audio");
  room.handlers.TrackSubscribed(voice, {}, { kind: AGENT });
  room.handlers.TrackSubscribed(track("audio"), {}, { kind: STANDARD });
  room.handlers.TrackSubscribed(track("video"), {}, { kind: AGENT });
  assert.deepEqual(named("followVoice"), [[voice]]);
  room.handlers.TrackUnsubscribed(track("audio"), {}, { kind: STANDARD });
  room.handlers.TrackUnsubscribed(track("video"), {}, { kind: AGENT });
  assert.equal(named("forgetVoice").length, 0);
  room.handlers.TrackUnsubscribed(voice, {}, { kind: AGENT });
  assert.equal(named("forgetVoice").length, 1);
});

test("a room the page has left reaches nothing", async () => {
  const { state, rooms, named, join } = page();
  await join({ session_id: "s1" }, new AbortController().signal);
  const [room] = rooms;
  state.room = null;
  room.handlers.TrackSubscribed(track("audio"), {}, { kind: AGENT });
  room.handlers.TrackUnsubscribed(track("audio"), {}, { kind: AGENT });
  assert.equal(named("followVoice").length + named("forgetVoice").length, 0);
});

test("on an iPhone or an iPad the voice plays in the page's own audio, and the room's active speakers say when the tutor talks", async () => {
  for (const apple of [false, true]) {
    const { rooms, named, join, sounds } = page({ apple });
    await join({ session_id: "s1" }, new AbortController().signal);
    const [room] = rooms;
    // Compared by its one field: the options object is made in the script's own realm.
    if (apple) assert.equal(room.options.webAudioMix.audioContext, sounds);
    else assert.equal(room.options.webAudioMix, false);
    room.handlers.ActiveSpeakersChanged([{ identity: "agent-1", kind: AGENT }]);
    room.handlers.ActiveSpeakersChanged([]);
    assert.deepEqual(named("heardTutor"), apple ? [[true], [false]] : [], String(apple));
  }
});

test("an engine's session follows its steps, trusting the card only when it was carried on", async () => {
  for (const [session, resumed, expected] of [
    [{ session_id: "s1", engine: true }, false, [["s1", false]]],
    [{ session_id: "s1", engine: true }, true, [["s1", true]]],
    [{ session_id: "s1" }, true, []],
  ]) {
    const { named, join } = page();
    await join(session, new AbortController().signal, { resumed });
    assert.deepEqual(named("followSteps"), expected);
  }
});

test("answers to tap and a right answer are heard in this room, with the tutor as the only one who may send them", async () => {
  const { rooms, named, join, state } = page();
  await join({ session_id: "s1" }, new AbortController().signal);
  const [room] = rooms;
  const reader = { name: "reader" };
  room.streams["aule.choices"](reader);
  assert.deepEqual(named("onChoices"), [[reader, room]]);
  const [[heardIn, isTutor, sound]] = named("hearRightAnswers");
  assert.equal(heardIn, room);
  assert.equal(sound, state.soundRight);
  room.remoteParticipants.set("agent-1", { kind: AGENT });
  room.remoteParticipants.set("someone", { kind: STANDARD });
  assert.equal(isTutor("agent-1"), true);
  assert.equal(isTutor("someone"), false);
  assert.equal(isTutor("nobody"), false);
});

test("«Modo tinta» is offered to Aule's team only, and every session starts with it off", async () => {
  for (const team of [false, true]) {
    const { state, named, join } = page({ team });
    state.inkMode = true;
    await join({ session_id: "s1" }, new AbortController().signal);
    assert.equal(state.$("device").hidden, !team, String(team));
    assert.equal(state.inkMode, false);
    assert.equal(named("showInk").length, 0);
  }
});

// Regression: 2026-12-02, an iPad on iOS 15.8 joined, its tutor spoke, and the page neither sounded nor reported the voice.
test("the tutor's voice is reported before it is attached, and one LiveKit cannot attach still plays, with why", async () => {
  const { state, rooms, join } = page();
  await join({ session_id: "s1" }, new AbortController().signal);
  const [room] = rooms;
  const order = [];
  state.report = (note) => order.push(`report ${note}`);
  state.attachVoice = (voice) => {
    order.push("attach");
    return voice.attach();
  };
  room.handlers.TrackSubscribed(track("audio"), {}, { kind: AGENT });
  assert.deepEqual(order, ["report tutor voice received", "attach"]);

  const sent = [];
  const played = [];
  const element = { play: async () => played.push(true) };
  const attachVoice = runInNewContext(`${functionsSource(app, ["errorText", "attachVoice"])}\nattachVoice`, {
    report: (note) => sent.push(note),
    document: { createElement: (name) => (assert.equal(name, "audio"), element) },
    MediaStream: class { constructor(tracks) { this.tracks = tracks; } },
  });
  const refused = { mediaStreamTrack: "the voice", attach: () => { throw new TypeError("no"); } };
  assert.equal(attachVoice(refused), element);
  // Compared by its one item: the array is made in the script's own realm.
  assert.deepEqual([...element.srcObject.tracks], ["the voice"]);
  assert.equal(element.autoplay, true);
  assert.deepEqual(played, [true]);
  assert.deepEqual(sent, ["voice attach failed TypeError"]);
});

// Regression: 2026-12-02, Safari 15 on an iPad never received the tutor's voice over LiveKit's single peer connection.
test("a browser too old for toSorted joins with two peer connections and says so; a newer one keeps LiveKit's default", async () => {
  for (const old of [false, true]) {
    const sent = [];
    const { state, rooms, join } = page({ old });
    state.report = (note) => sent.push(note);
    await join({ session_id: "s1" }, new AbortController().signal);
    const [room] = rooms;
    assert.equal(room.options.singlePeerConnection, old ? false : undefined, String(old));
    assert.equal(room.options.adaptiveStream, true, "the rest of the options stay");
    assert.match(sent.find((note) => note.startsWith("joined")), old ? /; two connections$/ : /; one connection$/);
  }
});
