// What the page does, run: its own functions and handlers, taken from its
// scripts by name and run with node:vm against stand-ins for the document, the
// room and the platform (support/page-code.ts). These hold rules that
// page.test.ts once held by matching the code's wording.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { noTeacher, functionSource, functionsSource, numberConstant, pageScript, statementSource } from "./support/page-code.ts";
import type { Account, Plan } from "../web/src/account.ts";
import type { Visual } from "../web/src/board-types.ts";
import { farewell } from "../web/src/screens/Farewell/state.ts";
import { BAR_MOVES, VOICE, WINDOW_MS, heard, words } from "../web/src/first-steps.ts";
import { endedMessage, languageOf, recoveryMessage } from "../web/src/session-messages.ts";
import { t, wordsIn } from "../web/src/i18n.ts";
import { limitKey } from "../web/src/steps.ts";
import { cardNotices } from "../web/src/notices.ts";
import es from "../web/src/words/es.ts";

const app = await pageScript("app.ts");
const home = await pageScript("home.ts");
const signin = await pageScript("signin-page.ts");
const html = await pageScript("index.html");

const declaration = (text: string, name: string) => statementSource(text, `const ${name} `);

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Elements by id, made as they are asked for, that remember what was done to them. */
function elements(document: { activeElement: object | null } = { activeElement: null }) {
  function element(id: string) {
    const attributes = new Map<string, string>();
    type ListEvent = { key?: string; deltaY?: number; touches?: { clientY: number }[]; target?: object; currentTarget?: object };
    type Handler = (event?: ListEvent) => void;
    return {
      id, hidden: false, disabled: false, textContent: "", value: "", min: "", lang: "",
      dataset: {} as Record<string, string>, listeners: {} as Record<string, Handler>, style: {} as Record<string, string>,
      cleared: 0, log: [] as string[],
      replaceChildren() { this.cleared += 1; },
      setAttribute: (name: string, value: string) => attributes.set(name, String(value)),
      removeAttribute: (name: string) => attributes.delete(name),
      toggleAttribute: (name: string, on: boolean) => (on ? attributes.set(name, "") : attributes.delete(name), on),
      getAttribute: (name: string) => attributes.get(name) ?? null,
      querySelectorAll(_selector: string): object[] { return []; },
      addEventListener(type: string, handler: Handler) {
        this.listeners[type] = handler;
      },
      blur() {
        this.log.push("blur");
        if (document.activeElement === this) document.activeElement = null;
      },
      focus() {
        this.log.push("focus");
        document.activeElement = this;
      },
    };
  }
  const made = new Map<string, ReturnType<typeof element>>();
  return (id: string) => {
    if (!made.has(id)) made.set(id, element(id));
    return made.get(id)!;
  };
}

type Control = ReturnType<ReturnType<typeof elements>>;
type Recovery = { session_id: string };

// --- Starting and carrying on a session from A05 -----------------------------------------------

/** startSession and resumeSession with a platform the test answers; `events` is what they did, in order. */
const joinDetails = { session_id: "s1", token: "fixture", serverUrl: "wss://example.invalid", expiresInSeconds: 60 };
function lobby({ purpose = true, recoverable = null, answer = { ok: true, body: joinDetails }, closing }: {
  purpose?: boolean; recoverable?: Recovery | null; closing?: () => Promise<void>;
  answer?: { ok: boolean; body: unknown };
} = {}) {
  const events: string[] = [];
  const $ = elements();
  const state = {
    $, events, recoverable, room: null, following: false, lines: new Set(["a line"]),
    resumed: undefined as { token?: string; end_reason?: string; language?: string } | undefined,
    sessionAction: async (action: string, body: Recovery) => {
      events.push(`${action} ${body.session_id}`);
      return state.resumed ?? {};
    },
    showMessage: (text: string, tone: string) => events.push(`message ${tone}: ${text}`),
    sessionLanguage: () => "es",
    showRecoverable: (shown: Recovery | null) => {
      state.recoverable = shown;
      events.push(`recoverable ${shown}`);
    },
    purposeAsked: () => purpose,
    go: (screen: string) => events.push(`go ${screen}`),
    write: (element: Control, text: string) => {
      element.textContent = text;
    },
    recoveryText: recoveryMessage,
    CLOSING_NOTE_MS: 1, setTimeout, clearTimeout,
    closing: closing ?? (async () => events.push("closed")),
    fetch: async (url: string) => {
      events.push(`fetch ${url}`);
      return { ok: answer.ok, json: async () => answer.body };
    },
    browserNote: () => "test",
    sessionRequest: () => ({ student_id: "student", language: "es" }), worn: "cuy",
    startError: () => undefined,
    t,
    stopPreview: () => events.push("stopPreview"),
    join: async (_session: unknown, _signal: AbortSignal, options?: { resumed: boolean }) => events.push(`join ${options?.resumed ? "resumed" : "new"}`),
    joinFailed: (line: string) => events.push(`joinFailed ${line}`),
    navigator: { onLine: true },
    tellEnded: (title: string) => events.push(`ended ${title}`),
    endedMessage,
    endedOptions: () => ({}),
  };
  const actions: { startSession(signal: AbortSignal): Promise<void>; resumeSession(signal: AbortSignal): Promise<void> } = runInNewContext(`${functionsSource(app, ["errorText", "joinable", "startSession", "resumeSession"])}\n({ startSession, resumeSession })`, state);
  return { state, events, $, ...actions };
}

test("a session started from an A05 reached past A04 is asked what it is for on A04 before api/session is (D22)", async () => {
  // After a reload, a student whose session is still open comes to A05 past A04: starting another
  // closes that one, then A04 asks what the new one is for, in A05's place.
  const { events, startSession } = lobby({ purpose: false, recoverable: { session_id: "open" } });
  await startSession(new AbortController().signal);
  assert.deepEqual(events, ["end open", "recoverable null", "go a04"]);
  // Asked already, the session is asked for, once the attempt still closing has closed.
  const asked = lobby();
  await asked.startSession(new AbortController().signal);
  assert.deepEqual(asked.events, ["closed", "fetch api/session", "stopPreview", "join new"]);
});

test("«Seguir con la sesión» carries the open session on with its own purpose: A04 is not asked again", async () => {
  const { state, events, resumeSession } = lobby({ purpose: false, recoverable: { session_id: "open" } });
  state.resumed = { token: "fixture" };
  await resumeSession(new AbortController().signal);
  assert.deepEqual(events, ["resume open", "stopPreview", "join resumed"]);
  // One that ended meanwhile says so in the session's own language, when the platform says one.
  const ended = lobby({ recoverable: { session_id: "open" } });
  ended.state.resumed = { end_reason: "child_ended", language: "en" };
  await ended.resumeSession(new AbortController().signal);
  assert.deepEqual(ended.events, ["resume open", "recoverable null", `ended ${recoveryMessage("ended", "en")}`, "go session-end"]);
});

test("a close that takes a moment is not a silent wait: A05's status line says «Un momento…» until it is done", async () => {
  let said;
  const closing = async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    said = page.$("recovery-note").textContent;
  };
  const page = lobby({ closing });
  await page.startSession(new AbortController().signal);
  assert.equal(said, recoveryMessage("checking_title", "es"));
  assert.equal(page.$("recovery-note").textContent, "", "and the line is emptied once it has closed");
  assert.ok(page.events.includes("fetch api/session"));
});

// #273, #553. The browser and the platform speak through the page's own translated words.
test("a broken start never opens a room or shows the platform's internal message", async () => {
  for (const answer of [
    { ok: false, body: { error: "platform", message: "upstream synthetic detail" } },
    { ok: true, body: null }, { ok: true, body: {} }, { ok: true, body: { ...joinDetails, token: "" } },
    { ok: true, body: { ...joinDetails, expiresInSeconds: 0 } },
  ]) {
    const { events, startSession } = lobby({ answer });
    await startSession(new AbortController().signal);
    assert.deepEqual(events, ["closed", "fetch api/session", `joinFailed ${t("session.start_failed")}`]);
  }
});

test("only a valid reply can reopen a room or confirm it was closed", async () => {
  for (const language of ["es", "en"]) {
    let reply: unknown;
    const action = runInNewContext(`${functionsSource(app, ["joinable", "sessionAction"])}\nsessionAction`, {
      recoveryText: (key: string) => recoveryMessage(key, language),
      fetch: async () => ({ ok: true, json: async () => reply }),
    });
    const body = { session_id: "s1" };
    for (reply of [null, false, "upstream detail", {}, [], { token: "fixture" }, { available: true }]) {
      for (const name of ["end", "resume"]) {
        await assert.rejects(action(name, body), { message: recoveryMessage("failed", language) });
      }
    }
    reply = { error: "session_active", message: "upstream detail" };
    await assert.rejects(action("resume", body), { message: recoveryMessage("session_active", language) });
    reply = { ...joinDetails, session_id: "other" };
    await assert.rejects(action("resume", body), { message: recoveryMessage("failed", language) });
    reply = joinDetails;
    assert.equal(await action("resume", body), reply);
    reply = { available: false };
    assert.equal(await action("resume", body), reply);
    assert.equal(await action("end", body), reply);
    reply = { ended: true };
    assert.equal(await action("end", body), reply);
  }
});

test("a full service is said on the lobby, which stays as it is: the preview is kept and no room is joined", async () => {
  const { events, startSession } = lobby({ answer: { ok: false, body: { error: "service_full" } } });
  await startSession(new AbortController().signal);
  assert.deepEqual(events, ["closed", "fetch api/session", `message error: ${recoveryMessage("service_full", "es")}`]);
});

// Regression: #539. The words' key comes from limitKey (steps.js): the web's, or
// inside the family app (in-app.js) the app's own where it has them (#527).
test("a plan's limit is said in the plan's own words, and a reason the page does not know says nothing of its own", () => {
  const startErrorIn = (opened: Parameters<typeof limitKey>[1]) => runInNewContext(
    `${declaration(app, "PLAN_LIMITS")}\n${declaration(app, "ERRORS")}\n${functionSource(app, "startError")}\n({ startError })`,
    { t, limitKey: (reason: string) => limitKey(reason, opened) },
  ).startError;
  const startError = startErrorIn(null);
  const inApp = startErrorIn("android");
  // A limit's words are named by the platform's reason; `_app` marks the same reason's words inside the app.
  const plan: Record<string, string> = es.plan;
  const limits = Object.keys(plan).filter((key) => key.startsWith("limit_"));
  const reasons = limits.filter((key) => !key.endsWith("_app")).map((key) => key.slice("limit_".length));
  assert.ok(reasons.includes("day_used") && reasons.includes("trial_over"));
  for (const reason of reasons) {
    assert.equal(startError({ error: "plan_limit", reason }), plan[`limit_${reason}`], reason);
    assert.equal(inApp({ error: "plan_limit", reason }), plan[`limit_${reason}_app`] ?? plan[`limit_${reason}`], reason);
  }
  for (const key of limits.filter((key) => key.endsWith("_app"))) assert.ok(reasons.includes(key.slice("limit_".length, -"_app".length)), key);
  assert.equal(startError({ error: "plan_limit", reason: "something_new" }), undefined);
  assert.equal(startError({ error: "not_signed_in" }), es.common.session_closed);
  assert.equal(startError({ error: "something_new" }), undefined);
});

test("A05's web-only state is named again to a screen reader: the open session is drawn, then the title takes the focus again", async () => {
  const document = { activeElement: null };
  const $ = elements(document);
  const order: string[] = [];
  const closed = Promise.withResolvers<void>();
  const answer = { available: true, student_id: "student", session_id: "open" };
  const state = {
    $, document, recoverable: null, room: null, joiningLobby: false, lobbyShown: 1, lobbyStep: "ready",
    current: () => "a05",
    sessionRequest: () => ({ student_id: "student" }),
    showRecoverable: (shown: Recovery | null) => order.push(shown ? "shown" : "none"),
    lobbyEntry: { settled: Promise.resolve() },
    closing: () => closed.promise,
    fetch: async (url: string) => {
      order.push(`fetch ${url}`);
      return { ok: true, json: async () => answer };
    },
    foundAtLoad: () => undefined,
    write() {}, recoveryText: (key: string) => recoveryMessage(key, "es"),
  };
  const { offerRecovery } = runInNewContext(`${functionSource(app, "offerRecovery")}\n({ offerRecovery })`, state);
  $("a05-title").focus();
  $("a05-title").log.length = 0;
  const offered = offerRecovery();
  await tick();
  // An attempt Aule did not arrive at is not offered to carry on while it closes.
  assert.deepEqual(order, ["none"]);
  closed.resolve();
  await offered;
  assert.deepEqual(order, ["none", "fetch api/session/recovery", "shown"]);
  assert.deepEqual($("a05-title").log, ["blur", "focus"]);
  // From an earlier step A05 goes straight to the last (D61), and the title is named again there too.
  Object.assign(state, { lobbyStep: "pet", closing: async () => undefined });
  $("a05-title").log.length = 0;
  await offerRecovery();
  assert.deepEqual($("a05-title").log, ["blur", "focus"]);
});

// --- The microphone check on A05 ------------------------------------------------------------

test("the check hears the child's voice only while the button is held, and nothing while the microphone is off", () => {
  const $ = elements();
  const state = {
    $, check: { levels: [], heard: false, voiceAt: null, movedAt: null },
    wanted: { mic: true }, lobbyHolding: true, faceSpeaksUntil: 0, FACE_SPEAKS_MS: 1200,
    WINDOW_MS, VOICE, BAR_MOVES, heard,
    showCheck() {},
  };
  const { onLobbyLevel } = runInNewContext(`${functionSource(app, "onLobbyLevel")}\n({ onLobbyLevel })`, state);
  // Held, a voice long enough passes it, Aule's face answers, and the level runs along the button.
  for (let now = 0; now < 1000; now += 20) onLobbyLevel(1, now);
  assert.equal(state.check.heard, true);
  assert.ok(state.faceSpeaksUntil > 0);
  assert.equal($("lobby-level").style.width, "100%");
  // Not held, the same voice is not heard (AUL-59: the session's way to talk), and the level stays still.
  state.check = { levels: [], heard: false, voiceAt: null, movedAt: null };
  state.lobbyHolding = false;
  for (let now = 0; now < 1000; now += 20) onLobbyLevel(1, now);
  assert.equal(state.check.heard, false);
  assert.equal($("lobby-level").style.width, "0%");
  // With the microphone off nothing is heard at all.
  state.lobbyHolding = true;
  state.wanted.mic = false;
  for (let now = 0; now < 1000; now += 20) onLobbyLevel(1, now);
  assert.equal(state.check.heard, false);
});

test("a microphone A05 cannot use leaves its talk button unpressable, and a held one is let go (Pendiente 260:716)", () => {
  const state = {
    $: elements(), preview: null, wanted: { mic: true }, micAsked: false, mediaReady: false, joiningLobby: false, micTrouble: null as string | null,
    released: 0, releaseLobbyTalk() { state.released += 1; }, showLobbyActions() {},
  };
  const { showPreview } = runInNewContext(`${functionSource(app, "showPreview")}\n({ showPreview })`, state);
  const cases: [string | null, boolean, boolean][] = [
    ["mic_blocked", false, false],
    [null, false, false],
    [null, true, true],
  ];
  for (const [trouble, ready, pressable] of cases) {
    Object.assign(state, { micTrouble: trouble, mediaReady: ready });
    showPreview();
    assert.equal(state.$("lobby-talk").disabled, !pressable, `${trouble} ${ready}`);
  }
  assert.equal(state.released, 2, "each time it cannot be pressed, a hold is let go");
});

// --- The session's lines ------------------------------------------------------------------

/** setTutorState with the session's turns as the test sets them; `writes` counts what was written. */
function tutorLine() {
  const state = {
    $: elements(), writes: 0, nextTutorQuestion() {},
    wanted: { mic: true }, manualTurns: true, talking: false, closingTurn: false, handoff: { active: false },
    sessionLanguage: () => "es", words, voiceAt: -Infinity, voiceSounds: false,
    write: (element: Control, text: string, language: string) => {
      state.writes += 1;
      element.textContent = text;
      element.lang = language;
    },
  };
  const { setTutorState } = runInNewContext(
    `${declaration(app, "STATE_KEYS")}\n${declaration(app, "MASCOT_STATE")}\n${declaration(app, "AWAY")}\n${functionsSource(app, ["setTutorState", "labelTalk"])}\n({ setTutorState })`,
    state,
  );
  return { state, setTutorState, line: state.$("tutor-state") };
}

test("the line under Aule's face says «Tu turno» only once Aule has the child's turn, and says a status once", () => {
  const yourTurn = words("state_your_turn", "es");
  const listening = words("state_listening", "es");
  assert.notEqual(yourTurn, listening);
  const { state, setTutorState, line } = tutorLine();
  setTutorState("listening");
  assert.equal(line.textContent, yourTurn);
  assert.equal(line.dataset.cue, "your_turn");
  // Held, in the tail after letting go, and while end_turn is on its way: not yet the child's turn again.
  for (const [name, value] of [["talking", true], ["closingTurn", true]] as const) {
    state[name] = value;
    setTutorState("listening");
    assert.equal(line.textContent, listening, name);
    assert.equal(line.dataset.cue, "listening");
    state[name] = false;
  }
  // With an open microphone it is always «Te escucho»; with none, Aule reads what is typed.
  state.manualTurns = false;
  setTutorState("listening");
  assert.equal(line.textContent, listening);
  state.wanted.mic = false;
  setTutorState("listening");
  assert.equal(line.textContent, words("state_ready_to_read", "es"));
  assert.equal(line.dataset.cue, "ready_to_read");
  assert.equal(state.$("mascot").getAttribute("state"), "idle");
  // A status that stays is not said again.
  const before = state.writes;
  setTutorState("listening");
  assert.equal(state.writes, before);
  // Under the sad face of an Aule that did not arrive the line says nothing, and is not live.
  setTutorState("missing");
  assert.equal(line.textContent, "");
  assert.equal(line.dataset.cue, undefined);
  assert.equal(line.getAttribute("aria-live"), "off");
  assert.equal(state.$("mascot").getAttribute("state"), "sad");
});

test("where the card is a scene, Aule strolls and what the student answers with glows on their turn, and the bar says where Aule is (D90)", () => {
  const { state, setTutorState } = tutorLine();
  const { $ } = state;
  const on = (id: string, name: string) => $(id).getAttribute(name) !== null;
  const shown = () => [on("tutor", "data-strolls"), on("talk", "data-turn"), on("type", "data-turn"), $("talk-label").textContent];
  const hold = words("talk_hold", "es");
  // Before it is here, and while it is away, the bar cannot be pressed: it says why.
  for (const [away, said] of [["waiting", "talk_coming"], ["initializing", "talk_coming"], ["reconnecting", "state_reconnecting"], ["left", "state_left"]] as const) {
    setTutorState(away);
    assert.deepEqual(shown(), [false, false, false, words(said, "es")], away);
  }
  setTutorState("speaking");
  assert.deepEqual(shown(), [false, false, false, hold]);
  setTutorState("thinking");
  assert.deepEqual(shown(), [true, false, false, hold]);
  setTutorState("listening");
  assert.deepEqual(shown(), [true, true, false, hold]);
  // Held, Aule stands and listens, and the glow gives way to the bar's own copper.
  state.talking = true;
  setTutorState("listening");
  assert.deepEqual(shown(), [false, false, false, words("talk_listening", "es")]);
  state.talking = false;
  // With a docent in, the bar is to talk with them, whatever state Aule left.
  state.handoff.active = true;
  setTutorState("left");
  assert.equal($("talk-label").textContent, hold);
  state.talking = true;
  setTutorState("left");
  assert.equal($("talk-label").textContent, words("teacher_listening", "es"));
  Object.assign(state, { talking: false, handoff: { active: false } });
  // By typing, the box is what glows.
  state.wanted.mic = false;
  setTutorState("listening");
  assert.deepEqual(shown(), [true, false, true, words("talk_off", "es")]);
});

test("one welcome gives way to the current hint, never covering a problem or restarting on resume", () => {
  const { state, line } = tutorLine();
  const timers: (() => void)[] = [];
  const page = {
    ...state, firstSession: false, tutorLate: false, room: {}, notices: cardNotices(), cardInfo: { show() {} },
    recoveryText: (key: string) => recoveryMessage(key, "es"),
    writeWords() {},
    setTimeout: (run: () => void) => timers.push(run),
  };
  const { showIntro, setTutorState } = runInNewContext(
    `${declaration(app, "STATE_KEYS")}\n${declaration(app, "MASCOT_STATE")}\n${declaration(app, "AWAY")}
     ${functionsSource(app, ["setTutorState", "labelTalk", "showIntro"])}
     ({ showIntro, setTutorState })`, page,
  );
  page.wanted.mic = false;
  showIntro(true);
  setTutorState("listening");
  assert.equal(line.textContent, recoveryMessage("started", "es"));
  assert.equal(line.getAttribute("aria-live"), "off");
  timers.shift()!();
  assert.equal(line.dataset.cue, "ready_to_read");
  assert.equal(line.textContent, words("state_ready_to_read", "es"));
  assert.equal(line.getAttribute("aria-live"), null);
  showIntro(false);
  assert.equal(timers.length, 0);
  assert.equal(line.dataset.cue, "ready_to_read");

  // A return belongs in the tutor's status, with the board still clear.
  showIntro("returned");
  setTutorState("listening");
  assert.equal(line.dataset.cue, "teacher_back");
  assert.equal(line.textContent, words("teacher_back", "es"));
  assert.notEqual(line.getAttribute("aria-live"), "off");
  timers.shift()!();
  assert.equal(line.dataset.cue, "ready_to_read");
  showIntro("returned");
  setTutorState("speaking");
  timers.shift()!();
  assert.equal(line.dataset.cue, "speaking");

  showIntro(true);
  setTutorState("reconnecting");
  timers.shift()!();
  assert.equal(line.dataset.cue, "reconnecting");
  showIntro(true);
  page.room = {};
  showIntro(true);
  timers.shift()!();
  assert.equal(line.dataset.cue, "started", "the old room's timeout cannot finish a new welcome");
  timers.shift()!();
  page.firstSession = true;
  showIntro(true);
  assert.equal(page.$("avatar-card").getAttribute("data-brief"), null);
  assert.equal(timers.length, 0);
});

// Regression: #672. Reserve drawing space only when there is something to draw.
test("the stage shows the camera, a drawing, a text exercise or the empty board (D30)", () => {
  let interrupted = 0;
  const state = { $: elements(), coaching: false, progressiveBoard: { interrupt: () => (interrupted += 1) }, writeOnce() {} };
  const { showStage } = runInNewContext(`${functionSource(app, "showStage")}\n({ showStage })`, state);
  const stage = state.$("stage");
  stage.dataset.shows = "face";
  state.$("photo-choose").hidden = true;
  state.$("card").hidden = true;
  for (const [camera, board, shows] of [[false, false, "face"], [false, true, "drawing"], [true, true, "camera"], [true, false, "camera"], [false, true, "drawing"]]) {
    state.$("camera-view").hidden = !camera;
    state.$("board").hidden = !board;
    showStage();
    assert.equal(stage.dataset.shows, shows, `${camera} ${board}`);
  }
  // The camera coming and going interrupts a drawing being told, once each way.
  assert.equal(interrupted, 2);
  // The ways to take a photo of the homework (D59) cover the board as the camera does.
  state.$("photo-choose").hidden = false;
  showStage();
  assert.equal(stage.dataset.shows, "choose");
  assert.equal(interrupted, 3);
  state.$("photo-choose").hidden = true;
  showStage();
  assert.equal(stage.dataset.shows, "drawing");
  state.$("board").hidden = true;
  state.$("card").hidden = false;
  showStage();
  assert.equal(stage.dataset.shows, "card", "no empty space above a text exercise");
});

test("when Aule does not arrive the title says so, «Intentar otra vez» shows, and Aule arriving brings the session's words back", () => {
  const document = { activeElement: null };
  const $ = elements(document);
  const states: string[] = [];
  // The words behind the card's (i), as showIntro last gave them (card-info.ts shows them: notices.test.ts).
  let behind: string[] = [];
  const state = {
    $, document, room: {}, tutorCame: false, tutorLate: false, firstSession: false, notices: cardNotices(),
    cardInfo: {
      show: (lines: readonly string[]) => {
        behind = [...lines];
      },
    },
    setTutorState: (tile: string) => states.push(tile),
    write: (element: Control, text: string) => {
      element.textContent = text;
    },
    writeWords: (element: Control, key: string) => {
      element.textContent = words(key, "es");
    },
    words, sessionLanguage: () => "es",
    recoveryText: (key: string) => recoveryMessage(key, "es"),
    hideKeepingFocus: (button: Control) => {
      button.hidden = true;
    },
    showCamera() {}, showTalk() {},
  };
  const { tutorMissing, tutorArrived, showIntro } = runInNewContext(
    `${functionsSource(app, ["tutorMissing", "showIntro", "tutorArrived"])}\n({ tutorMissing, tutorArrived, showIntro })`,
    state,
  );
  const title = $("session-title");
  $("retry-session").hidden = true;
  $("clock").hidden = true;
  title.focus();
  title.log.length = 0;
  tutorMissing();
  assert.deepEqual(states, ["missing"]);
  assert.equal(title.textContent, recoveryMessage("missing_title", "es"));
  assert.equal($("session-intro").textContent, recoveryMessage("tutor_missing", "es"));
  assert.deepEqual(behind, []);
  assert.equal($("retry-session").hidden, false);
  assert.deepEqual(title.log, ["blur", "focus"], "a screen reader on the title hears the new one");
  // The card's title is its first thing to read while Aule has not arrived (the style sheet's data-late).
  assert.equal($("avatar-card").getAttribute("data-late"), "");
  tutorArrived();
  assert.equal(state.tutorLate, false);
  assert.equal($("avatar-card").getAttribute("data-late"), null);
  assert.equal($("clock").hidden, false);
  assert.equal($("retry-session").hidden, true);
  assert.equal(title.textContent, recoveryMessage("started", "es"));
  // The card's line said only that Aule did not arrive; a session that is no first run has no words about Aule.
  assert.equal($("session-intro").textContent, "");
  assert.deepEqual(behind, []);
  // Once Aule is in, nothing says it did not arrive.
  tutorMissing();
  assert.deepEqual(states, ["missing"]);
  // On a first run A16's words, and the line for the parent, come with Aule; never with the sad face.
  Object.assign(state, { tutorCame: false, firstSession: true });
  tutorMissing();
  assert.deepEqual(behind, []);
  tutorArrived();
  assert.equal(title.textContent, words("intro_title", "es"));
  // They are behind the card's (i), and in no paragraph of the card (D84).
  assert.deepEqual(behind, [words("intro_line", "es"), words("intro_parent", "es")]);
  assert.equal($("session-intro").textContent, "");
  // The standing notices Aule says take their place as they come, the card's own two giving way whole (D83).
  const who = "Invented notice: I am an artificial intelligence.", may = "Made-up notice: you can say «a made-up word».";
  state.notices.told(who);
  showIntro();
  assert.deepEqual(behind, [who]);
  state.notices.told(may);
  showIntro();
  assert.deepEqual(behind, [who, may]);
  assert.equal($("session-intro").textContent, "");
  assert.equal(title.textContent, words("intro_title", "es"));
  // In a session that is no first run there are none until Aule says one.
  state.notices.clear();
  state.firstSession = false;
  showIntro();
  assert.deepEqual(behind, []);
  state.notices.told(who);
  showIntro();
  assert.deepEqual(behind, [who]);
  assert.equal(title.textContent, recoveryMessage("started", "es"));
});

test("a session Aule never came to ends saying so, and «Intentar otra vez» closes the attempt quietly and goes back to A05", () => {
  const said: string[] = [];
  const goodbyes: string[] = [];
  const asked: string[] = [];
  const state = {
    $: elements(), sessionId: null, tutorCame: false, tutorLate: false, room: null,
    // As teardown() does: leaving forgets that Aule came.
    leave: (line: string) => { said.push(line); state.tutorCame = false; },
    endedMessage, sessionRequest: () => ({ language: "es" }),
    recoveryText: (key: string) => recoveryMessage(key, "es"),
    sessionAction: async (action: string, body: Recovery) => asked.push(`${action} ${body.session_id}`),
    tellEnded() {},
    teardown: (options?: { quiet?: boolean }) => {
      asked.push(`teardown quiet=${options?.quiet === true}`);
      return true;
    },
    back: () => asked.push("back"),
    ending: null, sessionLanguage: () => "es",
    sayGoodbye: (language: string) => { goodbyes.push(language); },
  };
  const { finishSession } = runInNewContext(
    `${functionSource(app, "finishSession")}\n${statementSource(app, '$("retry-session").addEventListener("click"')}\n({ finishSession })`,
    state,
  );
  finishSession();
  state.tutorCame = true;
  finishSession();
  assert.deepEqual(said, [recoveryMessage("no_tutor", "es"), endedMessage("child_ended", "es")]);
  assert.deepEqual(goodbyes, ["es"], "only the session Aule came to has its farewell");
  // The retry: no goodbye for an attempt Aule never came to, and the platform is asked to close it.
  Object.assign(state, { tutorCame: false, sessionId: "attempt" });
  state.$("retry-session").listeners.click();
  assert.deepEqual(asked, ["teardown quiet=true", "end attempt", "back"]);
  assert.ok(state.ending, "a new session waits for that close");
  // Once Aule is in, the button does nothing.
  asked.length = 0;
  state.tutorCame = true;
  state.$("retry-session").listeners.click();
  assert.deepEqual(asked, []);
  // Unless it stopped answering (reply-watch.ts).
  state.tutorLate = true;
  state.$("retry-session").listeners.click();
  assert.deepEqual(asked, ["teardown quiet=true", "end attempt", "back"]);
});

test("the talk coach waits for a working connection, a ready tutor, held turns, microphone and a free notice", () => {
  const state = {
    $: elements(), manualTurns: true, tutorReady: true, wanted: { mic: true }, aiming: false,
    coachHint: null as string | null, coaching: true, connectionLost: false, message: { hidden: true }, words, sessionLanguage: () => "es",
    write: (element: Control, text: string) => {
      element.textContent = text;
    },
  };
  const { showCoach } = runInNewContext(`${functionSource(app, "showCoach")}\n({ showCoach })`, state);
  const coach = words("coach", "es");
  assert.notEqual(coach, "");
  state.$("stage").dataset.shows = "face";
  state.$("card").hidden = state.$("homework-review").hidden = true;
  showCoach();
  assert.equal(state.$("talk-coach").textContent, coach);
  for (const [name, quiet] of [["manualTurns", false], ["tutorReady", false], ["aiming", true], ["connectionLost", true]] as const) {
    state[name] = quiet;
    showCoach();
    assert.equal(state.$("talk-coach").textContent, "", name);
    state[name] = !quiet;
  }
  state.wanted.mic = false;
  showCoach();
  assert.equal(state.$("talk-coach").textContent, "", "microphone off");
  state.wanted.mic = true;
  state.message.hidden = false;
  showCoach();
  assert.equal(state.$("talk-coach").textContent, "", "a session message has priority");
  state.message.hidden = true;
  showCoach();
  assert.equal(state.$("talk-coach").textContent, coach);
  for (const id of ["card", "homework-review"]) {
    state.$(id).hidden = false;
    showCoach();
    assert.equal(state.$("talk-coach").textContent, "", id);
    state.$(id).hidden = true;
  }
  state.$("stage").dataset.shows = "drawing";
  showCoach();
  assert.equal(state.$("talk-coach").textContent, "", "the first tip leaves the drawing clear");
  state.coachHint = "coach_tap";
  showCoach();
  assert.equal(state.$("talk-coach").textContent, words("coach_tap", "es"));
  state.$("camera-aim").textContent = "La cámara se apagó.";
  showCoach();
  assert.equal(state.$("talk-coach").textContent, "");
});

// A family can read the app in English and have sessions in Spanish: the exercise card's own
// labels showed «Your answer» and «How did you work it out?» in a Spanish session (AUL-9).
test("the answer form's labels follow the session's language, whatever the interface's", () => {
  const form = html.slice(html.indexOf('<form id="answer"'), html.indexOf("</form>", html.indexOf('<form id="answer"')));
  const keys = [...form.matchAll(/data-i18n="([^"]+)"/g)].map(([, key]) => key);
  assert.deepEqual(keys, ["session.answer", "session.explanation", "session.answer_send", "session.answer_also"]);
  for (const language of ["es", "en"]) {
    const $ = elements();
    // As language.js left them for an interface in the other language.
    const labels = keys.map((key) => ({ dataset: { i18n: key }, textContent: wordsIn(language === "es" ? "en" : "es", key), lang: "" }));
    $("answer").querySelectorAll = (selector) => (selector === "[data-i18n]" ? labels : []);
    const state = { $, words, wordsIn, languageOf, following: true, sessionLanguage: () => language };
    const { sessionWords } = runInNewContext(`${functionsSource(app, ["write", "writeWords", "sessionWords"])}\n({ sessionWords })`, state);
    sessionWords();
    assert.deepEqual(labels.map((label) => label.textContent), keys.map((key) => wordsIn(language, key)), language);
    assert.ok(labels.every((label) => label.lang === language), language);
  }
  assert.equal(wordsIn("es", "session.answer"), "Tu respuesta");
  assert.equal(wordsIn("es", "session.explanation"), "¿Cómo lo pensaste?");
});

test("Space holds to talk on the talk button and on the camera's buttons, and never presses them", () => {
  // A child who talks with Space presses it wherever the focus is: on «Mostrar mi tarea», «Listo»
  // or «Cancelar» it would open the camera or send a picture (the review of 24 Nov). Enter still
  // presses them; Space on any other control (and in a field) is that control's.
  const key = (id: string, tagName = "BUTTON", repeat = false) => ({
    code: "Space", repeat, target: { tagName, id }, prevented: false,
    preventDefault() {
      this.prevented = true;
    },
  });
  type KeyboardHandler = (event: ReturnType<typeof key>) => void;
  const listeners: Record<string, KeyboardHandler> = {};
  const turns = { started: 0, stopped: 0 };
  const state = {
    ...noTeacher,
    document: { addEventListener: (type: string, handler: KeyboardHandler) => (listeners[type] = handler) },
    manualTurns: true, talking: false, current: () => "session",
    startTalking: () => (turns.started += 1),
    stopTalking: () => (turns.stopped += 1),
  };
  const { typing } = runInNewContext(
    [
      declaration(app, "SPACE_TALKS"),
      declaration(app, "typing"),
      declaration(app, "spaceTalks"),
      statementSource(app, 'document.addEventListener("keydown"'),
      statementSource(app, 'document.addEventListener("keyup"'),
      "({ typing })",
    ].join("\n"),
    state,
  );
  for (const id of ["talk", "cam", "cam-send", "cam-cancel"]) assert.equal(typing({ tagName: "BUTTON", id }), false, id);
  for (const [tagName, id] of [["BUTTON", "end"], ["BUTTON", "answer-send"], ["INPUT", "typed"], ["TEXTAREA", "explanation-text"], ["SELECT", ""]]) {
    assert.equal(typing({ tagName, id }), true, `${tagName}#${id}`);
  }
  assert.equal(typing({ tagName: "P", id: "camera-aim" }), false);
  // On an answer to tap, or «Listo» under several, Space talks too (D44).
  assert.equal(typing({ tagName: "BUTTON", id: "", closest: (selector: string) => (selector === ".choices" ? {} : null) }), false);
  // And on «Reportar» under a line of Aule's, and the reasons it opens: Space never reports (D57).
  assert.equal(typing({ tagName: "BUTTON", id: "", closest: (selector: string) => (selector === ".report-line" ? {} : null) }), false);
  assert.equal(typing({ tagName: "BUTTON", id: "end", closest: () => null }), true);

  // Held on «Listo», the key repeats: every keydown is stopped (no scroll, no press), the turn starts once,
  // and its keyup is stopped too, so the button is never clicked.
  const first = key("cam-send");
  listeners.keydown(first);
  const again = key("cam-send", "BUTTON", true);
  listeners.keydown(again);
  assert.ok(first.prevented && again.prevented);
  assert.equal(turns.started, 1);
  state.talking = true;
  const up = key("cam-send");
  listeners.keyup(up);
  assert.ok(up.prevented);
  assert.equal(turns.stopped, 1);
  // Space on «Terminar», in a field, before the session or with an open microphone is left alone.
  state.talking = false;
  for (const [event, setup] of [[key("end"), {}], [key("typed", "INPUT"), {}], [key("talk"), { current: () => "a05" }], [key("talk"), { manualTurns: false }]] as const) {
    const saved = { current: state.current, manualTurns: state.manualTurns };
    Object.assign(state, setup);
    listeners.keydown(event);
    assert.equal(event.prevented, false, event.target.id);
    Object.assign(state, saved);
  }
  assert.equal(turns.started, 1);
});

test("where the session scrolls, a new exercise comes into sight unless the student is writing, and the conversation follows until the student goes up", () => {
  const $ = elements();
  const clock = { now: 0 };
  const boxes = [{ scrollTop: 300 }, { scrollTop: 120 }];
  let reveals = 0;
  const state = {
    $, following: true, wentUpAt: -Infinity, touchedAt: 0, holdingBar: false,
    boardDock: { reveal() { reveals += 1; } },
    performance: { now: () => clock.now },
    window: { addEventListener() {} },
    document: { activeElement: null as { tagName: string; value: string } | null, querySelectorAll: () => boxes },
    choicesNow: null as { open: boolean; item: { scrollIntoView(): void } } | null, frames: [] as (() => void)[],
    requestAnimationFrame: (frame: () => void) => state.frames.push(frame),
  };
  const { showChoices, showFromTheTop }: { showChoices(): void; showFromTheTop(): void } = runInNewContext(
    [
      declaration(app, "writing"),
      functionSource(app, "showFromTheTop"),
      functionSource(app, "showChoices"),
      declaration(app, "WENT_UP_MS"),
      declaration(app, "UP_KEYS"),
      statementSource(app, "const wentUp = "),
      ...["wheel", "touchstart", "touchmove", "keydown", "pointerdown", "scroll"].map((type) => statementSource(app, `$("transcript").addEventListener("${type}"`)),
      "({ showChoices, showFromTheTop })",
    ].join("\n"),
    state,
  );
  // Answers to tap come into sight once the conversation is at its end, not while the student writes,
  // and only those that can still be tapped when the frame comes.
  const shown: boolean[] = [];
  const offer = (open = true) => ({ open, item: { scrollIntoView: () => shown.push(open) } });
  const frames = () => state.frames.splice(0).forEach((frame) => frame());
  state.document.activeElement = { tagName: "INPUT", value: "3/4" };
  state.choicesNow = offer();
  showChoices();
  frames();
  assert.equal(shown.length, 0, "not while the student is writing");
  state.document.activeElement = null;
  state.following = false;
  showChoices();
  frames();
  assert.equal(shown.length, 0, "not while the student reads something earlier");
  state.following = true;
  showChoices();
  state.choicesNow = offer();
  frames();
  assert.equal(shown.length, 0, "not answers that another offer replaced before the frame");
  showChoices();
  frames();
  assert.equal(shown.length, 1);
  state.choicesNow = offer(false);
  showChoices();
  frames();
  assert.equal(shown.length, 1, "not answers already closed");
  // A new exercise: what scrolls goes back to its top, never while a box has words half written in it.
  state.document.activeElement = { tagName: "TEXTAREA", value: "porque 3/4" };
  showFromTheTop();
  assert.deepEqual(boxes.map((box) => box.scrollTop), [300, 120]);
  assert.equal(reveals, 0);
  state.document.activeElement = { tagName: "TEXTAREA", value: "" };
  showFromTheTop();
  assert.deepEqual(boxes.map((box) => box.scrollTop), [0, 0]);
  assert.equal(reveals, 1);

  const list = $("transcript");
  const on = list.listeners;
  const scrollTo = (fromEnd: number) => {
    Object.assign(list, { scrollHeight: 1000, clientHeight: 200, scrollTop: 800 - fromEnd });
    on.scroll();
  };
  // Words that arrive leave the list short of its end: that is no reason to stop following.
  scrollTo(300);
  assert.equal(state.following, true);
  assert.equal($("chat-latest").hidden, true);
  // Each way of going up stops it, for a moment; back at the end it follows again.
  const ways = [
    () => on.wheel({ deltaY: -40 }),
    () => on.keydown({ key: "PageUp" }),
    () => {
      on.touchstart({ touches: [{ clientY: 100 }] });
      on.touchmove({ touches: [{ clientY: 120 }] });
    },
    () => on.pointerdown({ target: list, currentTarget: list }),
  ];
  for (const goUp of ways) {
    clock.now += 5000;
    goUp();
    scrollTo(300);
    assert.equal(state.following, false);
    assert.equal($("chat-latest").hidden, false);
    state.holdingBar = false;
    scrollTo(10);
    assert.equal(state.following, true);
  }
  // A tap on a line or a button in the list is not its scroll bar, and a wheel turned down is not going up.
  clock.now += 5000;
  on.pointerdown({ target: {}, currentTarget: list });
  on.wheel({ deltaY: 40 });
  scrollTo(300);
  assert.equal(state.following, true);
});

test("words of session-messages.js and first-steps.js are marked with the language they are in where they are written (WCAG 3.1.2)", () => {
  const $ = elements();
  type End = ReturnType<typeof farewell.get>;
  type Message = { tag: string; textContent: string; lang: string };
  const message = {
    hidden: true, textContent: "", dataset: {}, child: null as Message | null,
    replaceChildren(child: Message) {
      this.child = child;
    },
  };
  const state = {
    end: null as End | null,
    farewell: { initial: farewell.initial, set: (next: End) => { state.end = next; } },
    $, message, manualTurns: false, ended: null, sessionLanguage: () => "es", languageOf, words,
    recoveryText: recoveryMessage,
    document: { createElement: (tag: string) => ({ tag, textContent: "", lang: "" }) },
  };
  const { write, showMessage, tellEnded } = runInNewContext(
    `${functionsSource(app, ["write", "writeWords", "showMessage", "tellEnded"])}\n({ write, showMessage, tellEnded })`,
    state,
  );
  write($("ended-title"), "Session over", "en");
  assert.equal($("ended-title").lang, languageOf("en"));
  write($("ended-title"), "Terminó");
  assert.equal($("ended-title").lang, languageOf("es"), "the session's language when none is said");
  // The end screen's title, line and button in one language: the platform's for the session.
  tellEnded("Session over", "You ended it.", { language: "en", resumable: true });
  assert.ok(state.end);
  assert.equal(state.end.language, "en");
  assert.equal(state.end.action, recoveryMessage("resume", "en"));
  // On the shared message line, in a span of their own; the adult's line under a camera's problem goes with it.
  $("session-help").textContent = "Pide ayuda a un adulto.";
  showMessage("Aule is full right now.", "error", "en");
  assert.ok(message.child);
  assert.equal(message.child.textContent, "Aule is full right now.");
  assert.equal(message.child.lang, languageOf("en"));
  assert.equal(message.hidden, false);
  assert.equal($("session-help").textContent, "");
  showMessage("");
  assert.equal(message.hidden, true);
});

test("A05's status line is never hidden, only empty, so a screen reader hears the open session as it is drawn", () => {
  const $ = elements();
  const state = {
    $, recoverable: null, readdress() {}, lobbyStep: "ready", returning: false, releaseLobbyTalk() {},
    // As app.ts's: A05 on its last step in place (D61).
    toLobbyReady() {
      state.lobbyStep = "ready";
    },
    write: (element: Control, text: string) => {
      element.textContent = text;
    },
    writeWords: (element: Control, key: string) => {
      element.textContent = words(key, "es");
    },
    recoveryText: (key: string) => recoveryMessage(key, "es"),
  };
  const { showRecoverable } = runInNewContext(
    `${declaration(app, "STEP_TITLES")}\n${functionsSource(app, ["showLobbyStep", "showRecoverable"])}\n({ showRecoverable })`, state,
  );
  showRecoverable({ session_id: "open" });
  assert.equal($("recovery-note").textContent, recoveryMessage("available", "es"));
  assert.equal($("recovery-note").hidden, false);
  assert.equal($("a05-title").textContent, recoveryMessage("resume_title", "es"));
  assert.deepEqual([$("join").hidden, $("resume").hidden, $("restart").hidden], [true, false, false]);
  showRecoverable(null);
  assert.equal($("recovery-note").textContent, "");
  assert.equal($("recovery-note").hidden, false);
  assert.equal(state.recoverable, null);
  assert.equal($("a05-title").textContent, words("ready_title", "es"));
  assert.deepEqual([$("join").hidden, $("resume").hidden, $("restart").hidden], [false, true, true]);
  // The open session is the last step's, and A05 goes straight there from an earlier one (D61).
  state.lobbyStep = "pet";
  showRecoverable({ session_id: "open" });
  assert.equal(state.lobbyStep, "ready");
  assert.equal($("a05-title").textContent, recoveryMessage("resume_title", "es"));
  assert.deepEqual([$("join").hidden, $("resume").hidden, $("restart").hidden, $("lobby-next").hidden], [true, false, false, true]);
  assert.deepEqual([$("pets").hidden, $("lobby-check").hidden], [true, true]);
});

// Regressions from #547 and #676. A late failure belongs to the room that sent the words.
test("a late chat failure leaves the next room's draft and send button alone", async () => {
  const $ = elements();
  const messages: string[] = [];
  const state = {
    ...noTeacher,
    $, room: { localParticipant: { sendText: async () => { throw new Error("disconnected"); } } },
    CHAT_TOPIC: "lk.chat", choicesNow: null, boardQuestion: null, progressiveBoard: null,
    words, sessionLanguage: () => "es", showMessage: (text: string) => messages.push(text),
  };
  const sendDraft = runInNewContext(`${functionsSource(app, ["sendTyped", "sendDraft"])}\nsendDraft`, state);
  const sent = sendDraft("once");
  assert.equal($("type-send").disabled, true);
  state.room = { ...state.room };
  assert.equal(await sent, false);
  assert.equal($("type-send").disabled, true);
  assert.deepEqual(messages, []);
});

test("an exercise submits only once and a late failure cannot interrupt another session", async () => {
  const $ = elements();
  const messages: string[] = [];
  let attempts = 0;
  const state = {
    ...noTeacher,
    $, sessionId: "first", cardWaiting: false, cardOnScreen: { asks_answer: true }, progressiveBoard: null,
    engineCall: async () => { attempts++; throw new Error("offline"); },
    wordsIn, sessionLanguage: () => "es", showMessage: (text: string) => messages.push(text),
  };
  runInNewContext(statementSource(app, '$("answer").addEventListener("submit"'), state);
  $("answer-text").value = "3/8";
  const submit = $("answer").listeners.submit as unknown as (event: { preventDefault(): void }) => Promise<void>;
  const first = submit({ preventDefault() {} });
  const again = submit({ preventDefault() {} });
  assert.equal(attempts, 1);
  state.sessionId = "second";
  await Promise.all([first, again]);
  assert.equal($("answer-send").disabled, true);
  assert.deepEqual(messages, [""]);
});

// --- Forgetting -------------------------------------------------------------------------------

test("a session's words go with it: the conversation, the card and every field of the session are emptied", () => {
  const $ = elements();
  const state = {
    $, boardFocus: { close() {} }, boardHistory: { reset() {} }, updateBoardPlayback() {}, clearBoardPrint() {},
    boardQuestion: null, answeredChatOffer: {}, choicesNow: {}, choicesDrawn: "drawn", stepChoices: {},
    lines: new Set(["a line"]), heldLines: ["held"],
    // What the student answered on the board goes too (board-answer.ts).
    answered: [] as (Visual | null)[], boardAnswers: { drawn: (visual: Visual | null) => state.answered.push(visual) },
    // And what Aule's card had behind its (i) (card-info.ts): the notices of this session.
    behind: [["a notice"]] as (readonly string[])[], cardInfo: { show: (lines: readonly string[]) => state.behind.push(lines) },
  };
  // Every field the session has, from the page itself: one added later is held to this too.
  const session = html.slice(html.indexOf('data-screen="session"'), html.indexOf('data-screen="session-end"'));
  const fields = [...session.matchAll(/<(?:input|textarea)\b[^>]*\bid="([^"]+)"/g)].map(([, id]) => id);
  assert.ok(fields.includes("typed") && fields.includes("upload-file"));
  for (const id of fields) $(id).value = "words of the session";
  $("type-send").disabled = $("answer-send").disabled = true;
  $("board-width").min = "1";
  for (const id of ["card-title", "card-statement", "card-help"]) $(id).textContent = "an exercise";
  const { forgetWords } = runInNewContext(`${functionSource(app, "forgetWords")}\n({ forgetWords })`, state);
  forgetWords();
  assert.equal($("type-send").disabled, false);
  assert.equal($("answer-send").disabled, false);
  for (const id of fields) assert.ok(["", $(id).min].includes($(id).value), `#${id} is emptied`);
  for (const id of ["card-title", "card-statement", "card-help"]) assert.equal($(id).textContent, "", id);
  for (const id of ["transcript", "route"]) assert.equal($(id).cleared, 1, id);
  assert.equal(state.lines.size, 0);
  // The emptied list is made in the script's own realm: compared by its length.
  assert.equal(state.heldLines.length, 0);
  assert.equal(state.choicesNow, null);
  assert.deepEqual(state.answered, [null]);
  assert.equal(state.behind.length, 2);
  assert.equal(state.behind[1].length, 0, "no words stay behind the card's (i)");
});

test("signing out forgets the session's words, and staying signed in does not", () => {
  let listener: ((account: Account) => void) | undefined;
  let forgot = 0;
  const state = { farewell: { set() {}, initial: {} }, onAccount: (handler: (account: Account) => void) => (listener = handler), forgetWords: () => (forgot += 1), ended: {}, recoverable: {} };
  runInNewContext(statementSource(app, "onAccount((account) =>"), state);
  assert.ok(listener);
  listener({ signed_in: true });
  assert.equal(forgot, 0);
  listener({ signed_in: false });
  assert.equal(forgot, 1);
  assert.equal(state.recoverable, null, "and the session A05 offered to carry on");
});

// --- The family's home ------------------------------------------------------------------------

test("the home reads the family's account again each time it shows: a closed sign-in goes to the entry, a failed read keeps what is drawn", async () => {
  const run = (latest: Account | Error, { screen = "home", drawn = { signed_in: true, name: "Ana", students: [] } }: { screen?: string; drawn?: Account } = {}) => {
    const events: string[] = [];
    let account = drawn;
    const state = {
      homeVisit: 1,
      call: async () => {
        if (latest instanceof Error) throw latest;
        return latest;
      },
      current: () => screen,
      getAccount: () => account,
      setAccount: (next: Account) => {
        account = next;
        events.push("set");
      },
      landing: () => "p01",
      go: (to: string, options: { message: string }) => events.push(`go ${to} ${options.message}`),
      sessionClosed: () => "closed",
    };
    const { readAgain }: { readAgain(): Promise<boolean> } = runInNewContext(`${functionSource(home, "readAgain")}\n({ readAgain })`, state);
    return readAgain().then((stays) => [stays, events]);
  };
  assert.deepEqual(await run(new Error("offline")), [true, []]);
  assert.deepEqual(await run(new Error("offline"), { screen: "a04" }), [false, []]);
  assert.deepEqual(await run({ signed_in: false }), [false, ["set", "go p01 closed"]]);
  assert.deepEqual(await run({ signed_in: true, name: "Ana", students: [{ id: "s", name: "Example A" }] }), [true, ["set"]]);
  assert.deepEqual(await run({ signed_in: true }, { screen: "a05" }), [false, []]);
});

// Regression: #671. Going away and back meant the screen was "home" again even though
// an older visit's account and session checks still belonged to a different family.
test("late account, sign-out and recovery responses cannot change a newer visit to home", async () => {
  for (const old of [{ signed_in: false }, { signed_in: true, students: [] }, new Error("offline")]) {
    const events: string[] = [];
    const reply = Promise.withResolvers<void>();
    const state = {
      homeVisit: 1, studyChoice: 0, resumable: null as string | null, opened: "old-link", askedAtLoad: null, found: null,
      getAccount: () => ({ signed_in: true, name: "New" }), current: () => "home",
      call: async (path: string) => {
        await reply.promise;
        if (path === "api/session/recovery") return { available: true, session_id: "old-link", student_id: "old" };
        if (old instanceof Error) throw old;
        return old;
      },
      landing: () => "p01", sessionClosed: () => "closed", setAccount: () => events.push("set"),
      study: () => events.push("study"), readdress: () => events.push("address"), go: () => events.push("go"),
    };
    const actions: { readAgain(): Promise<boolean>; findResumable(): Promise<void> } = runInNewContext(
      functionSource(home, "readAgain") + "\n" + functionSource(home, "findResumable") + "\n({ readAgain, findResumable })", state,
    );
    const refresh = actions.readAgain();
    const recovery = actions.findResumable();
    state.homeVisit += 2;
    state.opened = "new-link";
    state.resumable = "next";
    reply.resolve();
    await recovery;
    assert.equal(await refresh, false);
    assert.equal(state.opened, "new-link");
    assert.equal(state.resumable, "next");
    assert.equal(state.found, null);
    assert.deepEqual(events, []);
  }
});

test("a tile on A04 («No lo sé» among them) is an answer, and a platform that keeps no subjects asks nothing (D22)", () => {
  const state = { kind: undefined as string | null | undefined, subjectsKept: (): string[] | null => ["matematica"] };
  const { purposeAsked } = runInNewContext(`${functionSource(home, "purposeAsked")}\n({ purposeAsked })`, state);
  assert.equal(purposeAsked(), false);
  for (const kind of ["homework", "unknown", null]) {
    state.kind = kind;
    assert.equal(purposeAsked(), true, String(kind));
  }
  state.kind = undefined;
  state.subjectsKept = () => null;
  assert.equal(purposeAsked(), true);
});

test("a first run is a session started straight after making a child, or a trial with no session yet", () => {
  const state = { confirmed: false, request: null as { experiment?: string } | null, getAccount: (): { plan: Plan | null } => ({ plan: null }) };
  const { firstRun } = runInNewContext(`${functionSource(home, "firstRun")}\n({ firstRun })`, state);
  assert.equal(firstRun(), false);
  state.getAccount = () => ({ plan: { plan: "trial" } });
  assert.equal(firstRun(), true);
  // Under the closed beta the trial runs from the family's acceptance: a date, and no session yet.
  state.getAccount = () => ({ plan: { plan: "trial", ends_at: "2027-01-03T00:00:00Z", used: 0 } });
  assert.equal(firstRun(), true);
  state.getAccount = () => ({ plan: { plan: "trial", ends_at: "2027-01-03T00:00:00Z", used: 1 } });
  assert.equal(firstRun(), false);
  state.confirmed = true;
  assert.equal(firstRun(), true);
  // A first run's words promise the family a summary, and an experiment writes none.
  state.request = { experiment: "teach" };
  assert.equal(firstRun(), false);
});

// --- The entry ------------------------------------------------------------------------------

test("a control reached by Tab is scrolled clear of the cookie notice: the room it takes is measured, its inset included", () => {
  const clear = numberConstant(signin, "NOTICE_CLEAR_PX");
  assert.ok(clear >= 5 && clear < 24, "clear of a 3 px ring 2 px out, and under the footer's 24 px");
  const set: [string, string][] = [];
  const notice = { hidden: false, offsetHeight: 50, getBoundingClientRect: () => ({ height: 50.4 }) };
  const state = {
    $: () => notice, NOTICE_CLEAR_PX: clear,
    getComputedStyle: () => ({ bottom: "16px" }),
    document: { documentElement: { style: { setProperty: (name: string, value: string) => set.push([name, value]) } } },
  };
  const { noticeRoom } = runInNewContext(`${functionSource(signin, "noticeRoom")}\n({ noticeRoom })`, state);
  noticeRoom();
  assert.deepEqual(set.pop(), ["--notice-room", `${66 + clear}px`]);
  // The phone's bar sits on the edge: only its height.
  state.getComputedStyle = () => ({ bottom: "0px" });
  noticeRoom();
  assert.deepEqual(set.pop(), ["--notice-room", `${50 + clear}px`]);
  notice.hidden = true;
  noticeRoom();
  assert.deepEqual(set.pop(), ["--notice-room", "0px"]);
  // Not drawn on a student's screen: the room kept for paper stays as it was.
  Object.assign(notice, { hidden: false, offsetHeight: 0 });
  noticeRoom();
  assert.equal(set.length, 0);
});
