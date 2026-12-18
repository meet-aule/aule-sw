// The screens' own handlers, run: A05 asking for the microphone again, a quiet
// end, a02's hand-off and the interview. The name form runs in browser/child-name.spec.ts.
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
import { QUESTIONS } from "../web/src/question-voice.ts";
import { beginInterview, finishInterview, interview } from "../web/src/interview.ts";
import { planLine } from "../web/src/steps.ts";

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
      statementSource(app, "try {", "navigator.permissions"),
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

// --- a02: «Sí, soy yo» and «No soy yo» ---------------------------------------------------------

/** a02's two answers, from home.js, with the student the browser was handed to. */
function handoff({ to = "s1", plan = { plan: "paid" } } = {}) {
  const $ = page();
  const student = { id: "s1", name: "Ana" };
  const state = {
    $, handoff: to, rapportHandoff: false, confirmed: false, studied: [] as string[], edited: [] as [typeof student, boolean][],
    getAccount: () => ({ plan, students: [student] }),
    study: (id: string) => state.studied.push(id),
    edit: (...args: [typeof student, boolean]) => state.edited.push(args),
  };
  const { firstRun }: { firstRun(): boolean } = runInNewContext(
    [
      functionsSource(home, ["handoffStudent", "firstRun", "confirmHandoff", "correctHandoff"]),
      '$("a02-yes").addEventListener("click", confirmHandoff);',
      '$("a02-no").addEventListener("click", correctHandoff);',
      "({ firstRun })",
    ].join("\n"),
    state,
  );
  return { state, $, student, firstRun };
}

test("«Sí, soy yo» starts the student's session as a first run", async () => {
  const { state, $, firstRun } = handoff();
  assert.equal(firstRun(), false, "a family on a paid plan, before a02 was answered");
  await $("a02-yes").click();
  assert.deepEqual(state.studied, ["s1"]);
  assert.equal(firstRun(), true);
  assert.deepEqual(state.edited, []);
});

test("«No soy yo» opens Configurar for the student, to come back to a02, and starts nothing", async () => {
  const { state, $, student, firstRun } = handoff();
  await $("a02-no").click();
  assert.equal(state.edited.length, 1);
  assert.equal(state.edited[0][0], student);
  assert.equal(state.edited[0][1], true, "saving goes back to a02");
  assert.deepEqual(state.studied, []);
  assert.equal(firstRun(), false);
});

test("a02 answered for a student the account no longer has does nothing", async () => {
  const { state, $, firstRun } = handoff({ to: "gone" });
  await $("a02-yes").click();
  await $("a02-no").click();
  assert.deepEqual([state.studied, state.edited, firstRun()], [[], [], false]);
});

// --- onboarding.js, run whole -------------------------------------------------------------------

function family() {
  interview.set(interview.initial);
  const document = element("document");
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
    document, beginInterview, interview, QUESTIONS, planLine,
    studied: [] as string[],
    study(id: string): void | Promise<void> { state.studied.push(id); },
    went: [] as [string, unknown][],
    audio: [] as string[],
    prepareQuestions: () => state.audio.push("prepare"),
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
    "const askedAbout = new Set(), recovery = Promise.resolve(), homeVisit = 1, resumable = null;",
    "let studyChoice = 0;",
    'const current = () => "home";',
    functionsSource(home, ["startStudy", "needsQuestions", "askFamily"]),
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
  for (const fields of [{ note: "Demo." }, { interests: ["música"] }, { interests: undefined }]) {
    const page = family();
    Object.assign(page.state.getAccount().students[0], fields);
    await page.startStudy("s1");
    assert.deepEqual(page.state.studied, ["s1"]);
    assert.deepEqual(page.state.audio, []);
    assert.equal(page.needs.interview(), false);
  }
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

test("a plan that ran out during the home refresh cannot start an interview", async () => {
  const page = family();
  const starting = page.startStudy("s1");
  Object.assign(page.state.getAccount(), { plan: { plan: "paid", left: 0, allowed: 3 } });
  await starting;
  assert.equal(page.needs.interview(), false);
  assert.deepEqual(page.state.studied, []);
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

test("the home click prepares the questions, keeps the current tone and forgets the draft on return", async () => {
  const page = family();
  await page.startStudy("s1");
  assert.equal(page.screen(), "family-likes");
  assert.ok(page.needs.interview());
  assert.equal(interview.get().current?.tone, "tranquilo");
  for (const step of ["family-likes", "family-expect", "family-tone", "home"]) page.show(step);
  assert.deepEqual(page.state.audio, ["prepare", "likes", "expect", "tone", "stop"]);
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
