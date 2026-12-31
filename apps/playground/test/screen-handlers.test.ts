// The screens' own handlers, run: A05 asking for the microphone again, a quiet
// end, a first session straight after making a child, and the interview. The name form runs in
// browser/child-name.spec.ts.
// The tests take app.js's and home.js's handlers by name and run onboarding.js whole,
// with its imports as stand-ins. Each element remembers its listeners, so a test
// presses, submits and types as a person would and looks at what came of it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { consent } from "../web/src/consent.ts";
import { store } from "../web/src/store.ts";
import { noTeacher, functionSource, functionsSource, pageScript, statementSource, withoutImports } from "./support/page-code.ts";
import { FAMILY_ANSWERS } from "../web/src/contracts/family-words.ts";
import { beginInterview, finishInterview, interview } from "../web/src/interview.ts";
import { canStart } from "../web/src/steps.ts";
import { t } from "../web/src/i18n.ts";

const app = await pageScript("app.ts");
const home = await pageScript("home.ts");
const onboarding = await pageScript("onboarding.ts");

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** An element that keeps its listeners and can be pressed, submitted or typed into. */
function element(id: string) {
  type Listener = (event: { target: unknown; preventDefault(): void }) => unknown;
  const attributes = new Map<string, string>();
  return {
    id, hidden: false, disabled: false, checked: false, value: "", textContent: "", type: "", name: "", className: "",
    selectedIndex: 0, options: [{}], children: [] as unknown[], dataset: {} as Record<string, string>, listeners: {} as Record<string, Listener[]>, clicks: 0, focused: 0,
    setAttribute: (key: string, value: string) => attributes.set(key, String(value)),
    getAttribute: (key: string) => attributes.get(key) ?? null,
    addEventListener(type: string, handler: Listener) {
      (this.listeners[type] ??= []).push(handler);
    },
    /** Every listener for `type`, with an event that can be prevented; resolves once async ones are done. */
    fire(type: string, event: { target?: unknown } = {}) {
      const prevented = { done: false };
      const results = (this.listeners[type] ?? []).map((handler) =>
        handler({ target: this, preventDefault: () => (prevented.done = true), ...event }),
      );
      return Object.assign(Promise.all(results), { prevented });
    },
    click() {
      this.clicks += 1;
      return this.fire("click");
    },
    focus() {
      this.focused += 1;
    },
    replaceChildren(...children: unknown[]) {
      this.children = children;
    },
    append(...children: unknown[]) {
      this.children.push(...children);
    },
  };
}

/** Elements by id, made as they are asked for. */
function page() {
  const made = new Map<string, ReturnType<typeof element>>();
  const $ = (id: string) => {
    if (!made.has(id)) made.set(id, element(id));
    return made.get(id)!;
  };
  return $;
}

// --- A05 asks for the microphone again --------------------------------------------------------

/** askAgain and its three ways in, from app.js: «Intentar otra vez», the tab coming back, the permission granted. */
function lobby(options: { permissions?: { query(): never | Promise<never> } } = {}) {
  const $ = page();
  const document = {
    visibilityState: "visible",
    listeners: {} as Record<string, () => void>,
    addEventListener(type: string, handler: () => void) { this.listeners[type] = handler; },
  };
  let status: {
    state: PermissionState; listeners: (() => void)[];
    addEventListener(type: string, handler: () => void): void;
  } | null = null;
  const navigator = {
    permissions: Object.hasOwn(options, "permissions") ? options.permissions : {
      query: async ({ name }: { name: string }) => {
        assert.equal(name, "microphone");
        status = { state: "prompt", listeners: [], addEventListener(type, handler) { if (type === "change") this.listeners.push(handler); } };
        return status;
      },
    },
  };
  const state = {
    $, document, navigator, asked: 0, screen: "a05", lobbyStep: "mic", suspended: 0,
    current: () => state.screen,
    wanted: { mic: true }, joiningLobby: false, micTrouble: "mic_busy" as string | null,
    progressiveBoard: { suspend: () => (state.suspended += 1) },
    askMicrophone: () => (state.asked += 1),
  };
  runInNewContext(
    [
      functionSource(app, "askAgain"),
      statementSource(app, 'document.addEventListener("visibilitychange"'),
      statementSource(app, "try {", "status.addEventListener"),
      statementSource(app, '$("mic-retry").addEventListener("click"'),
    ].join("\n"),
    state,
  );
  return { state, $, document, status: () => status };
}

test("«Intentar otra vez» asks for the microphone again", async () => {
  const { state, $ } = lobby();
  await $("mic-retry").click();
  assert.equal(state.asked, 1);
});

test("coming back to the tab asks again only on A05, for a microphone wanted and in trouble, and not while a session opens", () => {
  type Lobby = ReturnType<typeof lobby>;
  const back = (change: (state: Lobby["state"], document: Lobby["document"]) => void) => {
    const { state, document } = lobby();
    change(state, document);
    document.listeners.visibilitychange();
    return state;
  };
  assert.equal(back(() => {}).asked, 1);
  assert.equal(back((state) => (state.lobbyStep = "pet")).asked, 0);
  assert.equal(back((state) => (state.micTrouble = "mic_blocked")).asked, 0, "a tab switch must not repeat a denial");
  assert.equal(back(() => {}).suspended, 1, "the board's progress waits while the tab is away");
  assert.equal(back((_state, document) => (document.visibilityState = "hidden")).asked, 0, "going away is no reason");
  assert.equal(back((state) => (state.screen = "session")).asked, 0, "only on A05");
  assert.equal(back((state) => (state.micTrouble = null)).asked, 0, "a microphone that works is not asked for again");
  assert.equal(back((state) => (state.wanted.mic = false)).asked, 0, "nor one turned off");
  assert.equal(back((state) => (state.joiningLobby = true)).asked, 0, "nor while a session opens");
});

test("the browser allowing the microphone asks again; any other change does not, and a browser without the permission is fine", async () => {
  const { state, status } = lobby();
  await tick();
  state.micTrouble = "mic_blocked";
  const permission = status();
  assert.ok(permission, "the microphone's permission is watched");
  permission.state = "denied";
  for (const handler of permission.listeners) handler();
  assert.equal(state.asked, 0);
  permission.state = "granted";
  for (const handler of permission.listeners) handler();
  assert.equal(state.asked, 1);
  // No Permissions API, one that throws as it is asked, and one that refuses the name.
  for (const permissions of [undefined, { query: () => { throw new TypeError("microphone"); } }, { query: async () => { throw new TypeError("microphone"); } }]) {
    const quiet = lobby({ permissions });
    await tick();
    assert.equal(quiet.state.asked, 0);
  }
});

// --- A quiet end --------------------------------------------------------------------------------

test("an attempt closed with «Intentar otra vez» ends without the goodbye; any other end plays it once", () => {
  const end = (options?: { quiet?: boolean }) => {
    const $ = page();
    const played: { name: string }[] = [];
    const goodbye = { name: "goodbye" };
    const state = {
      ...noTeacher,
      $, room: { disconnect() {} }, progressiveBoard: null, turnGeneration: 0, connectionLost: false, closingTurn: false,
      play: (sound: typeof goodbye) => played.push(sound), goodbye, clock: 0, tutorTimer: 0, aimTimer: 0, aimNoteTimer: 0,
      clearInterval() {}, clearTimeout() {}, tutorGone: { stop() {} }, stopSteps() {}, stopTalkMeter() {}, stopCoach() {},
      writeWords() {}, showTalk() {}, forgetVoice() {}, showStage() {}, forgetWords() {}, releaseMicrophone() {}, homework: { reset() {} }, homeworkReady: false,
      tutorIdentity: "agent-1", tutorCame: true, tutorLate: false, photos: false, uploads: false, showing: false,
      aiming: false, aimTrack: null, sent: null, tutorReady: true, manualTurns: false, talking: false,
      boardShows: null, sessionId: "s1", tutorVoiceCame: true, link: null,
    };
    $("stage").dataset.rightSounds = "1";
    const teardown = runInNewContext(`${functionSource(app, "teardown")}\nteardown`, state);
    assert.equal(teardown(options), true);
    assert.equal(teardown(options), false, "a session already ended is not ended again");
    return played.map((sound) => sound.name);
  };
  assert.deepEqual(end({ quiet: true }), []);
  assert.deepEqual(end(undefined), ["goodbye"]);
  assert.deepEqual(end({}), ["goodbye"]);
});

// Regression: 2026-12-02, an iPad on iOS 15.8 ended a session its tutor's voice never reached, and the log had only «joined».
test("a session that ends with the tutor's voice never heard tells the log how it stood, once, and a heard one says nothing", () => {
  const end = (tutorVoiceCame: boolean, publications: boolean[]) => {
    const sent: string[] = [];
    const tutor = { kind: 4, audioTrackPublications: new Map(publications.map((on, i) => [`v${i}`, { isSubscribed: on }])) };
    const state = {
      ...noTeacher,
      $: page(), progressiveBoard: null, turnGeneration: 0, connectionLost: false, closingTurn: false,
      room: { disconnect() {}, state: "connected", canPlaybackAudio: true, remoteParticipants: new Map([["tutor", tutor]]) },
      play() {}, goodbye: {}, clock: 0, tutorTimer: 0, aimTimer: 0, aimNoteTimer: 0,
      clearInterval() {}, clearTimeout() {}, tutorGone: { stop() {} }, stopSteps() {}, stopTalkMeter() {}, stopCoach() {},
      writeWords() {}, showTalk() {}, forgetVoice() {}, showStage() {}, forgetWords() {}, releaseMicrophone() {}, homework: { reset() {} }, homeworkReady: false,
      tutorIdentity: "agent-1", tutorCame: true, tutorLate: false, photos: false, uploads: false, showing: false,
      aiming: false, aimTrack: null, sent: null, tutorReady: true, manualTurns: false, talking: false,
      boardShows: null, sessionId: "s1", tutorVoiceCame, link: null,
      ParticipantKind: { AGENT: 4 }, sounds: { state: "interrupted" }, report: (note: string) => sent.push(note),
    };
    const teardown = runInNewContext(`${functionsSource(app, ["silentEnd", "teardown"])}\nteardown`, state);
    teardown();
    teardown();
    return sent;
  };
  assert.deepEqual(end(false, [false]), ["silent end; tutor came; voice 0/1; connected; playback allowed; sounds interrupted"]);
  assert.deepEqual(end(false, []), ["silent end; tutor came; voice 0/0; connected; playback allowed; sounds interrupted"]);
  assert.deepEqual(end(true, [true]), []);
});

// --- A first session, straight after the steps that made the child (D72) ---------------------

type Kid = { id: string; name: string };
type Family = { plan: { plan: string }; students: Kid[] };
/**
 * home.js's first session, with an account that has `students` and, read again, `reread` (an Error when the read
 * fails), on the screen `screen`.
 */
function firstSessions({ students = [] as Kid[], reread = [] as Kid[] | Error, plan = { plan: "paid" }, moves = true } = {}) {
  const state = {
    confirmed: false, studyChoice: 0, begin: (): number => ++state.studyChoice, studied: [] as [string, boolean][], went: [] as [string, unknown][], reads: 0,
    account: { plan, students } as Family,
    screen: "family-care",
    request: null,
    getAccount: (): Family => state.account,
    setAccount: (account: Family) => { state.account = account; },
    call: async (path: string): Promise<Family> => {
      assert.equal(path, "api/account");
      state.reads++;
      if (reread instanceof Error) throw reread;
      return { plan, students: reread };
    },
    current: (): string => state.screen,
    go: (to: string, options: { message?: string }) => state.went.push([to, options.message]),
    t: (key: string) => key,
    // study() goes on to SE00 or A05, unless (moves: false) something keeps it from showing either.
    study: async (id: string, choice: number, rapport: boolean) => {
      assert.equal(choice, state.studyChoice, "the session's own choice");
      state.studied.push([id, rapport]);
      if (moves) state.screen = "a05";
    },
  };
  const run: { firstRun(): boolean; firstSession(id: string, rapport?: boolean): Promise<void> } = runInNewContext(
    `${functionsSource(home, ["studentNamed", "firstSession", "firstRun"])}\n({ firstRun, firstSession })`,
    state,
  );
  return { state, ...run };
}

const ANA = { id: "s1", name: "Ana" };

test("a child just made goes straight to their first session, as a first run, with no screen between (D72)", async () => {
  const { state, firstRun, firstSession } = firstSessions({ students: [ANA] });
  assert.equal(firstRun(), false, "a family on a paid plan, before the session started");
  await firstSession("s1");
  assert.deepEqual(state.studied, [["s1", false]]);
  assert.deepEqual([state.reads, state.went, firstRun()], [0, [], true]);
  // From Configurar, «Volver a hacer el rapport» goes the same way, as a rapport.
  state.screen = "editor";
  await firstSession("s1", true);
  assert.deepEqual([state.studied.at(-1), state.went], [["s1", true], []]);
});

test("before the card's free days a diagnosis not started yet is a first run, for each student, and one taken up again is not", () => {
  const plan = { plan: "diagnosis", used: 0 };
  for (const [firstMeeting, first] of [["not_started", true], ["in_progress", false], [undefined, false]] as const) {
    const { state, firstRun } = firstSessions({ students: [ANA], plan });
    Object.assign(state, { chosen: { ...ANA, firstMeeting } });
    assert.equal(firstRun(), first, String(firstMeeting));
  }
});

test("a child the account does not have yet is read once more, and the session goes on: never a dead end", async () => {
  const { state, firstRun, firstSession } = firstSessions({ students: [], reread: [ANA] });
  await firstSession("s1");
  assert.deepEqual([state.reads, state.studied, state.went, firstRun()], [1, [["s1", false]], [], true]);
});

test("an account that cannot be read, or still lacks the child, goes to the home with the account's error, from where «Empezar» tries again", async () => {
  for (const reread of [new Error("offline"), []]) {
    const { state, firstRun, firstSession } = firstSessions({ students: [], reread });
    await firstSession("s1");
    assert.deepEqual([state.reads, state.studied, firstRun()], [1, [], false]);
    assert.deepEqual(state.went, [["home", "home.account_failed"]]);
  }
});

test("a session that does not move on sends the family home with the error, never leaving them where nothing moves", async () => {
  const { state, firstSession } = firstSessions({ students: [ANA], moves: false });
  await firstSession("s1");
  assert.deepEqual(state.studied, [["s1", false]]);
  assert.deepEqual(state.went, [["home", "home.account_failed"]]);
});

test("a family that left the screen while the account was read is not moved", async () => {
  const { state, firstSession } = firstSessions({ students: [], reread: [ANA] });
  const going = firstSession("s1");
  state.screen = "home";
  await going;
  assert.deepEqual([state.studied, state.went], [[], []]);
});

// --- onboarding.js, run whole -------------------------------------------------------------------

function family() {
  interview.set(interview.initial);
  const document = Object.assign(element("document"), { getElementById: () => null });
  const account = {
    signed_in: true,
    students: [{ id: "s1", name: "Demo", grade: "P5", note: "", interests: [], tone: "tranquilo" }],
  };
  const shown: Record<string, (() => void)[]> = {};
  const needs: Record<string, () => boolean> = {};
  const state = {
    consent: store(consent.initial),
    // What the tab keeps of a child being added runs in child-draft.test.ts; here the tab keeps nothing.
    keepInTab() {},
    window: element("window"),
    document, beginInterview, askVoice: async () => {}, dropRecording: () => state.audio.push("drop"), FAMILY_ANSWERS, interview, canStart,
    studied: [] as string[],
    study(id: string): void | Promise<void> { state.studied.push(id); },
    went: [] as [string, unknown][],
    audio: [] as string[],
    prepareQuestions: () => state.audio.push("prepare"),
    recovery: Promise.resolve(),
    START_WAIT_MS: 20,
    latestOf: async () => null,
    setTimeout,
    said: [] as string[],
    say: (text: string) => state.said.push(text),
    t,
    playClip: (key: string) => state.audio.push(key),
    stopClip: () => state.audio.push("stop"),
    onHide() {},
    getAccount: () => account,
    go: (screen: string, options?: unknown) => state.went.push([screen, options]),
    need: (name: string, check: () => boolean) => (needs[name] = check),
    onAccount() {},
    onShow: (screen: string, handler: () => void) => (shown[screen] ??= []).push(handler),
  };
  const startStudy = runInNewContext([
    withoutImports(onboarding),
    "const askedAbout = new Set(), homeVisit = 1, resumable = null;",
    "let studyChoice = 0, limit, past;",
    'const current = () => "home";',
    functionsSource(home, ["sayWait", "begin", "startStudy", "needsQuestions", "askFamily"]),
    "startStudy",
  ].join("\n"), state);
  const show = (screen: string) => (shown[screen] ?? []).forEach((handler) => handler());
  const screen = () => state.went.at(-1)?.[0];
  return { state, startStudy, show, screen, needs };
}

test("starting with a student the family does not have opens no interview", async () => {
  const page = family();
  await page.startStudy("someone-else");
  assert.deepEqual(page.state.went, []);
  assert.equal(page.needs.interview(), false);
});

test("an existing preference or an unreadable profile goes straight to study", async () => {
  for (const fields of [{ note: "Demo." }, { told: true }, { interests: ["música"] }, { interests: undefined }]) {
    const page = family();
    Object.assign(page.state.getAccount().students[0], fields);
    await page.startStudy("s1");
    assert.deepEqual(page.state.studied, ["s1"]);
    assert.deepEqual(page.state.audio, []);
    assert.equal(page.needs.interview(), false);
  }
});

test("Aule asks each question aloud, but not to a family changing its answers", async () => {
  const page = family();
  await page.startStudy("s1");
  page.show("family-about");
  page.show("family-care");
  assert.deepEqual(page.state.audio.filter(one => one !== "stop" && one !== "drop"), ["prepare", "about", "care"]);
  interview.set({ again: true });
  page.show("family-hopes");
  assert.ok(!page.state.audio.includes("hopes"));
});

test("skipping the questions for one child does not skip them for a sibling with the same name", async () => {
  const page = family();
  const { students } = page.state.getAccount();
  students.push({ ...students[0], id: "s2" });
  await page.startStudy("s2");
  assert.equal(interview.get().current?.id, "s2");
  await finishInterview();
  assert.deepEqual(page.state.studied, ["s2"]);
  page.show("home");
  await page.startStudy("s1");
  assert.equal(interview.get().current?.id, "s1");
});

// Regression: #671. Recovery can finish after the family has already chosen a sibling.
test("a pending interview follows the last student picked on the home screen", async () => {
  for (const note of ["", "synthetic note"]) {
    const page = family();
    const { students } = page.state.getAccount();
    students.push({ ...students[0], id: "s2", note });
    await Promise.all([page.startStudy("s1"), page.startStudy("s2")]);
    assert.equal(page.state.went.length, note ? 0 : 1);
    assert.equal(interview.get().current?.id, note ? undefined : "s2");
    assert.deepEqual(page.state.studied, note ? ["s2"] : []);
  }
});

// Regression: 2026-12-30. On a slow connection a tap came before the answer, and SE00 asked again what an open session was for.
test("a tap on a student waits to know whether their session is still open, and says so, but not for ever", async () => {
  const page = family();
  page.state.getAccount().students[0].note = "Demo.";
  const answer = Promise.withResolvers<void>();
  Object.assign(page.state, { recovery: answer.promise, START_WAIT_MS: 60_000, setTimeout: () => 0 });
  const starting = page.startStudy("s1");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(page.state.studied, []);
  assert.deepEqual(page.state.said, ["Un momento…"]);
  answer.resolve();
  await starting;
  assert.deepEqual(page.state.studied, ["s1"]);
  assert.deepEqual(page.state.said, ["Un momento…"], "the next screen clears it");
  // With no answer the student goes on, and A05 looks for the open session itself.
  const late = family();
  late.state.getAccount().students[0].note = "Demo.";
  Object.assign(late.state, { recovery: new Promise(() => {}) });
  await late.startStudy("s1");
  assert.deepEqual(late.state.studied, ["s1"]);
});

test("a plan that ran out during the home refresh cannot start an interview", async () => {
  const page = family();
  const starting = page.startStudy("s1");
  Object.assign(page.state.getAccount(), { plan: { plan: "paid", left: 0, allowed: 3 } });
  await starting;
  assert.equal(page.needs.interview(), false);
  assert.deepEqual(page.state.studied, []);
  assert.equal(page.state.said.at(-1), "", "nothing is waited for any more");
});

test("while only diagnoses are free, a start is the student's own: whose is done does not start, before the interview or after the refresh", async () => {
  const plan = { plan: "diagnosis", free_diagnosis: true, card_trial_days: 7, allowed: 0, left: 0 };
  const page = family();
  const { students } = Object.assign(page.state.getAccount(), { plan });
  Object.assign(students[0], { freeDiagnosis: true });
  students.push(Object.assign({ ...students[0], id: "s2" }, { freeDiagnosis: false }));
  await page.startStudy("s2");
  assert.deepEqual([page.state.went, page.state.studied, page.state.audio], [[], [], []]);
  await page.startStudy("s1");
  assert.equal(interview.get().current?.id, "s1", "a sibling's free diagnosis still starts");
  // The home refresh says it is done meanwhile: another device finished it.
  const late = family();
  const [student] = Object.assign(late.state.getAccount(), { plan }).students;
  Object.assign(student, { freeDiagnosis: true });
  const starting = late.startStudy("s1");
  Object.assign(student, { freeDiagnosis: false });
  await starting;
  assert.equal(late.needs.interview(), false);
  assert.deepEqual(late.state.studied, []);
});

test("a slow start keeps the choices visible and locked until the next screen", async () => {
  const page = family();
  const pending = Promise.withResolvers<void>();
  let attempts = 0;
  page.state.study = () => { attempts++; return pending.promise; };
  await page.startStudy("s1");
  const first = finishInterview();
  void finishInterview();
  assert.equal(interview.get().current?.name, "Demo");
  assert.equal(interview.get().saving, true);
  assert.equal(page.needs.interview(), false);
  assert.equal(attempts, 1);
  pending.resolve();
  await first;
  assert.equal(interview.get().current, null);
});

test("the home click lets Aule ask each question in turn and the draft is forgotten on return", async () => {
  const page = family();
  await page.startStudy("s1");
  assert.equal(page.screen(), "family-about");
  assert.ok(page.needs.interview());
  assert.equal(interview.get().current?.care, "");
  for (const step of ["family-about", "family-hopes", "family-care", "home"]) page.show(step);
  assert.deepEqual(page.state.audio, ["prepare", "about", "hopes", "care", "drop", "stop"]);
  assert.equal(page.needs.interview(), false);
  assert.equal(interview.get().current, null);
});

test("the name needs the consent given, not a box only ticked, and going back to the students ends it", () => {
  // The name may show signed out too now (AUL-59): what holds it back until «Autorizo» is this, not the session.
  const page = family();
  assert.equal(page.needs.consent(), false);
  page.state.consent.set({ permission: "checked" });
  assert.equal(page.needs.consent(), false, "ticked and not sent");
  page.state.consent.set({ permission: "accepted" });
  assert.equal(page.needs.consent(), true);
  page.show("home");
  assert.equal(page.needs.consent(), false, "adding a child is over");
});

// Regression: 2026-12-02, on an iPad «Terminar» kept its 260 px and squeezed «Seguir», a link under a focus ring.
test("SE13's two ways out are buttons of one size, and the question, not «Seguir», takes the focus", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const dialog = html.slice(html.indexOf('<dialog id="end-confirm"'), html.indexOf("</dialog>", html.indexOf('<dialog id="end-confirm"')));
  assert.match(dialog, /<p class="end-confirm-title" id="end-confirm-title" tabindex="-1">/);
  assert.match(dialog, /<button type="button" class="ink-button quiet" id="end-keep">/);
  assert.match(dialog, /<button type="button" class="ink-button" id="end-yes">/);
  const css = await readFile(new URL("../public/style.css", import.meta.url), "utf8");
  assert.match(css, /\.end-confirm-actions > \.ink-button \{ flex: 1 1 150px; min-width: 0;/);
  const opened = app.slice(app.indexOf('$("end-confirm").showModal();'), app.indexOf('$("end-keep").addEventListener'));
  assert.match(opened, /\$\("end-confirm-title"\)\.focus\(\);/);
});

// Regression: 2026-12-02, the builds sat beside the footer's links instead of under them.
test("the builds take a line of their own, under the footer's links", async () => {
  const css = await readFile(new URL("../public/style.css", import.meta.url), "utf8");
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const builds = html.match(/<span class="([\w-]+)" id="builds"/);
  assert.ok(builds);
  assert.match(css, new RegExp(`\\.${builds[1]} \\{ flex-basis: 100%; text-align: center;`));
  assert.match(css, /(?:^|}|\*\/)\s*\.site-footer \{\n {2}display: flex;\n {2}flex-wrap: wrap;/m);
});

test("under a finger, each of the footer's links is a target of 44 px", async () => {
  const css = await readFile(new URL("../public/style.css", import.meta.url), "utf8");
  const finger = css.match(/@media \(pointer: coarse\) \{\n {2}\.site-footer \{ row-gap: 0; \}\n {2}html:not\(\[data-screen="session-end"\]\) \.site-footer a \{([^}]*)\}/);
  assert.ok(finger, "the footer's rule for a finger");
  assert.match(finger[1], /min-inline-size: 44px; min-block-size: 44px;/);
  // The words stay where a mouse has them: the padding that widens a link, its margins give back.
  assert.match(finger[1], /padding-inline: 8px; margin-inline: -8px;/);
});
