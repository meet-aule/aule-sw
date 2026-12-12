// The answers a student can tap under Aule's question (web/src/choices.ts,
// FIGMA.md D44): what is drawn from what the tutor sent, what a tap sends, and
// how the session's page puts them in the conversation and closes them. The
// page's own functions run against a stand-in for the few elements they touch.
import assert from "node:assert/strict";
import { pageScript } from "./support/page-code.ts";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { TOPIC, boardOfferKey, choicesItem, choicesOf, exerciseChoices, keyOf, restores, turnOf } from "../web/src/choices.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { words } from "../web/src/first-steps.ts";

const app = await pageScript("app.ts");
const css = await readFile(new URL("../public/style.css", import.meta.url), "utf8");
const examples = new URL("../../../contracts/choices/examples/", import.meta.url);

/** An element of the stand-in page: a disabled button is not clicked, as in a browser. */
function element(tagName) {
  const listeners = {};
  return {
    tagName: tagName.toUpperCase(),
    className: "",
    id: "",
    lang: "",
    type: "",
    disabled: false,
    textContent: "",
    attributes: {},
    dataset: {},
    children: [],
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(child => child !== node);
        node.parentNode = this;
      }
      this.children.push(...nodes);
    },
    remove() {
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
      this.parentNode = null;
    },
    contains(node) {
      return node === this || this.children.some((child) => child.contains(node));
    },
    addEventListener(type, listener) {
      (listeners[type] ??= []).push(listener);
    },
    click() {
      if (this.disabled) return;
      for (const listener of listeners.click ?? []) listener();
    },
  };
}
const document = { createElement: element };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The buttons for `choices`, and every turn they sent; `goes` says whether a send goes. */
function draw(choices, { goes = () => true, language = "es" } = {}) {
  const sent = [];
  const view = choicesItem(document, choices, {
    language,
    say: (key) => words(key, language),
    send: async (text) => {
      sent.push(text);
      return goes(text);
    },
  });
  const part = (name) => view.item.children.find((child) => child.className.split(" ").includes(name)) ?? null;
  const group = part("choices-options");
  return { view, group, options: group.children, done: part("choices-done"), note: part("choices-note"), sent };
}

const pressed = (buttons) => buttons.map((button) => button.getAttribute("aria-pressed"));

test("what the tutor sends is drawn only when it follows the contract", () => {
  assert.equal(TOPIC, "aule.choices");
  const files = readdirSync(examples);
  assert.ok(files.length > 0);
  for (const file of files) {
    const example = JSON.parse(readFileSync(new URL(file, examples), "utf8"));
    assert.deepEqual(choicesOf(example), { options: example.options, multiple: example.multiple ?? false }, file);
  }
  for (const wrong of [
    null,
    "Sí o no",
    [],
    {},
    { options: [] },
    { options: ["a", "b", "c", "d", "e"] },
    { options: ["Sí", "Sí"] },
    { options: ["Sí", "  "] },
    { options: ["x".repeat(41)] },
    { options: [1, 2] },
    { options: ["Sí", "No"], multiple: "yes" },
    { options: ["Sí", "No"], html: "<b>Sí</b>" },
  ]) {
    assert.equal(choicesOf(wrong), null, JSON.stringify(wrong));
  }
});

test("a live exercise can offer structured or explicitly labelled choices without treating steps as answers", () => {
  const options = ["Escuchar al grupo", "Decide una persona"];
  const lines = ["¿A qué jugamos?"];
  const expected = { choices: { options, multiple: false }, lines };
  const legacy = { kind: "exercise", lines: [...lines, "Opción A: Escuchar al grupo", "Opción B: Decide una persona"] };
  assert.deepEqual(exerciseChoices(legacy), expected);
  assert.deepEqual(exerciseChoices({ kind: "exercise", lines, options }), expected);
  assert.deepEqual(exerciseChoices({ ...legacy, options }), expected);
  assert.deepEqual(exerciseChoices({kind: "exercise", lines: [...lines, ...options], options}), expected);
  assert.deepEqual(exerciseChoices({ kind: "exercise", lines: ["Option A: Yes", "Option B: No"] }).choices.options, ["Yes", "No"]);
  assert.deepEqual(exerciseChoices({kind: "exercise", lines: ["A) Escuchar al grupo", "B) Decide una persona"]}).choices.options, options);
  assert.deepEqual(exerciseChoices({kind: "exercise", lines: ["Opción 1: Escuchar al grupo", "Opción 2: Decide una persona"]}).choices.options, options);
  for (const other of [
    { kind: "exercise", lines: ["1. Escuchar", "2. Votar"] },
    { kind: "exercise", lines: [...legacy.lines, "Explica las dos opciones."] },
    { kind: "exercise", lines: ["Opción A: Sí", "Opción C: No"] },
    { kind: "exercise", lines: ["Opción A: Sí", "Opción A: Sí"] },
    { kind: "exercise", lines, options: ["Sí", "Sí"] },
    { kind: "code", lines: legacy.lines },
  ]) assert.equal(exerciseChoices(other), null);
  const history = renderVisual({ kind: "exercise", lines, options });
  for (const label of [...lines, ...options]) assert.ok(history.includes(label), label);
  const full = renderVisual({kind: "exercise", title: "Quiz", lines: Array(6).fill("Question"), options: ["A", "B", "C", "D"]});
  const baselines = [...full.matchAll(/<text x="[^"]+" y="([\d.]+)" font-size="([\d.]+)"/g)];
  // Six lines, and four choices, each a letter in a circle and its words.
  assert.equal(baselines.length, 6 + 2 * 4);
  assert.equal(full.match(/<circle /g)?.length, 4);
  assert.ok(baselines.every(([,y,size]) => Number(y) - Number(size) >= 48 && Number(y) + Number(size) * 0.3 < 480));
});

test("one answer is a tap: its words are the turn, and then nothing can be pressed (D44)", async () => {
  const { view, group, options, done, note, sent } = draw({ options: ["Sí", "No"], multiple: false });
  // An item of the conversation, in the session's language, with a named group of buttons.
  assert.equal(view.item.tagName, "LI");
  assert.equal(view.item.className, "choices");
  assert.equal(view.item.lang, "es");
  assert.equal(group.getAttribute("role"), "group");
  assert.equal(group.getAttribute("aria-label"), "Toca tu respuesta");
  assert.deepEqual(
    options.map((button) => [button.tagName, button.type, button.className, button.textContent]),
    [
      ["BUTTON", "button", "choice-option", "Sí"],
      ["BUTTON", "button", "choice-option", "No"],
    ],
  );
  assert.equal(done, null);
  assert.equal(note, null);
  assert.deepEqual(pressed(options), [null, null]);

  options[1].click();
  options[0].click();
  await settle();
  assert.deepEqual(sent, ["No"]);
  assert.ok(options.every((button) => button.disabled));
  // What was chosen stays marked, as A04's tiles are.
  assert.deepEqual(pressed(options), ["false", "true"]);
  options[0].click();
  await settle();
  assert.deepEqual(sent, ["No"]);
});

test("several are marked and sent together with «Listo», in the order they were offered", async () => {
  const { group, options, done, note, sent } = draw({ options: ["1/2", "2/4", "3/5"], multiple: true });
  assert.deepEqual(pressed(options), ["false", "false", "false"]);
  assert.equal(done.textContent, "Listo");
  assert.ok(done.className.includes("ink-button") && done.className.includes("send"));
  assert.equal(done.disabled, true, "nothing marked, nothing to send");
  assert.equal(note.textContent, "Puedes tocar varias y luego «Listo».");
  assert.equal(group.getAttribute("aria-describedby"), note.id);
  assert.ok(note.id);

  options[1].click();
  options[0].click();
  options[2].click();
  options[2].click();
  assert.deepEqual(pressed(options), ["true", "true", "false"]);
  assert.equal(done.disabled, false);
  assert.deepEqual(sent, [], "marking sends nothing");
  done.click();
  await settle();
  assert.deepEqual(sent, ["1/2, 2/4"]);
  assert.ok([...options, done].every((button) => button.disabled));
  assert.deepEqual(pressed(options), ["true", "true", "false"]);
  assert.equal(turnOf(["a", "b", "c"], new Set(["c", "a"])), "a, c");
});

test("a turn that did not go leaves the buttons as they were, to try again", async () => {
  let goes = false;
  const one = draw({ options: ["Sí", "No"] }, { goes: () => goes });
  one.options[0].click();
  await settle();
  assert.ok(one.options.every((button) => !button.disabled));
  assert.deepEqual(pressed(one.options), [null, null]);
  goes = true;
  one.options[0].click();
  await settle();
  assert.deepEqual(one.sent, ["Sí", "Sí"]);
  assert.ok(one.options.every((button) => button.disabled));

  const several = draw({ options: ["1/2", "2/4"], multiple: true }, { goes: () => false });
  several.options[1].click();
  several.done.click();
  await settle();
  assert.deepEqual(pressed(several.options), ["false", "true"], "what was marked stays marked");
  assert.equal(several.done.disabled, false);
});

test("once the conversation moves on the buttons stay to be read and cannot be pressed", async () => {
  const { view, options, done, sent } = draw({ options: ["1/2", "2/4"], multiple: true });
  options[0].click();
  view.close();
  assert.ok([...options, done].every((button) => button.disabled));
  options[1].click();
  done.click();
  await settle();
  assert.deepEqual(sent, []);

  // Moved on while a tap was on its way: closed, even if that tap did not go.
  let release;
  const late = choicesItem(document, { options: ["Sí", "No"], multiple: false }, {
    language: "es",
    say: (key) => words(key, "es"),
    send: () => new Promise((resolve) => (release = resolve)),
  });
  const buttons = late.item.children[0].children;
  buttons[0].click();
  late.close();
  release(false);
  await settle();
  assert.ok(buttons.every((button) => button.disabled));
});

test("an English session gets its own words; the options are the tutor's own", () => {
  const { view, group, done, note } = draw({ options: ["Yes", "No"], multiple: true }, { language: "en" });
  assert.equal(view.item.lang, "en");
  assert.equal(group.getAttribute("aria-label"), "Tap your answer");
  assert.equal(done.textContent, "Done");
  assert.equal(note.textContent, "You can tap more than one, then “Done”.");
});

// --- the session's page ------------------------------------------------------------

/** A function of app.ts, as written there. */
function source(name) {
  const found = app.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0];
  assert.ok(found, name);
  return found;
}

/** The page's answers to tap with a stand-in room: what it sent, wrote and said went wrong. */
function page({ fails = false } = {}) {
  const transcript = element("ol");
  // Aule's tile, whose state says whether it is listening.
  const tutor = element("div");
  tutor.dataset.state = "listening";
  const sent = [];
  const messages = [];
  // What the page scrolled into sight where the session scrolls (D30).
  const revealed = [];
  const context = {
    progressiveBoard: null,
    // Its own, so one test's keyboard place is not another's.
    document: { createElement: element, activeElement: null },
    choicesOf,
    choicesItem,
    boardOfferKey,
    exerciseChoices,
    keyOf,
    restores,
    words,
    CHAT_TOPIC: "lk.chat",
    choicesNow: null,
    boardQuestion: null,
    answeredChatOffer: null,
    engineBoard: false,
    choicesDrawn: "",
    stepChoices: { key: "", looks: 0 },
    room: {
      localParticipant: {
        sendText: async (text, { topic }) => {
          if (fails) throw new Error("gone");
          sent.push([text, topic]);
        },
      },
    },
    sessionLanguage: () => "es",
    $: (id) => (id === "transcript" ? transcript : id === "tutor" ? tutor : element("p")),
    followTranscript: () => {},
    showChoices: () => revealed.push(context.choicesNow.item),
    showMessage: (text) => messages.push(text),
  };
  const functions = ["item", "closeChoices", "onChoices", "choiceControls", "drawChoices", "restoreChoices", "prepareBoardQuestion", "nextTutorQuestion", "sendTyped"];
  runInNewContext(functions.map(source).join("\n"), context);
  const offer = (value) => context.onChoices({ readAll: async () => (typeof value === "string" ? value : JSON.stringify(value)) });
  return { context, transcript, tutor, sent, messages, revealed, offer };
}

test("the page puts what the tutor offered under its line, and a tap is the student's typed turn", async () => {
  const { context, transcript, sent, revealed, offer } = page();
  await offer({ options: ["Saltos de estrella", "Respiración del globo"], multiple: false });
  const [choices] = transcript.children;
  assert.equal(choices.className, "choices");
  // Where the session scrolls, the page goes as far as the buttons need (D30).
  assert.deepEqual(revealed, [choices]);
  const buttons = choices.children[0].children;
  buttons[1].click();
  await settle();
  // Sent as typed words are, word for word, and written in the conversation as the student's.
  assert.deepEqual(sent, [["Respiración del globo", "lk.chat"]]);
  // Answered, the buttons leave the conversation: the student's own line says what was chosen.
  assert.equal(transcript.children.length, 1);
  const [line] = transcript.children;
  assert.deepEqual([line.textContent, line.dataset.who, line.dataset.name], ["Respiración del globo", "you", "Tú"]);
  assert.equal(context.choicesNow, null);
  // Nothing of them can be pressed, wherever they are kept.
  assert.ok(buttons.every((button) => button.disabled));
});

test("a board and chat offer share one set of controls in either arrival order", async () => {
  const options = ["Escuchar", "Decide una persona"];
  const visual = { kind: "exercise", lines: ["¿Cómo decidimos?"], options };
  for (const boardFirst of [true, false]) {
    const { context, transcript, sent, offer } = page();
    if (!boardFirst) await offer({ options });
    context.prepareBoardQuestion(visual);
    await offer({ options });
    assert.equal(transcript.children.length, 0);
    const board = context.boardQuestion;
    const buttons = board.controls.item.children[0].children;
    buttons[1].click();
    buttons[1].click();
    await settle();
    assert.deepEqual(sent, [["Decide una persona", "lk.chat"]]);
    assert.equal(transcript.children[0].textContent, "Decide una persona");
    await offer({ options });
    context.prepareBoardQuestion(visual);
    assert.equal(context.boardQuestion, board);
    assert.ok(buttons.every(button => button.disabled));
    // The same labels may be offered again after the tutor takes its next turn.
    context.nextTutorQuestion();
    await offer({ options });
    context.prepareBoardQuestion({ ...visual, lines: ["¿Y ahora?"] });
    assert.equal(transcript.children.length, 1);
    assert.equal(context.boardQuestion.controls.open, true);
    assert.notEqual(context.boardQuestion, board);
  }
});

test("the numbered chat offer cannot disable or duplicate the unnumbered board choices", async () => {
  const labels = ["Escuchar al grupo", "Decide una persona"];
  const numbered = labels.map((label, i) => `Opción ${i + 1}: ${label}`);
  const visual = { kind: "exercise", lines: numbered };
  for (const boardFirst of [true, false]) {
    const { context, transcript, sent, offer } = page();
    if (!boardFirst) await offer({options: numbered});
    context.prepareBoardQuestion(visual);
    await offer({options: numbered});
    const buttons = context.boardQuestion.controls.item.children[0].children;
    assert.equal(transcript.children.length, 0);
    assert.deepEqual(buttons.map(b => b.textContent), labels);
    assert.ok(buttons.every(b => !b.disabled));
    buttons[1].click();
    buttons[1].click();
    await settle();
    assert.deepEqual(sent, [["Decide una persona", "lk.chat"]]);
    assert.equal(transcript.children.length, 1);
  }
});

test("board reconciliation preserves an in-flight chat choice and keeps distinct or multiple offers separate", async () => {
  const { context, sent, offer } = page();
  const labels = ["One", "Two"];
  const numbered = ["Option A: One", "Option B: Two"];
  await offer({options: numbered});
  const controls = context.choicesNow;
  const buttons = controls.item.children[0].children;
  buttons[1].click();
  context.prepareBoardQuestion({kind: "exercise", lines: ["Choose"], options: labels});
  assert.equal(context.boardQuestion.controls, controls);
  assert.deepEqual(buttons.map(b => b.textContent), labels);
  assert.ok(buttons.every(b => b.disabled));
  buttons[0].click();
  await settle();
  assert.deepEqual(sent, [["Option B: Two", "lk.chat"]]);
  assert.equal(buttons[1].getAttribute("aria-pressed"), "true");
  for (const other of [
    {options: numbered, multiple: true},
    {options: ["Option A: Two", "Option B: One"]},
    {options: ["Option A: One", "Option C: Two"]},
    {options: ["Option A: One", "Option B: Another"]},
  ]) {
    assert.notEqual(boardOfferKey(choicesOf(other)), controls.boardKey);
    await offer(other);
    assert.ok(context.choicesNow.open);
  }
});

test("a closed or historical board cannot answer again, and an engine card keeps its grading path", () => {
  const { context } = page();
  const visual = { kind: "exercise", lines: ["Choose", "Option A: One", "Option B: Two"] };
  context.prepareBoardQuestion(visual);
  const first = context.boardQuestion;
  context.prepareBoardQuestion({ kind: "exercise", lines: ["Another question"] });
  assert.equal(first.controls.closed, true);
  assert.equal(context.boardQuestion, null);
  context.engineBoard = true;
  context.prepareBoardQuestion(visual);
  assert.equal(context.boardQuestion, null);
  // On the board, the live question shows its own card, and a frame of the history being reviewed never does.
  const { context: live } = page();
  live.prepareBoardQuestion(visual);
  assert.ok(live.boardQuestion);
  const drawing = element("div");
  drawing.replaceChildren = (...nodes) => { drawing.children = nodes; };
  drawing.querySelectorAll = () => [];
  const board = element("figure");
  board.classList = { add() {}, remove() {} };
  live.$ = (id) => (id === "board-drawing" ? drawing : id === "board" ? board : element("div"));
  runInNewContext(source("renderBoardFrame"), live);
  live.renderBoardFrame({ visual, options: null }, false);
  assert.equal(drawing.children.length, 1);
  assert.equal(drawing.children[0], live.boardQuestion.card);
  assert.equal(drawing.innerHTML, undefined);
  live.renderBoardFrame({ visual, options: null }, true, "<svg>earlier</svg>");
  assert.equal(drawing.innerHTML, "<svg>earlier</svg>", "reviewed, the board shows the drawing of that moment");
});

test("a late board reuses an already answered chat offer, and a new question can reuse the same labels", async () => {
  const { context, transcript, sent, offer } = page();
  const options = ["Yes", "No"];
  const visual = { kind: "exercise", lines: ["Agree?"], options };
  await offer({ options });
  transcript.children[0].children[0].children[1].click();
  await settle();
  await offer({ options });
  context.prepareBoardQuestion(visual);
  assert.ok(context.boardQuestion.controls.closed);
  assert.deepEqual(sent, [["No", "lk.chat"]]);
  assert.equal(transcript.children.length, 1);
  context.nextTutorQuestion();
  context.prepareBoardQuestion(visual);
  assert.ok(context.boardQuestion.controls.open);
});

test("newer answers to tap close the ones before, and what is not choices is not drawn", async () => {
  const { context, transcript, sent, offer } = page();
  await offer({ options: ["Sí"] });
  const [first] = transcript.children;
  await offer({ options: ["1/2", "2/4"], multiple: true });
  // The ones before are gone from the conversation, not left under an older question, and
  // cannot be pressed: one «Sí» is never mistaken for another.
  assert.equal(transcript.children.length, 1);
  const [second] = transcript.children;
  assert.notEqual(second, first);
  assert.ok(first.children[0].children.every((button) => button.disabled));
  assert.ok(second.children.find((child) => child.className === "choices-options").children.every((button) => !button.disabled));
  await offer({ options: ["Sí", "Sí"] });
  await offer("not json");
  assert.equal(transcript.children.length, 1);
  // A typed message is the student's turn too: it closes them, and they go.
  assert.equal(await context.sendTyped("ya sé", "you_typed"), true);
  assert.deepEqual(sent, [["ya sé", "lk.chat"]]);
  assert.deepEqual(transcript.children.map((child) => child.dataset.name), ["Tú (escrito)"]);
  assert.equal(context.choicesNow, null);
  assert.ok(second.children.find((child) => child.className === "choices-options").children.every((button) => button.disabled));
});

test("answers taken to the board stay there once answered, and the keyboard's place is not lost with those that go", async () => {
  const options = ["Escuchar", "Decide una persona"];
  const { context, transcript, offer } = page();
  // In the conversation first, then on the board with their exercise: the same buttons.
  await offer({ options });
  const [inConversation] = transcript.children;
  context.prepareBoardQuestion({ kind: "exercise", lines: ["¿Cómo decidimos?"], options });
  assert.equal(transcript.children.length, 0);
  const onBoard = context.boardQuestion.controls.item;
  assert.equal(onBoard, inConversation);
  const list = onBoard.parentNode;
  onBoard.children[0].children[0].click();
  await settle();
  assert.equal(onBoard.parentNode, list, "on the board they stay to be read");
  assert.ok(onBoard.children[0].children.every((button) => button.disabled));
  // The keyboard was on an answer in the conversation when it moved on: its place goes to the
  // conversation itself, not to nowhere.
  context.nextTutorQuestion();
  await offer({ options: ["Sí", "No"] });
  const [again] = transcript.children.filter((child) => child.className === "choices");
  context.document.activeElement = again.children[0].children[1];
  let focused = null;
  transcript.focus = (how) => {
    focused = how;
  };
  context.closeChoices();
  assert.equal(again.parentNode, null);
  assert.equal(focused?.preventScroll, true);
});

test("answers the step carries are drawn from it only when the tutor's message never came", () => {
  const waiting = { key: keyOf({ options: ["Sí", "No"], multiple: false }), looks: 2, showing: false, drawn: "", state: "listening" };
  assert.equal(restores(waiting), true);
  // One look is not enough: the tutor may still be about to send them.
  assert.equal(restores({ ...waiting, looks: 1 }), false);
  // Nor while Aule speaks or thinks, with some showing, with none to draw, or once drawn here.
  for (const state of ["speaking", "thinking", "waiting", "reconnecting", undefined]) {
    assert.equal(restores({ ...waiting, state }), false, String(state));
  }
  assert.equal(restores({ ...waiting, showing: true }), false);
  assert.equal(restores({ ...waiting, key: "" }), false);
  assert.equal(restores({ ...waiting, drawn: waiting.key }), false);
  // The same options offered another way are other choices.
  assert.notEqual(keyOf({ options: ["1/2", "2/4"], multiple: true }), keyOf({ options: ["1/2", "2/4"], multiple: false }));
  assert.equal(keyOf(null), "");
});

test("after a reload the page draws the waiting question's answers from the step, once", async () => {
  const { context, transcript, tutor, sent, offer } = page();
  const carried = { options: ["Saltos de estrella", "Respiración del globo"], multiple: false };
  // The first look only notes them; Aule may be about to send them itself.
  context.restoreChoices(carried);
  assert.equal(transcript.children.length, 0);
  // While Aule speaks they wait.
  tutor.dataset.state = "speaking";
  context.restoreChoices(carried);
  assert.equal(transcript.children.length, 0);
  tutor.dataset.state = "listening";
  context.restoreChoices(carried);
  assert.equal(transcript.children.length, 1);
  const buttons = transcript.children[0].children[0].children;
  assert.deepEqual(buttons.map((button) => button.textContent), carried.options);
  // The tutor's own message for the same question does not draw them twice,
  context.restoreChoices(carried);
  await offer(carried);
  assert.equal(transcript.children.length, 1);
  // and a tap answers as any other.
  buttons[1].click();
  await settle();
  assert.deepEqual(sent, [["Respiración del globo", "lk.chat"]]);
  // Answered, they left the conversation. Until the engine has heard the answer its step still
  // carries them: not drawn again.
  const drawn = () => transcript.children.filter((child) => child.className === "choices").length;
  assert.equal(drawn(), 0);
  context.restoreChoices(carried);
  context.restoreChoices(carried);
  assert.equal(drawn(), 0);
  // Once no question waits, the same answers asked again are a new question.
  context.restoreChoices(undefined);
  context.restoreChoices(carried);
  context.restoreChoices(carried);
  assert.equal(drawn(), 1);
  // What is not choices is never drawn.
  context.restoreChoices(undefined);
  context.restoreChoices({ options: ["Sí", "Sí"] });
  context.restoreChoices({ options: ["Sí", "Sí"] });
  assert.equal(drawn(), 1);
});

test("the step is asked for its answers to tap on every look, and a session's end forgets them", async () => {
  const restored = [];
  const showStep = runInNewContext(
    `let sessionId = "s1", stepAsked = 0, stepShown = 0;
    function showRoute() {}
    function showCard() {}
    function restoreChoices(choices) { restored.push(choices); }
    ${source("showStep")}
    showStep`,
    { restored },
  );
  const carried = { options: ["Sí", "No"] };
  await showStep("s1", { card: null, choices: carried });
  await showStep("s1", { card: null, choices: carried });
  await showStep("s1", { card: null });
  assert.deepEqual(restored, [carried, carried, undefined]);

  // The session's end: nothing offered, drawn or looked at is kept for the next one.
  const elements = new Map();
  const forgotten = {
    choicesNow: { item: {} }, choicesDrawn: "Sí|No", stepChoices: { key: "Sí|No", looks: 3 },
    boardQuestion: null, answeredChatOffer: {}, lines: new Map([["a", {}]]), heldLines: [{}],
    boardFocus: { close() {} }, boardHistory: { reset() {} }, updateBoardPlayback() {}, clearBoardPrint() {},
    boardAnswers: { drawn() {} },
    $: (id) => {
      if (!elements.has(id)) elements.set(id, { id, value: "x", min: "1", textContent: "x", hidden: false, replaceChildren() {}, removeAttribute() {} });
      return elements.get(id);
    },
  };
  runInNewContext(`${source("forgetWords")}\nforgetWords()`, forgotten);
  assert.equal(forgotten.choicesNow, null);
  assert.equal(forgotten.choicesDrawn, "");
  assert.equal(JSON.stringify(forgotten.stepChoices), JSON.stringify({ key: "", looks: 0 }));
  assert.equal(forgotten.answeredChatOffer, null);
});

test("a tap that cannot be sent says so and can be tried again", async () => {
  const { context, transcript, messages, offer } = page({ fails: true });
  await offer({ options: ["Sí", "No"] });
  const buttons = transcript.children[0].children[0].children;
  buttons[0].click();
  await settle();
  assert.deepEqual(messages, ["No se pudo enviar el mensaje."]);
  assert.equal(transcript.children.length, 1, "nothing is written as said");
  assert.ok(buttons.every((button) => !button.disabled));
  assert.ok(context.choicesNow);
});

test("any new line of the conversation closes them; more words of a line already there do not", async () => {
  const { context, transcript, offer } = page();
  Object.assign(context, {
    room: { localParticipant: { identity: "student", trackPublications: new Map() }, remoteParticipants: new Map() },
    lines: new Map(), heldLines: [], manualTurns: false,
    boardHistory: { steps: [], narrate() {} }, aulePosed() {}, plain: (text) => text, spaced: (text) => text,
  });
  runInNewContext(source("onTranscription"), context);
  const say = (id, text) =>
    context.onTranscription({ info: { id, attributes: {} }, async *[Symbol.asyncIterator]() { yield text; } }, { identity: "tutor" }, () => false);
  await offer({ options: ["Sí", "No"] });
  assert.ok(context.choicesNow);
  await say("first", "¿Seguimos?");
  assert.equal(context.choicesNow, null, "a new line closes them");
  assert.ok(!transcript.children.some((child) => child.className === "choices"), "and they leave the conversation");
  await offer({ options: ["Sí", "No"] });
  assert.ok(context.choicesNow);
  await say("first", "¿Seguimos con otra?");
  assert.ok(context.choicesNow, "the same line growing leaves them open");
  // The student's own line closes them only once it was sent: «a tap that cannot be sent» above.
});

test("each answer is a big target in the device's ink, and what was not chosen is dashed once answered", () => {
  const rule = (selector) => css.match(new RegExp(`(?:^|}|\\*\\/)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
  const option = rule(".choice-option");
  assert.match(option, /min-height: 56px;/);
  assert.match(option, /min-width: 88px;/);
  assert.match(option, /border: 2px solid var\(--device-ink\);/);
  assert.match(rule('.choice-option[aria-pressed="true"]'), /background: var\(--device-ink\);/);
  assert.match(rule('.choice-option:disabled:not([aria-pressed="true"])'), /border-style: dashed;/);
  assert.match(rule("#transcript li.choices::before"), /content: none;/);
  assert.match(rule(".choices-options"), /flex-wrap: wrap;/);
});
