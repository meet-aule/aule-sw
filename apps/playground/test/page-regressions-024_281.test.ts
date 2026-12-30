// Regression tests for fix pull requests of the page: its own functions, taken
// from its scripts by name (support/page-code.ts) and run with node:vm against
// stand-ins for the document, the room and the platform. Markup and the style
// sheet are the page's data and are read as such.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import type { RoomOptions } from "livekit-client";
import type { Visual } from "../web/src/board-types.ts";
import { testWindow } from "./support/dom.ts";
import { entryHelp } from "../web/src/screens/Entry/help.ts";
import { cardNotices } from "../web/src/notices.ts";
import { noTeacher, functionSource, functionsSource, pageScript, statementSource } from "./support/page-code.ts";

const app = await pageScript("app.ts");
const html = await pageScript("index.html");
const css = await pageScript("style.css");

/** Elements by id, made as they are asked for, that keep what was done to them. */
function elements() {
  const { document } = testWindow();
  const made = new Map<string, HTMLButtonElement>();
  return (id: string) => {
    if (!made.has(id)) made.set(id, Object.assign(document.createElement("button"), { id }));
    return made.get(id)!;
  };
}

// Regression: #43, the microphone opened before the tutor was in the session
test("the microphone stays closed until the tutor is in the session and ready, then follows the switch", () => {
  const mic: boolean[] = [];
  const state = {
    ParticipantKind: { AGENT: 4 }, AGENT_STATE: "state", TURNS: "turns", BOARD_RPC: "board", SHOW_WORK: "photos", HOMEWORK_ATTRIBUTE: "aule.homework", homeworkReady: false,
    ...noTeacher,
    clearTimeout, tutorTimer: null, tutorGone: { back() {} }, tutorIdentity: null, progressiveBoard: null, tutorCame: true,
    tutorReady: false, manualTurns: false, talking: false, connectionLost: false, wanted: { mic: true },
    microphoneOpening: null,
    room: { localParticipant: { setMicrophoneEnabled: (on: boolean) => mic.push(on) } },
    setTutorState() {}, usePhotos() {}, keepCard() {}, showTutorBuild() {}, showTalk() {}, showCamera() {}, tutorArrived() {},
  };
  const { watchTutor, syncMicrophone }: {
    watchTutor(tutor: { kind: number; identity: string; attributes: Record<string, string> }): void;
    syncMicrophone(): void;
  } = runInNewContext(`${functionsSource(app, ["watchTutor", "syncMicrophone"])}\n({ watchTutor, syncMicrophone })`, state);
  // The room is open, the switch is on, and nobody is listening yet.
  syncMicrophone();
  assert.deepEqual(mic, [false]);
  watchTutor({ kind: 4, identity: "tutor", attributes: { state: "initializing" } });
  assert.equal(mic.includes(true), false, "not while the tutor is still starting");
  watchTutor({ kind: 4, identity: "tutor", attributes: { state: "listening" } });
  assert.equal(mic.at(-1), true);
  // A tutor that takes held turns closes it between turns.
  watchTutor({ kind: 4, identity: "tutor", attributes: { state: "listening", turns: "manual" } });
  assert.equal(mic.at(-1), false);
});

// Regression: #63, the page scrolled by itself with every word of the conversation
// Regression: #92, the conversation's own column follows the newest words until the student goes up
test("words that arrive scroll the conversation's own list while it follows, and never the page", async () => {
  const list = {
    scrollTop: 0, scrollHeight: 900, clientHeight: 200, lines: [] as { textContent: string }[],
    append(line: { textContent: string }) { this.lines.push(line); },
  };
  const other = elements();
  const $ = (id: string) => id === "transcript" ? list : other(id);
  const pageScrolled: string[] = [];
  const frames: (() => void)[] = [];
  const state = {
    $, following: true, followFrame: 0, lines: new Map(), heldLines: [], manualTurns: false, boardQuestion: null,
    room: { localParticipant: { identity: "student", trackPublications: new Map() }, remoteParticipants: new Map() },
    boardHistory: { steps: [], narrate() {} },
    document: { createElement: () => ({ dataset: {}, textContent: "", scrollIntoView: () => pageScrolled.push("line") }) },
    requestAnimationFrame: (frame: () => void) => frames.push(frame),
    closeChoices() {}, nextTutorQuestion() {}, showHeldLines() {}, aulePosed() {}, writeOnce() {},
    words: () => "Tú", sessionLanguage: () => "es", spaced: (text: string) => text, plain: (text: string) => text,
  };
  const segment = (id: string, ...chunks: string[]) =>
    Object.assign((async function* () { yield* chunks; })(), { info: { id, attributes: {} } });
  const onTranscription: (reader: ReturnType<typeof segment>, sender: { identity: string }, isTutor: () => boolean) => Promise<void> =
    runInNewContext(`${functionsSource(app, ["onTranscription", "followTranscript"])}\nonTranscription`, state);
  const run = () => frames.splice(0).forEach((frame) => frame());

  await onTranscription(segment("a", "Hola, ", "¿cómo estás?"), { identity: "tutor" }, () => false);
  run();
  assert.equal(list.lines[0].textContent, "Hola, ¿cómo estás?");
  assert.equal(list.scrollTop, 900, "the list is at its newest words");
  assert.deepEqual(pageScrolled, [], "no line is scrolled into view: the page stays where it is");
  // The student went up to read something earlier: the list stays there too.
  list.scrollTop = 100;
  state.following = false;
  await onTranscription(segment("b", "Mira la barra."), { identity: "tutor" }, () => false);
  run();
  assert.equal(list.scrollTop, 100);
  assert.deepEqual(pageScrolled, []);
});

// Regression: #66, a lost connection showed as a silent tutor
test("a lost connection is said on the tutor's line and at the end, not shown as the tutor's last state", async () => {
  const said: string[] = [];
  const ended: [string, string, ...unknown[]][] = [];
  const room = { localParticipant: { setMicrophoneEnabled: async () => undefined }, remoteParticipants: new Map() };
  const state = {
    ...noTeacher,
    room: room as typeof room | null, progressiveBoard: null, connectionLost: false, turnGeneration: 0, talkStarted: Promise.resolve(false),
    manualTurns: false, tutorIdentity: null, tutorCame: false, ParticipantKind: { AGENT: 4 },
    stopTalking() {}, showTalk() {}, syncMicrophone() {}, tutorLeft() {}, turn: async () => undefined,
    setTutorState: (key: string) => said.push(key), watchTutor: (tutor: { identity: string }) => said.push(`watch ${tutor.identity}`),
    setTimeout, fetch: async () => ({ ok: false }), recoveryText: (key: string) => key,
    endedMessage: () => "ended line", endedOptions: () => ({}), sessionRequest: () => null,
    tellEnded: (...args: [string, string, ...unknown[]]) => ended.push(args),
  };
  const { showConnection, explainClose }: {
    showConnection(lost: boolean): Promise<void>;
    explainClose(id: string, lost: boolean): Promise<void>;
  } = runInNewContext(`${functionsSource(app, ["showConnection", "explainClose"])}\n({ showConnection, explainClose })`, state);
  await showConnection(true);
  assert.deepEqual(said, ["reconnecting"]);
  await showConnection(false);
  assert.deepEqual(said, ["reconnecting", "left"], "back with no tutor in the room");
  room.remoteParticipants.set("tutor", { kind: 4, identity: "tutor" });
  await showConnection(true);
  await showConnection(false);
  assert.equal(said.at(-1), "watch tutor", "back with the tutor: its own state again");
  // The room closed because the connection was lost, and the platform cannot say more.
  state.room = null;
  await explainClose("s1", true);
  await explainClose("s1", false);
  assert.deepEqual(ended.map(([title, line]) => [title, line]), [["lost_title", "lost_unknown"], ["ended", "ended line"]]);
});

// Regression: #92, the camera faces the table, sharp enough to read, the voice is cleaned up, and the picture is not mirrored
test("a session's room asks for the camera facing the work and a cleaned-up voice, and nothing mirrors the camera", async () => {
  const $ = elements();
  const rooms: RoomOptions[] = [];
  const state = {
    $, MAX_REPORTS: 8, LIVEKIT_NOTES: 3, sounds: null, beforeIOS16: () => false,
    firstRun: () => false, sessionWords() {}, appleTouch: () => false, notices: cardNotices(),
    Room: class {
      constructor(given: RoomOptions) {
        rooms.push(given);
        throw new Error("enough: the room's options are known");
      }
    },
  };
  const join: (session: { session_id: string }, signal: AbortSignal) => Promise<void> = runInNewContext(
    `${statementSource(app, "const CAMERA = ")}\n${statementSource(app, "const MICROPHONE = ")}\n${functionSource(app, "roomConnection")}\n${functionSource(app, "join")}\njoin`, state,
  );
  await assert.rejects(join({ session_id: "s1" }, new AbortController().signal), /enough/);
  const [options] = rooms;
  assert.ok(options.videoCaptureDefaults?.resolution && options.audioCaptureDefaults);
  assert.equal(options.videoCaptureDefaults.facingMode, "environment");
  assert.ok(options.videoCaptureDefaults.resolution.width >= 1280, "sharp enough to read handwriting");
  for (const clean of ["echoCancellation", "noiseSuppression", "autoGainControl"] as const) {
    assert.equal(options.audioCaptureDefaults[clean], true, clean);
  }
  // Only Aule turns round, to face the way it walks (TutorScene.module.css, D90).
  const turns = /@keyframes tutor-turn\b[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/;
  assert.match(css, turns);
  assert.doesNotMatch(css.replace(turns, ""), /scaleX\(-1\)/, "what the student holds up reads the right way round");
});

// Regression: #152, on a phone the hold-to-talk button stays at the bottom of the screen
// Regression: #158, with hold-to-talk the talk button is the one microphone button
test("held turns show the talk button alone, marked for its place under the board; automatic ones the switch alone", () => {
  const $ = elements();
  const main = $("main");
  const state = {
    ...noTeacher,
    $, document: { querySelector: () => main }, manualTurns: true, wanted: { mic: true }, tutorReady: true, tutorLate: false,
    connectionLost: false, closingTurn: false, talking: false,
    writeWords() {}, setTutorState() {}, showCoach() {}, sessionLanguage: () => "es", words: (key: string) => key,
  };
  const showTalk: () => void = runInNewContext(`${functionSource(app, "showTalk")}\nshowTalk`, state);
  showTalk();
  assert.equal($("talk").hidden, false);
  assert.equal($("mic").hidden, true, "no second microphone button next to the talk button");
  assert.equal(main.classList.contains("push-to-talk"), true);
  state.manualTurns = false;
  showTalk();
  assert.equal($("talk").hidden, true);
  assert.equal($("mic").hidden, false);
  assert.equal(main.classList.contains("push-to-talk"), false);
  // Before the tutor says how its turns go the bar is there, not to be pressed: it says where Aule is
  // (D90). Once Aule did not arrive the card says so, and there is no bar and no switch.
  state.tutorReady = false;
  showTalk();
  assert.deepEqual([$("talk").hidden, $("talk").disabled, $("mic").hidden], [false, true, true]);
  state.tutorLate = true;
  showTalk();
  assert.deepEqual([$("talk").hidden, $("mic").hidden], [true, true]);
});

// Regression: #154, the sign-in waited for the call library before it showed
test("signing in is fetched at once and runs before the call library, which waits for the page", async () => {
  // Signing in is in the page's family chunk (vite.config.ts), which its entry, main.js, imports: preloaded, and
  // run first. The sign-in's screens are among those Preact draws as the entry runs (hydrate.tsx, roots.tsx).
  const tags = (name: string) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))].map(([tag]) => tag);
  assert.ok(tags("link").some((tag) => /rel="modulepreload"/.test(tag) && /href="family\.js"/.test(tag)));
  assert.match(await pageScript("main.tsx"), /^import "\.\/hydrate\.tsx";$/m);
  assert.match(await pageScript("roots.tsx"), /^\s*p01: Entry,$/m);
  const scripts = tags("script");
  const at = (src: string) => scripts.findIndex((tag) => tag.includes(`src="${src}"`));
  assert.ok(at("main.js") !== -1 && at("main.js") < at("session-client.js"));
  assert.match(scripts[at("session-client.js")], /\sdefer\b/, "the call library does not hold the page up");
});

// Regression: #160, the exercise in hand stayed on the board next to its own card. Its ink mode half
// went with «Modo tinta» (FIGMA.md D69).
test("the card's own exercise, shown again, goes back to the card; another one is drawn", () => {
  const drawn: string[] = [];
  const toCard: string[] = [];
  const own: Visual = { kind: "exercise", lines: ["3/4 + 1/4 = ?"] };
  const state = {
    cardWaiting: false, cardOnScreen: { statement: "3/4 + 1/4" },
    draw: (visual: Visual) => drawn.push(JSON.stringify(visual)),
    shownAs: (visual: Visual) => JSON.stringify(visual), aulePosed() {},
    cardOwn: (shown: string) => shown === JSON.stringify(own), boardToCard: () => toCard.push("card"),
  };
  const displayVisual: (visual: Visual) => void = runInNewContext(`${functionSource(app, "displayVisual")}\ndisplayVisual`, state);
  displayVisual(own);
  assert.deepEqual(toCard, ["card"]);
  assert.deepEqual(drawn, [], "the card's words are not drawn next to it");
  const example: Visual = { kind: "exercise", lines: ["4/10 = 2/5"] };
  displayVisual(example);
  assert.deepEqual(toCard, ["card"]);
  assert.deepEqual(drawn, [JSON.stringify(example)]);
});

// Regression: #272, the sign-in's explanation is help that opens on hover, focus or a tap, and closes again
test("the entry's help opens on hover, focus or a tap, a tap keeps it open, and Escape or a tap elsewhere closes it", () => {
  // The help's rules (screens/Entry/help.ts), as the entry's screen wires them to its control, its trigger
  // and the page (Entry.tsx): pointer enter and leave, the trigger's focus, blur and click, and the page's
  // keydown and pointerdown.
  let shown: boolean | null = null;
  const help = entryHelp((open) => { shown = open; });
  const open = (expected: boolean) => assert.equal(shown, expected);
  help.enter("mouse");
  open(true);
  help.leave(false);
  open(false);
  // A finger does not hover: only its tap opens it, and the tap keeps it open when the finger leaves.
  shown = null;
  help.enter("touch");
  assert.equal(shown, null, "nothing happens");
  help.tap();
  help.leave(false);
  open(true);
  help.press(false);
  open(false);
  help.focus();
  open(true);
  help.key("Escape");
  open(false);
  // A press on the help itself leaves it as it is; the trigger with the focus keeps it open when the pointer leaves.
  help.focus();
  help.press(true);
  help.leave(true);
  open(true);
});
