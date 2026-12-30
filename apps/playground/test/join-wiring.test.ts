// What join() wires a session's room to: app.js's own join, run with node:vm
// against a stand-in Room that keeps the handlers it is given, so each room
// event can be sent and what it reached counted. The functions it hands
// events to have tests of their own (face, choices, engine-session,
// right-answer); this one holds that the right events reach them, and only
// from the tutor.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { functionSource, functionsSource, pageScript } from "./support/page-code.ts";
import { cardNotices } from "../web/src/notices.ts";

const app = await pageScript("app.ts");
const JOIN = functionSource(app, "join");

const AGENT = 4;
const STANDARD = 0;

/** A page with join() and a stand-in for everything it calls; `calls` lists what was reached. */
function page({ apple = false, old = false } = {}) {
  type Handler = (...args: unknown[]) => void;
  const calls: [string, ...unknown[]][] = [];
  const earlier = cardNotices();
  earlier.told("Synthetic notice of an earlier session.");
  const record = (name: string): Handler => (...args) => {
    calls.push([name, ...args]);
  };
  type Control = { id: string; hidden: boolean; disabled: boolean; append(): void };
  const elements = new Map<string, Control>();
  const $ = (id: string) => {
    if (!elements.has(id)) {
      elements.set(id, { id, hidden: false, disabled: false, append() {} });
    }
    return elements.get(id)!;
  };
  const rooms: Room[] = [];
  type RoomOptions = { singlePeerConnection?: boolean; adaptiveStream: boolean; webAudioMix: false | { audioContext: object } };
  class Room {
    readonly handlers: Record<string, Handler> = {};
    readonly streams: Record<string, Handler> = {};
    readonly remoteParticipants = new Map<string, { kind: number }>();
    readonly localParticipant = { identity: "student", isSpeaking: false };
    readonly options: RoomOptions;
    canPlaybackAudio = true;
    constructor(options: RoomOptions) {
      this.options = options;
      rooms.push(this);
    }
    on(event: string, handler: Handler) {
      this.handlers[event] = handler;
      return this;
    }
    registerTextStreamHandler(topic: string, handler: Handler) {
      this.streams[topic] = handler;
    }
  }
  const RoomEvent = new Proxy({}, { get: (_target, name) => String(name) });
  const sounds = { name: "the page's audio context" };
  const state = {
    // The page's state join() writes.
    tutorCame: true, tutorLate: true, tutorVoiceCame: true, reportsLeft: 0, MAX_REPORTS: 3, liveKitNotes: 0, LIVEKIT_NOTES: 3,
    firstSession: false, coaching: false, engineBoard: false, progressiveBoard: null,
    room: null as Room | null, sessionId: null as string | null, recoverable: { session_id: "earlier" }, tutorTimer: null, tutorIdentity: null,
    talking: false, manualTurns: false, connectionLost: false, wanted: { mic: true },
    // The page's pieces, as stand-ins.
    $, Room, RoomEvent, sounds, CAMERA: {}, LOST: new Set(), NO_VOICE_MS: 20_000, TUTOR_WAIT_MS: 15_000,
    ParticipantKind: { AGENT, STANDARD },
    Track: { Kind: { Audio: "audio", Video: "video" } },
    TRANSCRIPTION_TOPIC: "lk.transcription", VISUAL_TOPIC: "aule.visual", CHOICES_TOPIC: "aule.choices",
    document: { hidden: false },
    appleTouch: () => apple,
    firstRun: () => false,
    current: () => "session",
    boardHistory: { selected: null, live: null, timer: null, toggle() {} },
    Board: class { ask() {} },
    connectFromLobby: async () => undefined,
    setTimeout: () => 0,
    recoveryText: (key: string) => key,
    soundRight: record("soundRight"),
    hearRightAnswers: record("hearRightAnswers"),
    soundNotYet: record("soundNotYet"),
    hearNotYet: record("hearNotYet"),
    // The standing notices behind the (i) of a session's card (notices.ts): one of an earlier session, which join forgets.
    hearNotices: record("hearNotices"), notices: earlier,
    // A session's run of right answers, and whether it is a first meeting, which join starts again.
    answerStreak: 4, firstMeeting: true,
    report: (note: string) => calls.push(["report", note]),
    onTranscription: async (...args: unknown[]) => { calls.push(["onTranscription", ...args]); },
    syncMicrophone: async () => undefined,
    // A photo of the homework (homework-photo.ts): its topic, and the controller join() connects.
    HOMEWORK_TOPIC: "aule.homework", HOMEWORK_RPC: "homework", streamPhoto: async () => "photo",
    sessionTools: { close() {} },
    homework: { connect() {}, told() {}, covering: () => false },
    // The session's microphone goes in closed as it joins (ensureMicrophone), with A05's constraints.
    MICROPHONE: {}, ensureMicrophone: async () => undefined, errorText: () => undefined,
    attachVoice: (voice: ReturnType<typeof track>) => voice.attach(),
    beforeIOS16: () => old,
  };
  const handlers: Record<string, Handler> = {};
  for (const name of [
    "sessionWords", "paintBoard", "sessionLanguage", "displayVisual", "rememberBoard", "registerBoard", "loadMaps",
    "heardTutor", "watchTutor", "showTutorBuild", "shortCommit", "tutorDeparted", "followVoice", "reportVoice", "forgetVoice", "showCamera",
    "showConnection", "leave", "explainClose", "onVisual", "onChoices", "setTutorState", "tutorMissing",
    "showIntro", "startClock", "followSteps", "go", "showFromTheTop", "play", "hello", "nameRound", "setRound",
    "showTalk", "followSessionLink",
  ]) {
    handlers[name] = record(name);
  }
  Object.assign(state, handlers);
  const join: (session: { session_id: string; engine?: boolean }, signal: AbortSignal, options?: { resumed: boolean }) => Promise<void> = runInNewContext(`${JOIN}\n${functionSource(app, "roomConnection")}\njoin`, state);
  const named = (name: string) => calls.filter(([found]) => found === name).map(([, ...args]) => args);
  return { state, rooms, calls, named, join, sounds };
}

/** A track as livekit-client hands it: attach() gives an element, detach() the ones it gave. */
const track = (kind: string) => ({ kind, attach: () => ({ kind }), detach: () => [{ remove() {} }] });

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
    if (apple) {
      assert.ok(room.options.webAudioMix);
      assert.equal(room.options.webAudioMix.audioContext, sounds);
    }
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
  ] as const) {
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
  assert.ok(typeof isTutor === "function");
  assert.equal(isTutor("agent-1"), true);
  assert.equal(isTutor("someone"), false);
  assert.equal(isTutor("nobody"), false);
  // An answer not right yet: the same room, and the same tutor alone.
  const [[notYetIn, sameTutor, notYetSound]] = named("hearNotYet");
  assert.equal(notYetIn, room);
  assert.equal(sameTutor, isTutor);
  assert.equal(notYetSound, state.soundNotYet);
  // A standing notice of a first meeting: the same room, and the same tutor alone. The card starts with none.
  const [[noticesIn, tutorOfNotices]] = named("hearNotices");
  assert.equal(noticesIn, room);
  assert.equal(tutorOfNotices, isTutor);
  assert.deepEqual(state.notices.shown(), []);
  // A session starts with no run of right answers, and as no first meeting until its steps say so.
  assert.equal(state.answerStreak, 0);
  assert.equal(state.firstMeeting, false);
});

// Regression: 2026-12-02, an iPad on iOS 15.8 joined, its tutor spoke, and the page neither sounded nor reported the voice.
test("the tutor's voice is reported before it is attached, and one LiveKit cannot attach still plays, with why", async () => {
  const { state, rooms, join } = page();
  await join({ session_id: "s1" }, new AbortController().signal);
  const [room] = rooms;
  const order: string[] = [];
  state.report = (note) => order.push(`report ${note}`);
  state.attachVoice = (voice) => {
    order.push("attach");
    return voice.attach();
  };
  room.handlers.TrackSubscribed(track("audio"), {}, { kind: AGENT });
  assert.deepEqual(order, ["report tutor voice received", "attach"]);

  const sent: string[] = [];
  const played: boolean[] = [];
  const element: { play(): Promise<void>; srcObject?: { tracks: string[] }; autoplay?: boolean } = {
    play: async () => { played.push(true); },
  };
  const attachVoice = runInNewContext(`${functionsSource(app, ["errorText", "attachVoice"])}\nattachVoice`, {
    report: (note: string) => sent.push(note),
    document: { createElement: (name: string) => (assert.equal(name, "audio"), element) },
    MediaStream: class { tracks: string[]; constructor(tracks: string[]) { this.tracks = tracks; } },
  });
  const refused = { mediaStreamTrack: "the voice", attach: () => { throw new TypeError("no"); } };
  assert.equal(attachVoice(refused), element);
  // Compared by its one item: the array is made in the script's own realm.
  assert.ok(element.srcObject);
  assert.deepEqual([...element.srcObject.tracks], ["the voice"]);
  assert.equal(element.autoplay, true);
  assert.deepEqual(played, [true]);
  assert.deepEqual(sent, ["voice attach failed TypeError"]);
});

// Regression: 2026-12-02, Safari 15 on an iPad never received the tutor's voice over LiveKit's single peer connection.
test("a browser too old for toSorted joins with two peer connections and says so; a newer one keeps LiveKit's default", async () => {
  for (const old of [false, true]) {
    const sent: string[] = [];
    const { state, rooms, join } = page({ old });
    state.report = (note) => sent.push(note);
    await join({ session_id: "s1" }, new AbortController().signal);
    const [room] = rooms;
    assert.equal(room.options.singlePeerConnection, old ? false : undefined, String(old));
    assert.equal(room.options.adaptiveStream, true, "the rest of the options stay");
    assert.match(sent.find((note) => note.startsWith("joined"))!, old ? /; two connections$/ : /; one connection$/);
  }
});
