// Regression tests for fix pull requests of the page: its own functions, taken
// from its scripts by name (support/page-code.mjs) and run with node:vm against
// stand-ins for the document, the room and the platform. Markup and the style
// sheet are the page's data and are read as such.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { functionSource, functionsSource, pageScript, statementSource } from "./support/page-code.mjs";

const app = await pageScript("app.js");
const signin = await pageScript("signin.js");
const html = await pageScript("index.html");
const css = await pageScript("style.css");

/** Elements by id, made as they are asked for, that keep what was done to them. */
function elements() {
  const made = new Map();
  return (id) => {
    if (!made.has(id)) {
      const attributes = new Map();
      const classes = new Set();
      made.set(id, {
        id, hidden: false, disabled: false, textContent: "", listeners: {},
        setAttribute: (name, value) => attributes.set(name, String(value)),
        getAttribute: (name) => attributes.get(name) ?? null,
        addEventListener(type, handler) {
          this.listeners[type] = handler;
        },
        classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) },
      });
    }
    return made.get(id);
  };
}

// Regression: #43, the microphone opened before the tutor was in the session
test("the microphone stays closed until the tutor is in the session and ready, then follows the switch", () => {
  const mic = [];
  const state = {
    ParticipantKind: { AGENT: 4 }, AGENT_STATE: "state", TURNS: "turns", BOARD_RPC: "board", SHOW_WORK: "photos",
    clearTimeout, tutorTimer: null, tutorGone: { back() {} }, tutorIdentity: null, progressiveBoard: null, tutorCame: true,
    tutorReady: false, manualTurns: false, talking: false, connectionLost: false, wanted: { mic: true },
    room: { localParticipant: { setMicrophoneEnabled: (on) => mic.push(on) } },
    setTutorState() {}, usePhotos() {}, showTutorBuild() {}, showTalk() {}, showCamera() {}, tutorArrived() {},
  };
  runInNewContext(functionsSource(app, ["watchTutor", "syncMicrophone"]), state);
  // The room is open, the switch is on, and nobody is listening yet.
  state.syncMicrophone();
  assert.deepEqual(mic, [false]);
  state.watchTutor({ kind: 4, identity: "tutor", attributes: { state: "initializing" } });
  assert.equal(mic.includes(true), false, "not while the tutor is still starting");
  state.watchTutor({ kind: 4, identity: "tutor", attributes: { state: "listening" } });
  assert.equal(mic.at(-1), true);
  // A tutor that takes held turns closes it between turns.
  state.watchTutor({ kind: 4, identity: "tutor", attributes: { state: "listening", turns: "manual" } });
  assert.equal(mic.at(-1), false);
});

// Regression: #63, the page scrolled by itself with every word of the conversation
// Regression: #92, the conversation's own column follows the newest words until the student goes up
test("words that arrive scroll the conversation's own list while it follows, and never the page", async () => {
  const $ = elements();
  const list = Object.assign($("transcript"), { scrollTop: 0, scrollHeight: 900, clientHeight: 200, lines: [], append(line) { this.lines.push(line); } });
  const pageScrolled = [];
  const frames = [];
  const state = {
    $, following: true, followFrame: 0, lines: new Map(), heldLines: [], manualTurns: false, boardQuestion: null,
    room: { localParticipant: { identity: "student", trackPublications: new Map() }, remoteParticipants: new Map() },
    boardHistory: { steps: [], narrate() {} },
    document: { createElement: () => ({ dataset: {}, textContent: "", scrollIntoView: () => pageScrolled.push("line") }) },
    requestAnimationFrame: (frame) => frames.push(frame),
    closeChoices() {}, nextTutorQuestion() {}, showHeldLines() {}, aulePosed() {},
    words: () => "Tú", sessionLanguage: () => "es", spaced: (text) => text, plain: (text) => text,
  };
  runInNewContext(functionsSource(app, ["onTranscription", "followTranscript"]), state);
  const segment = (id, ...chunks) =>
    Object.assign((async function* () { yield* chunks; })(), { info: { id, attributes: {} } });
  const run = () => frames.splice(0).forEach((frame) => frame());

  await state.onTranscription(segment("a", "Hola, ", "¿cómo estás?"), { identity: "tutor" }, () => false);
  run();
  assert.equal(list.lines[0].textContent, "Hola, ¿cómo estás?");
  assert.equal(list.scrollTop, 900, "the list is at its newest words");
  assert.deepEqual(pageScrolled, [], "no line is scrolled into view: the page stays where it is");
  // The student went up to read something earlier: the list stays there too.
  list.scrollTop = 100;
  state.following = false;
  await state.onTranscription(segment("b", "Mira la barra."), { identity: "tutor" }, () => false);
  run();
  assert.equal(list.scrollTop, 100);
  assert.deepEqual(pageScrolled, []);
});

// Regression: #66, a lost connection showed as a silent tutor
test("a lost connection is said on the tutor's line and at the end, not shown as the tutor's last state", async () => {
  const said = [];
  const ended = [];
  const room = { localParticipant: { setMicrophoneEnabled: async () => undefined }, remoteParticipants: new Map() };
  const state = {
    room, progressiveBoard: null, connectionLost: false, turnGeneration: 0, talkStarted: Promise.resolve(false),
    manualTurns: false, tutorIdentity: null, tutorCame: false, ParticipantKind: { AGENT: 4 },
    stopTalking() {}, showTalk() {}, syncMicrophone() {}, tutorLeft() {}, turn: async () => undefined,
    setTutorState: (key) => said.push(key), watchTutor: (tutor) => said.push(`watch ${tutor.identity}`),
    setTimeout, fetch: async () => ({ ok: false }), recoveryText: (key) => key,
    endedMessage: () => "ended line", endedOptions: () => ({}), sessionRequest: () => null,
    tellEnded: (...args) => ended.push(args),
  };
  runInNewContext(functionsSource(app, ["showConnection", "explainClose"]), state);
  await state.showConnection(true);
  assert.deepEqual(said, ["reconnecting"]);
  await state.showConnection(false);
  assert.deepEqual(said, ["reconnecting", "left"], "back with no tutor in the room");
  room.remoteParticipants.set("tutor", { kind: 4, identity: "tutor" });
  await state.showConnection(true);
  await state.showConnection(false);
  assert.equal(said.at(-1), "watch tutor", "back with the tutor: its own state again");
  // The room closed because the connection was lost, and the platform cannot say more.
  state.room = null;
  await state.explainClose("s1", true);
  await state.explainClose("s1", false);
  assert.deepEqual(ended.map(([title, line]) => [title, line]), [["lost_title", "lost_unknown"], ["ended", "ended line"]]);
});

// Regression: #92, the camera faces the table, sharp enough to read, the voice is cleaned up, and the picture is not mirrored
test("a session's room asks for the camera facing the work and a cleaned-up voice, and nothing mirrors the camera", async () => {
  const $ = elements();
  let options = null;
  const state = {
    $, MAX_REPORTS: 8, LIVEKIT_NOTES: 3, sounds: null, beforeIOS16: () => false,
    firstRun: () => false, sessionWords() {}, getAccount: () => ({ team: false }), setToggle() {}, appleTouch: () => false,
    Room: class {
      constructor(given) {
        options = given;
        throw new Error("enough: the room's options are known");
      }
    },
  };
  runInNewContext(`${statementSource(app, "const CAMERA = ")}\n${functionSource(app, "roomConnection")}\n${functionSource(app, "join")}\nglobalThis.join = join;`, state);
  await assert.rejects(state.join({ session_id: "s1" }, new AbortController().signal), /enough/);
  assert.equal(options.videoCaptureDefaults.facingMode, "environment");
  assert.ok(options.videoCaptureDefaults.resolution.width >= 1280, "sharp enough to read handwriting");
  for (const clean of ["echoCancellation", "noiseSuppression", "autoGainControl"]) {
    assert.equal(options.audioCaptureDefaults[clean], true, clean);
  }
  assert.doesNotMatch(css, /scaleX\(-1\)/, "what the student holds up reads the right way round");
});

// Regression: #152, on a phone the hold-to-talk button stays at the bottom of the screen
// Regression: #158, with hold-to-talk the talk button is the one microphone button
test("held turns show the talk button alone, marked for its place under the board; automatic ones the switch alone", () => {
  const $ = elements();
  const main = $("main");
  const state = {
    $, document: { querySelector: () => main }, manualTurns: true, wanted: { mic: true }, tutorReady: true,
    connectionLost: false, closingTurn: false, talking: false, touchOnly: true,
    writeWords() {}, setTutorState() {}, showCoach() {},
  };
  runInNewContext(functionSource(app, "showTalk"), state);
  state.showTalk();
  assert.equal($("talk").hidden, false);
  assert.equal($("mic-group").hidden, true, "no second microphone button next to the talk button");
  assert.equal(main.classList.contains("push-to-talk"), true);
  state.manualTurns = false;
  state.showTalk();
  assert.equal($("talk").hidden, true);
  assert.equal($("mic-group").hidden, false);
  assert.equal(main.classList.contains("push-to-talk"), false);
});

// Regression: #154, the sign-in waited for the call library before it showed
test("signing in is fetched at once and runs before the call library, which waits for the page", async () => {
  // Signing in is in the page's family chunk (vite.config.ts), which its entry, main.js, imports: preloaded, and run first.
  const tags = (name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))].map(([tag]) => tag);
  assert.ok(tags("link").some((tag) => /rel="modulepreload"/.test(tag) && /href="family\.js"/.test(tag)));
  assert.match(await pageScript("main.tsx"), /^import "\.\/signin\.js";$/m);
  const scripts = tags("script");
  const at = (src) => scripts.findIndex((tag) => tag.includes(`src="${src}"`));
  assert.ok(at("main.js") !== -1 && at("main.js") < at("livekit-client.js"));
  assert.match(scripts[at("livekit-client.js")], /\sdefer\b/, "the call library does not hold the page up");
});

// Regression: #160, ink mode shows what the device would: the drawing, else the exercise in hand
test("in ink mode the exercise in hand is drawn on an empty board and over the card's own words", () => {
  const drawn = [];
  const toCard = [];
  const state = {
    boardShows: null, lastExercise: null, inkMode: true, cardWaiting: false, cardOnScreen: { statement: "3/4 + 1/4" },
    draw: (visual) => {
      drawn.push(visual.kind);
      state.boardShows = visual.kind;
    },
    shownAs: (visual) => visual.kind, aulePosed() {}, cardOwn: () => true, boardToCard: () => toCard.push("card"),
  };
  runInNewContext(functionsSource(app, ["showInk", "displayVisual"]), state);
  state.showInk();
  assert.deepEqual(drawn, [], "nothing to show yet");
  const exercise = { kind: "exercise", lines: ["3/4 + 1/4 = ?"] };
  state.displayVisual(exercise);
  assert.deepEqual(drawn, ["exercise"], "the card's own exercise, drawn as the device shows it");
  assert.deepEqual(toCard, []);
  // The board is emptied (a new card): ink mode brings the exercise in hand back.
  state.boardShows = null;
  state.showInk();
  assert.deepEqual(drawn, ["exercise", "exercise"]);
  // A drawing on the board stays.
  state.boardShows = "fraction_bars";
  state.showInk();
  assert.equal(drawn.length, 2);
  // Out of ink mode the card's own exercise goes back to the card.
  state.inkMode = false;
  state.displayVisual(exercise);
  assert.deepEqual(toCard, ["card"]);
});

// Regression: #272, the sign-in's explanation is help that opens on hover, focus or a tap, and closes again
test("the entry's help opens on hover, focus or a tap, a tap keeps it open, and Escape or a tap elsewhere closes it", () => {
  const $ = elements();
  const document = { activeElement: null, listeners: {}, addEventListener(type, handler) { this.listeners[type] = handler; } };
  const control = $("entry-help-control");
  control.contains = (target) => target === control || target === $("entry-help-trigger");
  const state = { $, document, onHide() {} };
  runInNewContext(
    [
      statementSource(signin, "const helpControl = "),
      statementSource(signin, "const helpTrigger = "),
      "var helpPinned = false;",
      functionSource(signin, "showEntryHelp"),
      ...["pointerenter", "pointerleave"].map((type) => statementSource(signin, `helpControl.addEventListener("${type}"`)),
      ...["focus", "blur", "click"].map((type) => statementSource(signin, `helpTrigger.addEventListener("${type}"`)),
      ...["keydown", "pointerdown"].map((type) => statementSource(signin, `document.addEventListener("${type}"`)),
    ].join("\n"),
    state,
  );
  const help = $("entry-help");
  const trigger = $("entry-help-trigger");
  const open = (expected) => {
    assert.equal(help.hidden, !expected);
    assert.equal(trigger.getAttribute("aria-expanded"), String(expected));
  };
  control.listeners.pointerenter({ pointerType: "mouse" });
  open(true);
  control.listeners.pointerleave();
  open(false);
  // A finger does not hover: only its tap opens it, and the tap keeps it open when the finger leaves.
  control.listeners.pointerenter({ pointerType: "touch" });
  open(false);
  trigger.listeners.click();
  control.listeners.pointerleave();
  open(true);
  document.listeners.pointerdown({ target: {} });
  open(false);
  trigger.listeners.focus();
  open(true);
  document.listeners.keydown({ key: "Escape" });
  open(false);
});
