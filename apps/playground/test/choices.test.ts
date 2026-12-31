// The answers a student can tap under Aule's question (web/src/choices.ts,
// FIGMA.md D44): what is drawn from what the tutor sent, what a tap sends, and
// how the session's page puts them in the conversation and closes them. The
// page's own functions run against a stand-in for the few elements they touch.
import assert from "node:assert/strict";
import { noTeacher, functionSource, pageScript } from "./support/page-code.ts";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { testWindow } from "./support/dom.ts";
import type { Visual } from "../web/src/board-types.ts";
import { type Choices, TOPIC, boardOfferKey, choicesItem, choicesOf, exerciseChoices, keyOf, layoutOf, restores, turnOf } from "../web/src/choices.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { textWidth } from "../web/src/visuals/design.ts";
import { words } from "../web/src/first-steps.ts";

const app = await pageScript("app.ts");
const css = await readFile(new URL("../public/style.css", import.meta.url), "utf8");
const examples = new URL("../../../contracts/choices/examples/", import.meta.url);

const { document } = testWindow();
const buttonsOf = (item: Element) => [...item.querySelectorAll<HTMLButtonElement>(".choices-options > button")];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The buttons for `choices`, and every turn they sent; `goes` says whether a send goes. */
function draw(choices: Choices, { goes = () => true, language = "es" }: {
  goes?: (text: string) => boolean; language?: string;
} = {}) {
  const sent: string[] = [];
  const view = choicesItem(document, choices, {
    language,
    say: (key) => words(key, language),
    send: async (text) => {
      sent.push(text);
      return goes(text);
    },
  });
  const group = view.item.querySelector(".choices-options");
  assert.ok(group);
  const done = view.item.querySelector<HTMLButtonElement>(".choices-done");
  const note = view.item.querySelector<HTMLElement>(".choices-note");
  return { view, group, options: buttonsOf(view.item), done, note, sent };
}

/** The contrast of two colours written #rrggbb, as WCAG 2 works it out. */
function contrast(...colours: [string, string]) {
  const [light, dark] = colours.map((colour) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const part = parseInt(colour.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return sum + weight * (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
  }, 0)).sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const pressed = (buttons: HTMLButtonElement[]) => buttons.map((button) => button.getAttribute("aria-pressed"));

test("what the tutor sends is drawn only when it follows the contract", () => {
  assert.equal(TOPIC, "aule.choices");
  const files = readdirSync(examples);
  assert.ok(files.length > 0);
  for (const file of files) {
    const example = JSON.parse(readFileSync(new URL(file, examples), "utf8"));
    const read = { options: example.options, multiple: example.multiple ?? false };
    assert.deepEqual(choicesOf(example), example.skip === undefined ? read : { ...read, skip: example.skip }, file);
  }
  // The option that skips the question is named by its place among them.
  assert.ok(files.some((file) => JSON.parse(readFileSync(new URL(file, examples), "utf8")).skip !== undefined));
  assert.deepEqual(choicesOf({ options: ["Sí", "No", "Otra"], skip: 2 }), { options: ["Sí", "No", "Otra"], multiple: false, skip: 2 });
  assert.deepEqual(choicesOf({ options: ["Otra", "Sí"], multiple: true, skip: 0 }), { options: ["Otra", "Sí"], multiple: true, skip: 0 });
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
    // A skip that is not a place among the options: the whole offer is left out, as for any other fault.
    { options: ["Sí", "No"], skip: 2 },
    { options: ["Sí", "No"], skip: -1 },
    { options: ["Sí", "No"], skip: 0.5 },
    { options: ["Sí", "No"], skip: "1" },
    { options: ["Sí", "No"], skip: true },
    { options: ["Sí", "No"], skip: null },
    { options: ["Sí", "No"], skip: "No" },
  ]) {
    assert.equal(choicesOf(wrong), null, JSON.stringify(wrong));
  }
});

test("a live exercise can offer structured or explicitly labelled choices without treating steps as answers", () => {
  const options = ["Escuchar al grupo", "Decide una persona"];
  const lines = ["¿A qué jugamos?"];
  const expected = { choices: { options, multiple: false }, lines };
  const legacy: Visual<"exercise"> = { kind: "exercise", lines: [...lines, "Opción A: Escuchar al grupo", "Opción B: Decide una persona"] };
  assert.deepEqual(exerciseChoices(legacy), expected);
  assert.deepEqual(exerciseChoices({ kind: "exercise", lines, options }), expected);
  assert.deepEqual(exerciseChoices({ ...legacy, options }), expected);
  assert.deepEqual(exerciseChoices({kind: "exercise", lines: [...lines, ...options], options}), expected);
  assert.deepEqual(exerciseChoices({ kind: "exercise", lines: ["Option A: Yes", "Option B: No"] })?.choices.options, ["Yes", "No"]);
  assert.deepEqual(exerciseChoices({kind: "exercise", lines: ["A) Escuchar al grupo", "B) Decide una persona"]})?.choices.options, options);
  assert.deepEqual(exerciseChoices({kind: "exercise", lines: ["Opción 1: Escuchar al grupo", "Opción 2: Decide una persona"]})?.choices.options, options);
  for (const other of [
    { kind: "exercise", lines: ["1. Escuchar", "2. Votar"] },
    { kind: "exercise", lines: [...legacy.lines, "Explica las dos opciones."] },
    { kind: "exercise", lines: ["Opción A: Sí", "Opción C: No"] },
    { kind: "exercise", lines: ["Opción A: Sí", "Opción A: Sí"] },
    { kind: "exercise", lines, options: ["Sí", "Sí"] },
    { kind: "code", lines: legacy.lines },
  ] satisfies Visual[]) assert.equal(exerciseChoices(other), null);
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
  assert.ok(done && note);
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
  const one = draw({ options: ["Sí", "No"], multiple: false }, { goes: () => goes });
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
  assert.ok(several.done);
  several.done.click();
  await settle();
  assert.deepEqual(pressed(several.options), ["false", "true"], "what was marked stays marked");
  assert.equal(several.done.disabled, false);
});

test("once the conversation moves on the buttons stay to be read and cannot be pressed", async () => {
  const { view, options, done, sent } = draw({ options: ["1/2", "2/4"], multiple: true });
  options[0].click();
  assert.ok(done);
  view.close();
  assert.ok([...options, done].every((button) => button.disabled));
  options[1].click();
  done.click();
  await settle();
  assert.deepEqual(sent, []);

  // Moved on while a tap was on its way: closed, even if that tap did not go.
  const sending = Promise.withResolvers<boolean>();
  const late = choicesItem(document, { options: ["Sí", "No"], multiple: false }, {
    language: "es",
    say: (key) => words(key, "es"),
    send: () => sending.promise,
  });
  const buttons = buttonsOf(late.item);
  buttons[0].click();
  late.close();
  sending.resolve(false);
  await settle();
  assert.ok(buttons.every((button) => button.disabled));
});

test("an English session gets its own words; the options are the tutor's own", () => {
  const { view, group, done, note } = draw({ options: ["Yes", "No"], multiple: true }, { language: "en" });
  assert.ok(done && note);
  assert.equal(view.item.lang, "en");
  assert.equal(group.getAttribute("aria-label"), "Tap your answer");
  assert.equal(done.textContent, "Done");
  assert.equal(note.textContent, "You can tap more than one, then “Done”.");
});

// --- the session's page ------------------------------------------------------------

const source = (name: string) => functionSource(app, name);

type Controls = ReturnType<typeof choicesItem>;
type BoardQuestion = { controls: Controls; card: HTMLElement; current: boolean; key: string; offerKey: string };
type ChoiceActions = {
  onChoices(reader: { readAll(): Promise<string> }): Promise<void>;
  closeChoices(): void;
  restoreChoices(value: unknown): void;
  nextTutorQuestion(): void;
  prepareBoardQuestion(visual: Visual): void;
  sendTyped(text: string, label: string): Promise<boolean>;
};

/** The page's answers to tap with a stand-in room: what it sent, wrote and said went wrong. */
function page({ fails = false } = {}) {
  // Its own page, so one test's keyboard place is not another's.
  const { document } = testWindow();
  const transcript = document.createElement("ol");
  document.body.append(transcript);
  // Aule's tile, whose state says whether it is listening.
  const tutor = document.createElement("div");
  tutor.dataset.state = "listening";
  const sent: [string, string][] = [];
  const messages: string[] = [];
  // What the page scrolled into sight where the session scrolls (D30).
  const revealed: HTMLElement[] = [];
  const state = {
    ...noTeacher,
    progressiveBoard: null,
    document,
    choicesOf,
    choicesItem,
    boardOfferKey,
    exerciseChoices,
    keyOf,
    restores,
    words,
    CHAT_TOPIC: "lk.chat",
    choicesNow: null as Controls | null,
    boardQuestion: null as BoardQuestion | null,
    answeredChatOffer: null,
    engineBoard: false,
    choicesDrawn: "",
    stepChoices: { key: "", looks: 0 },
    room: {
      localParticipant: {
        sendText: async (text: string, { topic }: { topic: string }) => {
          if (fails) throw new Error("gone");
          sent.push([text, topic]);
        },
      },
    },
    sessionLanguage: () => "es",
    $: (id: string): HTMLElement => (id === "transcript" ? transcript : id === "tutor" ? tutor : document.createElement("p")),
    followTranscript: () => {},
    showChoices: () => revealed.push(state.choicesNow!.item),
    showMessage: (text: string) => messages.push(text),
  };
  const functions = ["item", "closeChoices", "onChoices", "choiceControls", "drawChoices", "restoreChoices", "prepareBoardQuestion", "nextTutorQuestion", "sendTyped"];
  const actions: ChoiceActions = runInNewContext(`${functions.map(source).join("\n")}\n({ ${functions.join(", ")} })`, state);
  const context = Object.assign(state, actions);
  const offer = (value: unknown) => context.onChoices({ readAll: async () => (typeof value === "string" ? value : JSON.stringify(value)) });
  return { context, transcript, tutor, sent, messages, revealed, offer };
}

test("the page puts what the tutor offered under its line, and a tap is the student's typed turn", async () => {
  const { context, transcript, sent, revealed, offer } = page();
  await offer({ options: ["Saltos de estrella", "Respiración del globo"], multiple: false });
  const [choices] = transcript.children;
  assert.equal(choices.className, "choices");
  // Where the session scrolls, the page goes as far as the buttons need (D30).
  assert.deepEqual(revealed, [choices]);
  const buttons = buttonsOf(choices);
  buttons[1].click();
  await settle();
  // Sent as typed words are, word for word, and written in the conversation as the student's.
  assert.deepEqual(sent, [["Respiración del globo", "lk.chat"]]);
  // Answered, the buttons leave the conversation: the student's own line says what was chosen.
  assert.equal(transcript.children.length, 1);
  const line = transcript.querySelector("li")!;
  assert.deepEqual([line.textContent, line.dataset.who, line.dataset.name], ["Respiración del globo", "you", "Tú"]);
  assert.equal(context.choicesNow, null);
  // Nothing of them can be pressed, wherever they are kept.
  assert.ok(buttons.every((button) => button.disabled));
});

test("a board and chat offer share one set of controls in either arrival order", async () => {
  const options = ["Escuchar", "Decide una persona"];
  const visual: Visual<"exercise"> = { kind: "exercise", lines: ["¿Cómo decidimos?"], options };
  for (const boardFirst of [true, false]) {
    const { context, transcript, sent, offer } = page();
    if (!boardFirst) await offer({ options });
    context.prepareBoardQuestion(visual);
    await offer({ options });
    assert.equal(transcript.children.length, 0);
    const board = context.boardQuestion;
    assert.ok(board);
    const buttons = buttonsOf(board.controls.item);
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
    assert.equal(context.boardQuestion!.controls.open, true);
    assert.notEqual(context.boardQuestion, board);
  }
});

test("the numbered chat offer cannot disable or duplicate the unnumbered board choices", async () => {
  const labels = ["Escuchar al grupo", "Decide una persona"];
  const numbered = labels.map((label, i) => `Opción ${i + 1}: ${label}`);
  const visual: Visual<"exercise"> = { kind: "exercise", lines: numbered };
  for (const boardFirst of [true, false]) {
    const { context, transcript, sent, offer } = page();
    if (!boardFirst) await offer({options: numbered});
    context.prepareBoardQuestion(visual);
    await offer({options: numbered});
    const buttons = buttonsOf(context.boardQuestion!.controls.item);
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
  assert.ok(controls);
  const buttons = buttonsOf(controls.item);
  buttons[1].click();
  context.prepareBoardQuestion({kind: "exercise", lines: ["Choose"], options: labels});
  assert.equal(context.boardQuestion!.controls, controls);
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
    assert.ok(context.choicesNow?.open);
  }
});

test("a closed or historical board cannot answer again, and an engine card keeps its grading path", () => {
  const { context } = page();
  const visual: Visual<"exercise"> = { kind: "exercise", lines: ["Choose", "Option A: One", "Option B: Two"] };
  context.prepareBoardQuestion(visual);
  const first = context.boardQuestion;
  assert.ok(first);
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
  const drawing = live.document.createElement("div");
  const board = live.document.createElement("figure");
  live.$ = (id) => (id === "board-drawing" ? drawing : id === "board" ? board : live.document.createElement("div"));
  const renderBoardFrame: (frame: { visual: Visual; options: null }, reviewing: boolean, snapshot?: string) => void =
    runInNewContext(`${source("renderBoardFrame")}\nrenderBoardFrame`, live);
  renderBoardFrame({ visual, options: null }, false);
  assert.equal(drawing.children.length, 1);
  assert.equal(drawing.children[0], live.boardQuestion.card);
  assert.equal(drawing.innerHTML, live.boardQuestion.card.outerHTML);
  renderBoardFrame({ visual, options: null }, true, "<svg>earlier</svg>");
  assert.equal(drawing.innerHTML, "<svg>earlier</svg>", "reviewed, the board shows the drawing of that moment");
});

test("a late board reuses an already answered chat offer, and a new question can reuse the same labels", async () => {
  const { context, transcript, sent, offer } = page();
  const options = ["Yes", "No"];
  const visual: Visual<"exercise"> = { kind: "exercise", lines: ["Agree?"], options };
  await offer({ options });
  buttonsOf(transcript.children[0])[1].click();
  await settle();
  await offer({ options });
  context.prepareBoardQuestion(visual);
  assert.ok(context.boardQuestion!.controls.closed);
  assert.deepEqual(sent, [["No", "lk.chat"]]);
  assert.equal(transcript.children.length, 1);
  context.nextTutorQuestion();
  context.prepareBoardQuestion(visual);
  assert.ok(context.boardQuestion!.controls.open);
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
  assert.ok(buttonsOf(first).every((button) => button.disabled));
  assert.ok(buttonsOf(second).every((button) => !button.disabled));
  await offer({ options: ["Sí", "Sí"] });
  await offer("not json");
  assert.equal(transcript.children.length, 1);
  // A typed message is the student's turn too: it closes them, and they go.
  assert.equal(await context.sendTyped("ya sé", "you_typed"), true);
  assert.deepEqual(sent, [["ya sé", "lk.chat"]]);
  assert.deepEqual([...transcript.children].map((child) => child.getAttribute("data-name")), ["Tú (escrito)"]);
  assert.equal(context.choicesNow, null);
  assert.ok(buttonsOf(second).every((button) => button.disabled));
});

test("answers taken to the board stay there once answered, and the keyboard's place is not lost with those that go", async () => {
  const options = ["Escuchar", "Decide una persona"];
  const { context, transcript, offer } = page();
  // In the conversation first, then on the board with their exercise: the same buttons.
  await offer({ options });
  const [inConversation] = transcript.children;
  context.prepareBoardQuestion({ kind: "exercise", lines: ["¿Cómo decidimos?"], options });
  assert.equal(transcript.children.length, 0);
  const onBoard = context.boardQuestion!.controls.item;
  assert.equal(onBoard, inConversation);
  const list = onBoard.parentNode;
  buttonsOf(onBoard)[0].click();
  await settle();
  assert.equal(onBoard.parentNode, list, "on the board they stay to be read");
  assert.ok(buttonsOf(onBoard).every((button) => button.disabled));
  // The keyboard was on an answer in the conversation when it moved on: its place goes to the
  // conversation itself, not to nowhere.
  context.nextTutorQuestion();
  await offer({ options: ["Sí", "No"] });
  const [again] = [...transcript.children].filter((child) => child.className === "choices");
  const button = buttonsOf(again)[1];
  button.focus();
  assert.equal(context.document.activeElement, button);
  const focused: (FocusOptions | undefined)[] = [];
  transcript.focus = (how) => { focused.push(how); };
  context.closeChoices();
  assert.equal(again.parentNode, null);
  assert.equal(focused.at(-1)?.preventScroll, true);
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
  const buttons = buttonsOf(transcript.children[0]);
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
  const drawn = () => [...transcript.children].filter((child) => child.className === "choices").length;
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
  const restored: (Partial<Choices> | undefined)[] = [];
  const showStep = runInNewContext(
    `let sessionId = "s1", stepAsked = 0, stepShown = 0, firstMeeting = false;
    const FIRST_MEETING = new Set();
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
    boardAnswers: { drawn() {} }, cardInfo: { show() {} },
    $: (id: string) => {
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
  const buttons = buttonsOf(transcript.children[0]);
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
    boardHistory: { steps: [], narrate() {} }, aulePosed() {}, writeOnce() {}, plain: (text: string) => text, spaced: (text: string) => text,
  });
  const onTranscription: (
    reader: AsyncIterable<string> & { info: { id: string; attributes: Record<string, string> } },
    sender: { identity: string }, isTutor: () => boolean,
  ) => Promise<void> = runInNewContext(`${source("onTranscription")}\nonTranscription`, context);
  const say = (id: string, text: string) =>
    onTranscription({ info: { id, attributes: {} }, async *[Symbol.asyncIterator]() { yield text; } }, { identity: "tutor" }, () => false);
  await offer({ options: ["Sí", "No"] });
  assert.ok(context.choicesNow);
  await say("first", "¿Seguimos?");
  assert.equal(context.choicesNow, null, "a new line closes them");
  assert.ok(![...transcript.children].some((child) => child.className === "choices"), "and they leave the conversation");
  await offer({ options: ["Sí", "No"] });
  assert.ok(context.choicesNow);
  await say("first", "¿Seguimos con otra?");
  assert.ok(context.choicesNow, "the same line growing leaves them open");
  // The student's own line closes them only once it was sent: «a tap that cannot be sent» above.
});

test("each answer is a big target in the device's ink, and what was not chosen is dashed once answered", () => {
  const rule = (selector: string) => css.match(new RegExp(`(?:^|}|\\*\\/)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
  const option = rule(".choice-option");
  assert.match(option, /min-height: 56px;/);
  assert.match(option, /min-width: 88px;/);
  assert.match(option, /border: 2px solid var\(--device-ink\);/);
  assert.match(rule('.choice-option[aria-pressed="true"]'), /background: var\(--device-ink\);/);
  assert.match(rule('.choice-option:disabled:not([aria-pressed="true"])'), /border-style: dashed;/);
  assert.match(rule("#transcript li.choices::before"), /content: none;/);
  assert.match(rule(".choices-options"), /flex-wrap: wrap;/);
});

// --- the conversation's tiles (FIGMA.md D82) ---------------------------------------------------

// The sheet without its comments, and what its rules say: every body written for exactly
// `selector`, anywhere in `within`.
const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
const rulesIn = (text: string) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({ selectors: selectors.split(",").map((one) => one.trim()), body }));
const bodies = (selector: string, within = plain) =>
  rulesIn(within).filter(({ selectors }) => selectors.includes(selector)).map(({ body }) => body).join("\n");
/** What the block that `header` opens holds, of those blocks the one whose first rule is for `first`. */
function block(header: string, first: string) {
  const found = plain.split(`${header} {`).slice(1).find((part) => part.trimStart().startsWith(first));
  assert.ok(found, `${header} with ${first}`);
  // The sheet is as written (vite.config.ts): a block ends at the first brace on a line's start.
  return found.slice(0, found.indexOf("\n}"));
}

test("the tiles' layout is reckoned from the answers' words, and again from the board's own (D82)", () => {
  // How wide the widest word is drawn, in ems: each character by the board's table of widths
  // (textWidth, visuals/design.ts) and a hundredth more. «No»: 0.77 and 0.6, and two hundredths.
  assert.deepEqual(layoutOf(["Sí", "No"]), { word: 1.39, long: false });
  for (const word of ["No", "Multiplicar", "¿Cuál?", "3,1416"]) {
    assert.equal(layoutOf([word]).word, (Math.round(textWidth(word, 1) * 100) + [...word].length) / 100, word);
  }
  // And what the font sets some pairs further apart, for each f (a tenth) and each j (four hundredths).
  assert.equal(layoutOf(["fifa"]).word, (Math.round(textWidth("fifa", 1) * 100) + 4 + 2 * 10) / 100);
  assert.equal(layoutOf(["fifa"]).word, 1.91);
  assert.equal(layoutOf(["Jujuy"]).word, (Math.round(textWidth("Jujuy", 1) * 100) + 5 + 2 * 4) / 100);
  assert.deepEqual(layoutOf(["Un cuadrilátero", "Ñandú"]), { word: 6.31, long: true });
  assert.deepEqual(layoutOf(["illi", "Mmw"]), { word: 2.81, long: false });
  assert.deepEqual(layoutOf([]), { word: 0, long: false });
  // A hyphen between two letters ends a word as a space does, and stays with the word before it.
  assert.deepEqual(layoutOf(["medio-litro", "1/2"]), { word: 3.51, long: false });
  // A line does not end at a sign before its number, nor at the spaces that hold a number's
  // thousands together: each is reckoned whole.
  assert.equal(layoutOf(["-1000"]).word, 2.68);
  assert.equal(layoutOf(["a-5"]).word, 1.52);
  assert.equal(layoutOf(["10\u202f000\u202f000"]).word, 4.9);
  assert.equal(layoutOf(["10 000 000"]).word, 1.74);
  // A letter the board's table does not list counts as one em.
  assert.equal(layoutOf(["日本語"]).word, 3.03);
  // The reckoning is never under what the font draws, and little over it (Source Serif 4 at the
  // tiles' weight, 600: its own widths in ems, measured from the file the page serves; a browser
  // measures them again on the page, test/browser/session-layout.spec.ts).
  for (const [word, drawn] of [
    ["Multiplicar", 5.433], ["Hamburguesa", 6.811], ["Anaranjado", 5.66], ["Paralelogramo", 7.132], ["Equivalentes", 6.21], ["1/2", 1.46],
    ["AVATAR", 3.8], ["WWWWWWWWWW", 10.229], ["Mmmmmmmmmm", 9.588], ["illiterally", 4.509], ["1000000", 3.833],
    // Pairs the font sets further apart than their two characters.
    ["fV", 1.2], ["f)", 0.874], ["(j", 0.792], ["¿juegas?", 3.984], ["(golf)", 2.735], ["difícil", 2.902],
  ] as const) {
    const { word: reckoned } = layoutOf([word]);
    assert.ok(reckoned >= drawn && reckoned <= drawn * 1.14, `${word}: ${reckoned} for ${drawn}`);
  }
  // Long is more than fourteen letters, spaces and all; the spaces around an answer are not its own.
  assert.equal(layoutOf(["Catorce letras"]).long, false);
  assert.equal(layoutOf(["  Catorce letras  "]).long, false);
  assert.equal(layoutOf(["Quince letras y"]).long, true);

  const { view } = draw({ options: ["Rojo", "Azul marino"], multiple: false });
  const group = view.item.querySelector<HTMLElement>(".choices-options");
  assert.ok(group);
  assert.equal(group.style.getPropertyValue("--tile-word"), "3.7");
  assert.equal(group.hasAttribute("data-long"), false);
  // The board's own wording, when the same answers move there, is reckoned too.
  view.useBoardLabels(["Rojo", "Azul marino muy oscuro"]);
  assert.equal(group.style.getPropertyValue("--tile-word"), "3.7");
  assert.equal(group.hasAttribute("data-long"), true);
  view.useBoardLabels(["Rojo", "Anaranjado"]);
  assert.equal(group.style.getPropertyValue("--tile-word"), "5.95");
  assert.equal(group.hasAttribute("data-long"), false);
  // Nothing else of the buttons changes: the board draws the same ones its own way.
  assert.deepEqual(buttonsOf(view.item).map((button) => [button.className, button.childElementCount]), [["choice-option", 0], ["choice-option", 0]]);
});

test("the option that skips the question is not an answer: it comes after them, and one tap sends its words (D82)", async () => {
  // After an odd number of answers it is in their group, in the place the last one leaves free.
  const odd = draw({ options: ["Sumar", "Restar", "Multiplicar", "Otra pregunta"], multiple: false, skip: 3 });
  assert.deepEqual(odd.options.map((button) => [button.textContent, button.className]), [
    ["Sumar", "choice-option"], ["Restar", "choice-option"], ["Multiplicar", "choice-option"], ["Otra pregunta", "choice-option choice-skip"],
  ]);
  assert.equal(odd.view.item.querySelectorAll(".choice-skip").length, 1);
  // Its words do not count for the tiles' layout: it is not one.
  assert.deepEqual([(odd.group as HTMLElement).style.getPropertyValue("--tile-word"), odd.group.hasAttribute("data-long")], [String(layoutOf(["Sumar", "Restar", "Multiplicar"]).word), false]);
  // A tap answers with its words, as any other; it is marked as what was chosen, and nothing can be pressed.
  odd.options[3].click();
  await settle();
  assert.deepEqual(odd.sent, ["Otra pregunta"]);
  assert.deepEqual(pressed(odd.options), ["false", "false", "false", "true"]);
  assert.ok(odd.options.every((button) => button.disabled));

  // After an even number it is under their group, in a row of its own; wherever it was offered,
  // the answers keep their order and it comes last.
  const even = draw({ options: ["Otra pregunta", "Sí", "No"], multiple: false, skip: 0 });
  assert.deepEqual(even.options.map((button) => [button.textContent, button.className]), [["Sí", "choice-option"], ["No", "choice-option"]]);
  const under = even.group.nextElementSibling as HTMLButtonElement;
  assert.deepEqual([under.tagName, under.className, under.textContent, under.type], ["BUTTON", "choice-option choice-skip", "Otra pregunta", "button"]);
  assert.equal(even.view.item.lastElementChild, under);
  even.options[1].click();
  await settle();
  assert.deepEqual(even.sent, ["No"]);
  assert.deepEqual([under.disabled, under.getAttribute("aria-pressed")], [true, "false"]);

  // With no skip nothing is marked as one, whatever the options say.
  const none = draw({ options: ["Sí", "No", "Otra pregunta"], multiple: false });
  assert.equal(none.view.item.querySelector(".choice-skip"), null);
  assert.deepEqual(none.options.map((button) => button.className), ["choice-option", "choice-option", "choice-option"]);
});

test("among several to mark, the one that skips is never marked: its tap sends its words alone, and a send that fails leaves it as it was (D82)", async () => {
  let goes = false;
  const { view, group, options, done, sent } = draw({ options: ["Rojo", "Mesa", "Verde", "Otra pregunta"], multiple: true, skip: 3 }, { goes: () => goes });
  const skip = options[3];
  assert.equal(skip.className, "choice-option choice-skip");
  // The answers are toggles; the skip is a plain button, after them in their group and before «Listo».
  assert.deepEqual(pressed(options), ["false", "false", "false", null]);
  assert.equal(group.nextElementSibling, done);
  options[0].click();
  options[2].click();
  assert.deepEqual(pressed(options), ["true", "false", "true", null]);
  // It did not go: the marks are as they were, and the skip is still no toggle.
  skip.click();
  await settle();
  assert.deepEqual(sent, ["Otra pregunta"]);
  assert.deepEqual(pressed(options), ["true", "false", "true", null]);
  assert.ok(options.every((button) => !button.disabled));
  assert.equal(view.open, true);
  // It goes: its words alone, whatever was marked.
  goes = true;
  skip.click();
  await settle();
  assert.deepEqual(sent, ["Otra pregunta", "Otra pregunta"]);
  assert.deepEqual(pressed(options), ["false", "false", "false", "true"]);
  assert.equal(view.closed, true);
});

test("in the conversation the answers are a grid of two equal columns of tiles with body (D82)", () => {
  // As wide as the conversation's column, and asked how wide that is.
  const item = bodies("#transcript li.choices");
  assert.match(item, /justify-self: stretch;/);
  assert.match(item, /container: answers \/ inline-size;/);
  const grid = bodies("#transcript .choices-options");
  for (const said of [
    "display: grid;", "gap: 12px 8px;", "grid-auto-rows: 1fr;", "padding-bottom: 4px;", "font: 600 17px/1.2 var(--serif);",
    "--tile-pad: 14px;", "--tile-shape-size: 20px;", "--tile-shape-gap: 9px;",
    // Two columns, each no less than a pixel under its half; one where the longest word needs more.
    "grid-template-columns: repeat(auto-fill, minmax(min(100%, max(50% - 5px, var(--tile-word) * 1em + 2 * var(--tile-pad) + var(--tile-shape-size) + var(--tile-shape-gap))), 1fr));",
  ]) assert.ok(grid.includes(said), said);

  const tile = bodies("#transcript .choice-option");
  for (const said of [
    "min-height: 54px;", "min-width: 0;", "padding: 10px var(--tile-pad);", "border: 0;", "border-radius: 14px;",
    "background: var(--tile-fill);", "color: var(--device-ink);", "font: inherit;", "text-align: start;",
    // Its body: the edge under it and the light line inside its top.
    "box-shadow: 0 4px 0 var(--tile-rim), var(--tile-light);", "--tile-light: inset 0 1px 0 rgb(255 255 255 / 0.45);", "--tile-rim: var(--tile-edge);",
  ]) assert.ok(tile.includes(said), said);
  // The edge and the 4 px a tile travels are its own to press.
  assert.match(bodies("#transcript .choice-option::after"), /position: absolute;\s*inset: -4px 0;/);
});

test("by its place a tile takes one of the page's four colours and a shape of its own, then again from the first (D82)", () => {
  const places = [
    ["#transcript .choice-option", "orange", "circle"],
    ["#transcript .choice-option:nth-child(4n + 2)", "blue", "path"],
    ["#transcript .choice-option:nth-child(4n + 3)", "green", "rect"],
    ["#transcript .choice-option:nth-child(4n + 4)", "pink", "path"],
  ];
  const shapes = places.map(([selector, tone, drawn]) => {
    const body = bodies(selector);
    for (const [name, token] of [["fill", `--tone-${tone}`], ["tint", `--tone-${tone}-tint`], ["edge", `--tone-${tone}-edge`]]) {
      assert.ok(body.includes(`--tile-${name}: var(${token});`), `${selector}: ${name}`);
    }
    const shape = body.match(/--tile-shape: (url\("data:image\/svg\+xml,[^"]+"\));/)?.[1];
    assert.ok(shape?.includes(`%3C${drawn} `), `${selector} draws a ${drawn}`);
    return shape;
  });
  assert.equal(new Set(shapes).size, 4);
  // The colours are the page's own, the ones a family's notebooks have: no second palette.
  const root = bodies(":root");
  for (const [token, value] of [
    ["--tone-orange", "#e9ad6d"], ["--tone-blue", "#94bde1"], ["--tone-green", "#99be8e"], ["--tone-pink", "#e4a1b0"],
    ["--tone-orange-tint", "#fff0da"], ["--tone-blue-tint", "#e8f2fc"], ["--tone-green-tint", "#eaf3e3"], ["--tone-pink-tint", "#fcebec"],
    ["--tone-orange-edge", "#c4873f"], ["--tone-blue-edge", "#6394c2"], ["--tone-green-edge", "#6f9a63"], ["--tone-pink-edge", "#c67a8c"],
    ["--tone-orange-outline", "#a9702c"], ["--tone-blue-outline", "#4d7eab"], ["--tone-green-outline", "#557f4a"], ["--tone-pink-outline", "#ad5f72"],
  ]) {
    assert.ok(root.includes(`${token}: ${value};`), token);
    // The line around a chart's bar (D93) is told from the board's white and from the enlarged board's paper.
    if (token.endsWith("-outline")) for (const ground of ["#ffffff", "#fbfaf6"]) assert.ok(contrast(value, ground) >= 3, `${token} on ${ground}`);
  }
  for (const tone of ["orange", "blue", "green", "pink"]) {
    assert.match(plain, new RegExp(`--cover: var\\(--tone-${tone}-tint\\);\\s*--binding: var\\(--tone-${tone}\\);`), `a notebook in ${tone}`);
  }
  assert.doesNotMatch(plain, /--(?:binding|cover): #/);
  // The shape is drawn before the words, in their colour, and is kept where colours are forced.
  const shape = bodies("#transcript .choice-option::before");
  assert.match(shape, /width: var\(--tile-shape-size\);\s*height: var\(--tile-shape-size\);\s*background: currentColor;/);
  assert.match(shape, /-webkit-mask: var\(--tile-shape\) center \/ contain no-repeat;\s*mask: var\(--tile-shape\) center \/ contain no-repeat;\s*forced-color-adjust: none;/);
});

test("a tile's states hold without colour alone: pressed goes down, chosen comes back up with a line and a check, the rest is flat and quiet (D82)", () => {
  assert.match(bodies("#transcript .choice-option:active:not(:disabled)"), /transform: translateY\(3px\);\s*box-shadow: 0 1px 0 var\(--tile-rim\)/);
  const chosen = bodies('#transcript .choice-option[aria-pressed="true"]');
  assert.match(chosen, /--tile-shape: var\(--check-round\);\s*box-shadow: 0 4px 0 var\(--tile-rim\), inset 0 0 0 3px var\(--tile-rim\);/);
  // No dashes on what cannot be pressed (D14): a tile is no device button.
  const rest = bodies('#transcript .choice-option:disabled:not([aria-pressed="true"])', plain.slice(0, plain.indexOf("@container answers")));
  assert.match(rest, /^\s*background: var\(--tile-tint\);\s*box-shadow: none;\s*color: var\(--muted\);\s*$/);

  // Where colours are forced, a line around each tile, and the shape in a colour the system gives.
  const forced = block("@media (forced-colors: active)", "#transcript .choice-option");
  assert.match(bodies("#transcript .choice-option", forced), /border: 2px solid ButtonText;/);
  assert.match(bodies("#transcript .choice-option::before", forced), /background: ButtonText;/);
  // A chosen tile names every colour it has, and the browser forces none: left to it, the words
  // get a plate of the page's colour under them, which HighlightText may not show on.
  assert.match(bodies('#transcript .choice-option[aria-pressed="true"]', forced), /forced-color-adjust: none;\s*border-color: Highlight;\s*outline-color: CanvasText;\s*background: Highlight;\s*box-shadow: none;\s*color: HighlightText;/);
  assert.match(bodies("#transcript .choice-skip", forced), /forced-color-adjust: auto;[^}]*background: none;\s*color: CanvasText;/);
  assert.match(bodies('#transcript .choice-skip[aria-pressed="true"]::before', forced), /background: CanvasText;/);
  assert.match(bodies('#transcript .choice-option[aria-pressed="true"]::before', forced), /background: HighlightText;/);
  assert.match(bodies('#transcript .choice-option:disabled:not([aria-pressed="true"])', forced), /border-style: dashed;\s*border-color: GrayText;\s*color: GrayText;/);
  // More contrast asked for: the tint, an ink line and an ink edge; chosen is ink, as Seleccionada.
  const contrast = block("@media (prefers-contrast: more)", "#transcript .choice-option");
  assert.match(bodies("#transcript .choice-option", contrast), /--tile-rim: var\(--device-ink\);[\s\S]*border: 2px solid var\(--device-ink\);\s*background: var\(--tile-tint\);/);
  assert.match(bodies('#transcript .choice-option[aria-pressed="true"]', contrast), /background: var\(--device-ink\);\s*color: var\(--device-paper\);/);
  assert.match(bodies('#transcript .choice-option:disabled:not([aria-pressed="true"])', contrast), /border-style: dashed;/);
  // Less motion asked for: no state moves a tile.
  const still = block("@media (prefers-reduced-motion: reduce)", "#transcript .choice-option");
  for (const selector of ["#transcript .choice-option", '#transcript .choice-option[aria-pressed="true"]', "#transcript .choice-option:active:not(:disabled)"]) {
    assert.match(bodies(selector, still), /transform: none;\s*transition: none;/, selector);
  }
});

test("the one that skips is quiet words under a line, with no tile, no shape and no colour of its own (D82)", () => {
  const skip = bodies("#transcript .choice-skip", plain.slice(0, plain.indexOf("@container answers")));
  for (const said of [
    "justify-content: center;", "min-height: 44px;", "background: none;", "box-shadow: none;", "color: var(--muted);",
    "font: 600 16px/1.2 var(--serif);", "text-align: center;", "text-decoration: underline;",
  ]) assert.ok(skip.includes(said), said);
  // Its rules come after the tiles' own, which they undo: one of the same weight wins by coming later.
  const after = (later: string, earlier: string) => assert.ok(plain.indexOf(`${later} {`) > plain.indexOf(`${earlier} {`), later);
  after("#transcript .choice-skip", "#transcript .choice-option");
  after("#transcript .choice-skip::before", "#transcript .choice-option::before");
  after('#transcript .choice-skip[aria-pressed="true"]', '#transcript .choice-option[aria-pressed="true"]');
  after("#transcript .choice-skip:active:not(:disabled)", "#transcript .choice-option:active:not(:disabled)");
  after('#transcript .choice-skip:disabled:not([aria-pressed="true"])', '#transcript .choice-option:disabled:not([aria-pressed="true"])');
  after('#transcript .choice-skip:hover:not(:active):not(:disabled):not([aria-pressed="true"])', '#transcript .choice-option:hover:not(:active):not(:disabled):not([aria-pressed="true"])');
  assert.match(bodies("#transcript .choice-skip::before", plain.slice(0, plain.indexOf("@container answers"))), /content: none;/);
  // Pressed or chosen it does not move, and has no edge; pressed, a heavier line under ink words;
  // chosen, its words are ink with a check before them.
  assert.match(bodies("#transcript .choice-skip:active:not(:disabled)", plain.slice(0, plain.indexOf("@container answers"))), /text-decoration-thickness: 2px;/);
  for (const state of ['#transcript .choice-skip[aria-pressed="true"]', "#transcript .choice-skip:active:not(:disabled)"]) {
    assert.match(bodies(state, plain.slice(0, plain.indexOf("@container answers"))), /transform: none;\s*box-shadow: none;\s*color: var\(--device-ink\);/, state);
  }
  assert.match(bodies('#transcript .choice-skip[aria-pressed="true"]::before', plain.slice(0, plain.indexOf("@container answers"))), /content: "";\s*width: 18px;\s*height: 18px;/);
  // Passed over for an answer: no line under words that cannot be pressed.
  assert.match(bodies('#transcript .choice-skip:disabled:not([aria-pressed="true"])', plain.slice(0, plain.indexOf("@container answers"))), /background: none;\s*text-decoration: none;/);
  // With more contrast or forced colours it is still words alone: no line around it and no fill.
  for (const header of ["@media (prefers-contrast: more)", "@media (forced-colors: active)"]) {
    const within = block(header, "#transcript .choice-option");
    const body = bodies("#transcript .choice-skip", within);
    assert.match(body, /border: 0;\s*background: none;/, header);
    assert.ok(within.indexOf("#transcript .choice-skip,") > within.lastIndexOf("#transcript .choice-option"), `${header}: after the tiles' rules`);
  }
});

test("a narrow column tightens the tiles and lists long answers one under another; nothing a child reads there is under 14 px (D82)", () => {
  const narrow = block("@container answers (max-width: 319.98px)", "#transcript .choices-options");
  assert.match(bodies("#transcript .choices-options", narrow), /--tile-pad: 12px;\s*--tile-shape-size: 18px;\s*--tile-shape-gap: 8px;\s*font-size: 16px;/);
  assert.match(bodies("#transcript .choices-options[data-long]", narrow), /grid-template-columns: minmax\(0, 1fr\);/);
  // Every size the answers' rules set: 17 px, 16 for the one that skips, and 16 where the column is narrow.
  const sizes = rulesIn(plain)
    .filter(({ selectors }) => selectors.some((selector) => selector.startsWith("#transcript .choice")))
    .flatMap(({ body }) => [...body.matchAll(/font(?:-size)?:\s*(?:\d+ )?(\d+(?:\.\d+)?)px/g)].map(([, size]) => Number(size)));
  assert.deepEqual(sizes, [17, 16, 16]);
});

test("the tiles are the conversation's and the exam's: the board's answers and the widgets' buttons keep their look (D82, D86)", () => {
  // Every rule that draws with a tile's values, or with one of the page's colours, starts at the
  // conversation's list or is an exam's answer; the colours' other uses are a family's notebooks
  // and a chart's bars, which alone have seven more (D93).
  const elsewhere = rulesIn(plain)
    .filter(({ body }) => /var\(--(?:tile|tone)-[a-z-]+\)/.test(body))
    .flatMap(({ selectors }) => selectors)
    .filter((selector) => !/^#transcript(?:\[data-plain\])? /.test(selector) && !selector.includes(".exam-option") && !selector.includes("studentRow") && !/^\[data-(?:tone="(?:[1-9]|1[01])"|place(?:="[1-3]")?)\]$/.test(selector));
  assert.deepEqual(elsewhere, []);
  // What the board's own rules say is as it was (D44), and nothing of the tiles reaches them.
  for (const selector of [".board-question .choices-options", ".board-question .choice-option"]) {
    assert.doesNotMatch(bodies(selector), /--tile-|--tone-|box-shadow|grid/, selector);
  }
  assert.match(bodies(".board-question .choice-option"), /max-width: 100%;\s*font-size: 1rem;/);
});
