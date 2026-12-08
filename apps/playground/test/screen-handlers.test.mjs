// The screens' own handlers, run: A05 asking for the microphone again, a quiet
// end, a02's hand-off, the name screen and the interview. app.js's and home.js's
// handlers are taken by name; onboarding.js runs whole, as the page loads it,
// with its imports as stand-ins. Each element remembers its listeners, so a test
// presses, submits and types as a person would and looks at what came of it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { consent } from "../web/src/consent.ts";
import { store } from "../web/src/store.ts";
import { functionSource, functionsSource, pageScript, statementSource, withoutImports } from "./support/page-code.mjs";
import { LIKES, interestsFrom } from "../web/src/steps.js";
import { watchField } from "../web/src/typed.js";

const app = await pageScript("app.js");
const home = await pageScript("home.js");
const onboarding = await pageScript("onboarding.js");

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** An element that keeps its listeners and can be pressed, submitted or typed into. */
function element(id) {
  const attributes = new Map();
  return {
    id, hidden: false, disabled: false, checked: false, value: "", textContent: "", type: "", name: "", className: "",
    selectedIndex: 0, options: [{}], children: [], dataset: {}, listeners: {}, clicks: 0, focused: 0,
    setAttribute: (key, value) => attributes.set(key, String(value)),
    getAttribute: (key) => attributes.get(key) ?? null,
    addEventListener(type, handler) {
      (this.listeners[type] ??= []).push(handler);
    },
    /** Every listener for `type`, with an event that can be prevented; resolves once async ones are done. */
    fire(type, event = {}) {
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
    replaceChildren(...children) {
      this.children = children;
    },
    append(...children) {
      this.children.push(...children);
    },
  };
}

/** Elements by id, made as they are asked for. */
function page() {
  const made = new Map();
  const $ = (id) => {
    if (!made.has(id)) made.set(id, element(id));
    return made.get(id);
  };
  return $;
}

// --- A05 asks for the microphone again --------------------------------------------------------

/** askAgain and its three ways in, from app.js: «Intentar otra vez», the tab coming back, the permission granted. */
function lobby(options = {}) {
  const $ = page();
  const document = { visibilityState: "visible", listeners: {}, addEventListener(type, handler) { this.listeners[type] = handler; } };
  let status = null;
  const navigator = {
    permissions: Object.hasOwn(options, "permissions") ? options.permissions : {
      query: async ({ name }) => {
        assert.equal(name, "microphone");
        status = { state: "prompt", listeners: [], addEventListener(type, handler) { if (type === "change") this.listeners.push(handler); } };
        return status;
      },
    },
  };
  const state = {
    $, document, navigator, asked: 0, screen: "a05", suspended: 0,
    current: () => state.screen,
    wanted: { mic: true }, joiningLobby: false, micTrouble: "mic_denied",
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
  const back = (change) => {
    const { state, document } = lobby();
    change(state, document);
    document.listeners.visibilitychange();
    return state;
  };
  assert.equal(back(() => {}).asked, 1);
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
  const end = (options) => {
    const $ = page();
    const played = [];
    const goodbye = { name: "goodbye" };
    const state = {
      $, room: { disconnect() {} }, progressiveBoard: null, turnGeneration: 0, connectionLost: false, closingTurn: false,
      play: (sound) => played.push(sound), goodbye, clock: 0, tutorTimer: 0, aimTimer: 0, aimNoteTimer: 0,
      clearInterval() {}, clearTimeout() {}, tutorGone: { stop() {} }, stopSteps() {}, stopTalkMeter() {}, stopCoach() {},
      writeWords() {}, showTalk() {}, forgetVoice() {}, showStage() {}, forgetWords() {},
      tutorIdentity: "agent-1", tutorCame: true, tutorLate: false, photos: false, uploads: false, showing: false,
      aiming: false, aimTrack: null, sent: null, tutorReady: true, manualTurns: false, talking: false,
      boardShows: null, lastExercise: null, sessionId: "s1", tutorVoiceCame: true, link: null,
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
  const end = (tutorVoiceCame, publications) => {
    const sent = [];
    const tutor = { kind: 4, audioTrackPublications: new Map(publications.map((on, i) => [`v${i}`, { isSubscribed: on }])) };
    const state = {
      $: page(), progressiveBoard: null, turnGeneration: 0, connectionLost: false, closingTurn: false,
      room: { disconnect() {}, state: "connected", canPlaybackAudio: true, remoteParticipants: new Map([["tutor", tutor]]) },
      play() {}, goodbye: {}, clock: 0, tutorTimer: 0, aimTimer: 0, aimNoteTimer: 0,
      clearInterval() {}, clearTimeout() {}, tutorGone: { stop() {} }, stopSteps() {}, stopTalkMeter() {}, stopCoach() {},
      writeWords() {}, showTalk() {}, forgetVoice() {}, showStage() {}, forgetWords() {},
      tutorIdentity: "agent-1", tutorCame: true, tutorLate: false, photos: false, uploads: false, showing: false,
      aiming: false, aimTrack: null, sent: null, tutorReady: true, manualTurns: false, talking: false,
      boardShows: null, lastExercise: null, sessionId: "s1", tutorVoiceCame, link: null,
      ParticipantKind: { AGENT: 4 }, sounds: { state: "interrupted" }, report: (note) => sent.push(note),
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
    $, handoff: to, confirmed: false, studied: [], edited: [],
    getAccount: () => ({ plan, students: [student] }),
    study: (id) => state.studied.push(id),
    edit: (...args) => state.edited.push(args),
  };
  const { firstRun } = runInNewContext(
    [
      functionsSource(home, ["handoffStudent", "firstRun"]),
      statementSource(home, '$("a02-yes").addEventListener("click"'),
      statementSource(home, '$("a02-no").addEventListener("click"'),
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

const GRADES = ["P5", "P6"];

/**
 * onboarding.js as the page loads it; `answers` says what each platform route
 * answers, and `t` its words (by default, the key alone).
 */
function family({ answers = {}, open = true, t = (key) => key } = {}) {
  const $ = page();
  const document = element("document");
  document.querySelectorAll = () => [];
  document.createElement = (tag) => Object.assign(element(tag), { tagName: tag.toUpperCase() });
  const account = {
    signed_in: true,
    plan: { plan: "paid" },
    students: [{ id: "s1", name: "Ana", grade: "P5", note: "", interests: ["fútbol"] }],
  };
  const shown = {};
  const needs = {};
  const state = {
    consent: store(consent.initial),
    $, document, GRADES, LIKES, interestsFrom, went: [], said: [], calls: [], handedOff: [], account,
    Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
    call: async (path, body) => {
      state.calls.push([path, body]);
      const answer = answers[path];
      if (answer === undefined) return { signed_in: true };
      return typeof answer === "function" ? answer(body) : answer;
    },
    gradeName: (grade) => `grade ${grade}`,
    // students.js's answer to a name the platform did not keep, by its code.
    nameAnswer: (code) => `answer:${code}`,
    say: (text) => state.said.push(text),
    sessionClosed: () => "closed",
    planLine: () => ({ open, text: open ? "" : "no sessions left" }),
    getAccount: () => account,
    go: (screen, options) => state.went.push([screen, options]),
    landing: () => "p01",
    need: (name, check) => (needs[name] = check),
    onAccount() {},
    onShow: (screen, handler) => (shown[screen] ??= []).push(handler),
    setAccount() {},
    handOff: (id) => {
      state.handedOff.push(id);
      return true;
    },
    language: () => "es",
    onLanguage() {},
    t,
    watchField,
  };
  runInNewContext(withoutImports(onboarding), state);
  const show = (screen) => (shown[screen] ?? []).forEach((handler) => handler());
  const screen = () => state.went.at(-1)?.[0];
  const asked = (path) => state.calls.filter(([found]) => found === path);
  return { state, $, document, show, screen, asked, needs };
}

/** Consent given on P04, then the name screen shown with a name typed. */
function named(page) {
  page.state.consent.set({ permission: "accepted" });
  page.show("p10-name");
  page.$("child-name").value = "Ana";
}

const submit = (page, button) => page.$("child-name-form").fire("submit", { submitter: page.$(button) });

test("the name form sends nothing while the guardian's permission is still a draft", async () => {
  const page = family();
  page.$("child-name").value = "Luz";
  for (const permission of ["unchecked", "checked"]) {
    page.state.consent.set({ permission, keep: true });
    assert.equal(page.needs.consent(), false);
    await submit(page, "child-later");
    assert.equal(page.asked("api/student").length, 0);
  }
});

test("the name screen makes one child for one press: both buttons wait while it is made, and after", async () => {
  let made;
  const page = family({ answers: { "api/student": () => new Promise((resolve) => (made = resolve)) } });
  named(page);
  const pressed = submit(page, "child-start");
  await tick();
  assert.equal(page.$("child-start").disabled, true);
  assert.equal(page.$("child-later").disabled, true);
  made({ id: "s9", name: "Ana" });
  await pressed;
  assert.equal(page.asked("api/student").length, 1);
  assert.deepEqual(page.state.handedOff, ["s9"], "«Empezar su primera sesión» hands the browser to the child");
  assert.equal(page.$("child-start").disabled, true, "still waiting once the child is made");
  // A second submit, however it came, makes no second child.
  await submit(page, "child-start");
  assert.equal(page.asked("api/student").length, 1);
  // The screen showing again frees the buttons.
  page.show("p10-name");
  assert.equal(page.$("child-start").disabled, false);
  assert.equal(page.$("child-later").disabled, false);
});

test("a press that fails frees the buttons to try again, and says why by the platform's code, never its words", async () => {
  for (const code of ["unavailable", "name_refused", "name_invalid"]) {
    const page = family({ answers: { "api/student": () => Promise.reject(new Error(code)) } });
    named(page);
    await submit(page, "child-start");
    assert.equal(page.$("child-start").disabled, false);
    assert.equal(page.$("child-later").disabled, false);
    assert.deepEqual(page.state.said.at(-1), `answer:${code}`);
    assert.deepEqual(page.state.handedOff, []);
  }
});

/** The words as the page says them, with what fills their places, to see what a line under a field says. */
const placed = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);

test("under the name, as it is typed, the screen says what a name may have, and sends nothing until it fits", async () => {
  const page = family({ answers: { "api/student": { id: "s9", name: "Mati Luz" } }, t: placed });
  named(page);
  const input = page.$("child-name");
  const note = page.$("child-name-typed");
  input.value = "Mati2";
  await input.fire("input", { inputType: "insertText" });
  assert.equal(note.hidden, false);
  assert.equal(note.dataset.tone, "error");
  assert.equal(note.textContent, placed("typed.characters", { text: "Mati2", min: 2, max: 40 }));
  assert.equal(input.getAttribute("aria-invalid"), "true");
  await submit(page, "child-start");
  assert.equal(page.asked("api/student").length, 0, "nothing is sent");
  assert.ok(input.focused > 0, "the parent is taken back to the name");
  // Too short is said once the parent is done, not at the first letter.
  input.value = "M";
  await input.fire("input", { inputType: "deleteContentBackward" });
  assert.equal(note.hidden, true);
  await submit(page, "child-start");
  assert.equal(note.textContent, placed("typed.length", { text: "M", min: 2, max: 40 }));
  assert.equal(page.asked("api/student").length, 0);
  // What will be kept is said before it is saved, and is what is sent.
  input.value = "Mati_Luz 🌸";
  await input.fire("input", { inputType: "insertText" });
  assert.equal(note.dataset.tone, "info");
  assert.equal(note.textContent, placed("typed.kept", { text: "Mati Luz", min: 2, max: 40 }));
  assert.equal(input.getAttribute("aria-invalid"), "false");
  await submit(page, "child-start");
  assert.equal(page.asked("api/student")[0][1].name, "Mati Luz");
});

test("a pasted name that brought invisible characters is said, and what is sent leaves them out", async () => {
  const page = family({ answers: { "api/student": { id: "s9", name: "Mati" } } });
  named(page);
  const input = page.$("child-name");
  await input.fire("paste", { clipboardData: { getData: () => "Ma\u200Bti\u202E" } });
  input.value = "Ma\u200Bti\u202E";
  await input.fire("input", { inputType: "insertFromPaste" });
  assert.equal(page.$("child-name-typed").textContent, "typed.pasted");
  assert.equal(page.$("child-name-typed").hidden, false);
  await submit(page, "child-later");
  assert.equal(page.asked("api/student")[0][1].name, "Mati");
});

test("«Empezar más tarde», or a plan with no session left, makes the child and goes home without handing over", async () => {
  for (const [open, button] of [[true, "child-later"], [false, "child-start"]]) {
    const page = family({ answers: { "api/student": { id: "s9", name: "Ana" } }, open });
    named(page);
    if (!open) {
      assert.equal(page.$("child-start").textContent, "common.save");
      assert.equal(page.$("child-later").hidden, true);
    }
    await submit(page, button);
    assert.deepEqual(page.state.handedOff, [], button);
    assert.equal(page.screen(), "home", button);
  }
});

test("Enter in the name presses the main button, not the link that comes first in the form", async () => {
  const page = family();
  named(page);
  const enter = page.$("child-name").fire("keydown", { key: "Enter", isComposing: false });
  assert.equal(enter.prevented.done, true, "the browser does not send the form as the first button");
  assert.equal(page.$("child-start").clicks, 1);
  assert.equal(page.$("child-later").clicks, 0);
  // Not while the main button waits, not while a word is being composed, and not for another key.
  page.$("child-start").disabled = true;
  page.$("child-name").fire("keydown", { key: "Enter", isComposing: false });
  page.$("child-start").disabled = false;
  page.$("child-name").fire("keydown", { key: "Enter", isComposing: true });
  const letter = page.$("child-name").fire("keydown", { key: "a", isComposing: false });
  assert.equal(page.$("child-start").clicks, 1);
  assert.equal(letter.prevented.done, false);
});

test("the interview goes from the home's link through the grade, the note and the likes, and back home saved", async () => {
  const student = { name: "Ana", language: "es", tone: "calido", remembers: true, keepsTranscripts: false, relationship: "madre" };
  const page = family({ answers: { "api/student/read": student } });
  assert.equal(page.needs.interview(), false, "no interview screen opens without a student");
  const link = { dataset: { interview: "s1" } };
  page.document.fire("click", { target: { closest: (selector) => (selector === "[data-interview]" ? link : null) } });
  assert.equal(page.screen(), "p05");
  assert.equal(page.needs.interview(), true);
  // P05: later goes home, start goes to the grade.
  await page.$("interview-later").click();
  assert.equal(page.screen(), "home");
  await page.$("interview-start").click();
  assert.equal(page.screen(), "p06-grade");
  // The grade: skipping keeps it; a tap chooses one and goes on.
  await page.$("grade-skip").click();
  assert.equal(page.screen(), "p06");
  page.show("p06-grade");
  const [p5, p6] = page.$("grade-options").children;
  assert.deepEqual([p5.getAttribute("aria-pressed"), p6.getAttribute("aria-pressed")], ["true", "false"], "the grade the family gave shows chosen");
  await p6.click();
  assert.equal(page.screen(), "p06");
  // P06: skipping goes on; the note is kept as written.
  await page.$("expect-skip").click();
  assert.equal(page.screen(), "p07");
  page.$("expect").value = "  más lectura  ";
  await page.$("expect-form").fire("submit");
  assert.equal(page.screen(), "p07");
  // P07: saved, read first, with the consents as the platform has them.
  await page.$("likes-form").fire("submit");
  assert.deepEqual(page.state.calls.map(([path]) => path), ["api/student/read", "api/student/save", "api/account"]);
  const [, saved] = page.asked("api/student/save")[0];
  assert.equal(saved.student_id, "s1");
  assert.equal(saved.grade, "P6");
  assert.equal(saved.note, "más lectura");
  assert.equal(saved.remembers, true);
  assert.equal(saved.keeps_transcripts, false);
  assert.equal(saved.relationship, "madre");
  assert.equal(page.screen(), "home");
});

test("a link for a student the family does not have opens no interview", () => {
  const page = family();
  page.document.fire("click", { target: { closest: () => ({ dataset: { interview: "someone-else" } }) } });
  page.document.fire("click", { target: { closest: () => null } });
  assert.deepEqual(page.state.went, []);
  assert.equal(page.needs.interview(), false);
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
  assert.match(css, /^\.builds \{ flex-basis: 100%; text-align: center;/m);
  assert.match(css, /^\.site-footer \{\n {2}display: flex;\n {2}flex-wrap: wrap;/m);
});
