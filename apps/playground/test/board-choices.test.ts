// Choices on the board (Khan Academy's Perseus radio, dropdown and
// fill-in-the-blank): how a statement with gaps is drawn (visuals/blanks.ts)
// and how the widgets take the student's answer (widgets/exercise-blanks.ts,
// widgets/exercise-choice.ts). The drawings are checked over seeded invented
// exercises, so CI checks the same ones on every run and a failure prints the
// input; the widgets run against happy-dom. The words are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { attributes, fail, unescape } from "./support/board-svg.ts";

import { testWindow } from "./support/dom.ts";

import { H, textWidth, TYPE, W } from "../web/src/board-svg.ts";
import { exerciseChoices } from "../web/src/choices.ts";
import { wordsIn } from "../web/src/i18n.ts";
import type { AnswerHost } from "../web/src/board-answer.ts";
import type { Visual } from "../web/src/board-types.ts";
import { answerPage as board, example, REVISION } from "./support/answer-page.ts";
import { bank, gapChars, gapWidth, layoutBlanks, statementOf } from "../web/src/visuals/blanks.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { mountExerciseBlanks, restored } from "../web/src/widgets/exercise-blanks.ts";
import { mountExerciseChoice } from "../web/src/widgets/exercise-choice.ts";
import { WIDGETS } from "../web/src/widgets/index.ts";
import { blanksExercise, random } from "./support/board-cases.ts";

type Exercise = Visual<"exercise">;
const drawing = (path: string): Exercise => JSON.parse(readFileSync(new URL(`../../../contracts/${path}.json`, import.meta.url), "utf8"));
const LANGUAGES = ["es", "en"] as const;

const ariaLabel = (svg: string) => unescape(svg.match(/^<svg [^>]*?aria-label="([^"]*)"/)![1]);

/** Every <text> of a drawing, as wide as the renderer's own estimate and as tall as capitals and descenders. */
function texts(svg: string) {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, value]) => {
    const a = attributes(raw);
    const t = { x: Number(a.x), y: Number(a.y), size: Number(a["font-size"]), anchor: a["text-anchor"] ?? "start", value: unescape(value), raw };
    const width = textWidth(t.value, t.size);
    const left = t.anchor === "middle" ? t.x - width / 2 : t.anchor === "end" ? t.x - width : t.x;
    return { ...t, box: { left, right: left + width, top: t.y - t.size * 0.72, bottom: t.y + t.size * 0.2 } };
  });
}
const SLACK = 1;
type Bounds = ReturnType<typeof texts>[number]["box"];
const onBoard = (b: Bounds) => b.left >= -SLACK && b.right <= W + SLACK && b.top >= -SLACK && b.bottom <= H + SLACK;
const overlap = (a: Bounds, b: Bounds) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLACK && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLACK;
const boxOf = (r: Pick<DOMRect, "x" | "y" | "width" | "height">) => ({ left: r.x, right: r.x + r.width, top: r.y, bottom: r.y + r.height });
const inside = (t: Bounds, b: Bounds) => t.left >= b.left - SLACK && t.right <= b.right + SLACK && t.top >= b.top - SLACK && t.bottom <= b.bottom + SLACK;

// The agent's width of a drawn line (board_choices.drawn_length).
const counted = (raw: string, visual: ReturnType<typeof blanksExercise>) => raw.replace(/\[\[(\d+)\]\]/g, (_, n: string) => "x".repeat(gapChars(visual.blanks[Number(n) - 1], visual.tiles ?? []))).length;

function cases(seed: number, many: number, shape = { gaps: 6, lines: 6, line: 60 }) {
  const r = random(seed);
  return Array.from({ length: many }, () => {
    const visual = blanksExercise(r, shape);
    // The board's cases count gaps as the agent and the renderer do: nothing the agent would refuse.
    for (const raw of visual.lines) if (counted(raw, visual) > shape.line) fail(`a line of ${counted(raw, visual)} characters`, visual);
    return visual;
  });
}

test("the contract's examples of gaps and of none of the above are drawn in both languages", () => {
  for (const language of LANGUAGES) {
    const gaps = renderVisual(drawing("visuals/examples/exercise.blanks"), undefined, language);
    assert.doesNotMatch(gaps, /NaN|undefined|Infinity|\[\[/);
    assert.match(gaps, /\( &lt; \/ &gt; \/ = \)/, "the drop-down's choices are written in the sentence");
    const none = renderVisual(drawing("visuals/examples/exercise.none_of_the_above"), undefined, language);
    assert.match(none, new RegExp(`>${wordsIn(language, "session.answer_none_above")}<`));
  }
});

test("a statement with gaps keeps every text and box on the board and apart, never under the floor, and readable when it fits", () => {
  for (const [least, list] of [[TYPE.floor, cases(1201, 600)], [TYPE.min, cases(1204, 300, { gaps: 3, lines: 3, line: 30 })]] as const) for (const visual of list) {
    for (const language of LANGUAGES) {
      const svg = renderVisual(visual, undefined, language);
      if (/NaN|undefined|Infinity/.test(svg)) fail("a number is not finite", visual);
      const drawn = texts(svg);
      for (const t of drawn) if (t.size < least) fail(`"${t.value}" is drawn at ${t.size}, under ${least}`, visual);
      // The boxes of the gaps for a tile or to write in, and of the tiles, as drawn.
      const boxes = [...svg.matchAll(/<rect ([^>]*data-(?:gap|tile)="[^"]*"[^>]*)\/>/g)].map(([, raw]) => {
        const a = attributes(raw);
        return boxOf({ x: Number(a.x), y: Number(a.y), width: Number(a.width), height: Number(a.height) });
      });
      if (boxes.length !== visual.blanks.filter((b) => !b.choices).length + bank(visual.tiles ?? []).length) fail("a gap or a tile is not drawn", visual);
      for (const t of drawn) if (!onBoard(t.box)) fail(`"${t.value}" leaves the board`, visual);
      for (const b of boxes) if (!onBoard(b)) fail("a gap or a tile leaves the board", visual);
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) if (overlap(boxes[i], boxes[j])) fail("two gaps or tiles overlap", visual);
      }
      for (let i = 0; i < drawn.length; i++) {
        for (let j = i + 1; j < drawn.length; j++) {
          if (overlap(drawn[i].box, drawn[j].box)) fail(`"${drawn[i].value}" overlaps "${drawn[j].value}"`, visual);
        }
      }
      // A gap's number and a tile's word sit inside their box; nothing else runs into one.
      for (const t of drawn) {
        if (boxes.some((b) => inside(t.box, b))) continue;
        for (const b of boxes) if (overlap(t.box, b)) fail(`"${t.value}" runs into a gap or a tile`, visual);
      }
    }
  }
});

test("a gap is as wide as what it may hold and never as its answer", () => {
  for (const visual of cases(1202, 300)) {
    const { gaps } = layoutBlanks(visual, 20, "es");
    // Every tile gap the same width (the widest tile), every typed gap of a kind the same.
    for (const kind of ["tile", "number", "text"]) {
      const widths = new Set(gaps.filter((g) => g.kind === kind).map((g) => Math.round(g.width / g.size * 100)));
      if (widths.size > 1) fail(`${kind} gaps of different widths`, visual);
    }
    for (const g of gaps) {
      if (Math.abs(g.width - gapWidth(visual.blanks[g.gap], visual.tiles ?? [], g.size, "es")) > 1e-6) fail("a gap's width is not what it may hold", visual);
    }
  }
  // The agent counts «( < / > / = )» as 13 characters (test_board_choices.py).
  assert.equal(gapChars({ choices: ["<", ">", "="] }, []), 13);
  assert.equal(gapChars({}, ["dos", "cuatro"]), 8);
  assert.deepEqual([gapChars({ typed: "number" }, []), gapChars({ typed: "text" }, [])], [5, 9]);
});

const TILES = ["dos", "tres", "cuatro", "5", "12", "0.5", "<", ">", "=", "rojo", "Ñandú", "x²"];

test("the word bank is in one order whatever order it was written in, numbers by value first, copies counted", () => {
  const r = random(1203);
  for (let i = 0; i < 300; i++) {
    const tiles = Array.from({ length: r.int(2, 8) }, () => r.pick(TILES));
    const shuffled = [...tiles].sort(() => r.next() - 0.5);
    assert.deepEqual(bank(shuffled, "es"), bank(tiles, "es"), JSON.stringify(tiles));
    assert.equal(bank(tiles).reduce((sum, t) => sum + t.copies, 0), tiles.length);
  }
  assert.deepEqual(bank(["tres", "12", "dos", "0.5", "5", "dos"], "es").map((t) => [t.text, t.copies]),
    [["0.5", 1], ["5", 1], ["12", 1], ["dos", 2], ["tres", 1]]);
});

test("a screen reader hears the sentence with each gap named where it is, then the tiles", () => {
  const visual = drawing("visuals/examples/exercise.blanks");
  const es = ariaLabel(renderVisual(visual, undefined, "es"));
  assert.match(es, /3\/4 \(espacio 1: <, > o =\) 2\/3/);
  assert.match(es, /El doble de 6 es \(espacio 2\)\./);
  assert.match(es, /Fichas: cuatro, dos o tres\./);
  const en = ariaLabel(renderVisual(visual, undefined, "en"));
  assert.match(en, /\(gap 1: <, > or =\)/);
  assert.match(en, /Tiles: cuatro, dos or tres\./);
  // A gap with a name is called by it after its number.
  assert.ok(visual.blanks);
  const named = ariaLabel(renderVisual({ ...visual, blanks: [visual.blanks[0], { typed: "number", label: "doble" }, {}] }, undefined, "es"));
  assert.match(named, /\(espacio 2, doble\)/);
});

test("none of the above is offered last, in the session's language, where options are written as lines", () => {
  const visual = drawing("visuals/examples/exercise.none_of_the_above");
  assert.deepEqual(exerciseChoices(visual, "es")?.choices?.options, ["2/3", "3/4", "1/3", "Ninguna de las anteriores"]);
  assert.deepEqual(exerciseChoices(visual, "en")?.choices?.options.at(-1), "None of the above");
  assert.deepEqual(exerciseChoices({ ...visual, noneOfTheAbove: false }, "es")?.choices?.options, visual.options);
});

// The widgets, against happy-dom: an exercise on the live board is the page's
// card (BoardAnswers.shown), which the widget is mounted on.

/** A widget on a card of its own, for what the controller does not do: start from a state. */
function host(visual: Exercise, { state = null, language = "es" }: Partial<Pick<AnswerHost, "state" | "language">> = {}) {
  const window = testWindow();
  const document = window.document;
  const panel = document.createElement("section");
  for (const line of visual.lines) {
    const prompt = document.createElement("p");
    prompt.append(...statementOf(document, line, visual, language));
    panel.append(prompt);
  }
  document.body.append(panel);
  const calls = { changed: 0, submit: 0 };
  return {
    document, calls,
    host: {
      visual, language, state, svg: null, panel,
      say: (key, values) => wordsIn(language, key, values),
      changed: () => { calls.changed++; },
      submit: () => { calls.submit++; },
    } satisfies AnswerHost,
  };
}

const GAPS = example<Exercise>("exercise.blanks");

test("every family of choices has its widget, and none gets the answer", () => {
  assert.equal(WIDGETS["exercise.blanks"], mountExerciseBlanks);
  assert.equal(WIDGETS["exercise.choice"], mountExerciseChoice);
  assert.equal(WIDGETS["exercise.choices"], mountExerciseChoice);
});

test("a card's line is text: markup, entities and a mark with no gap behind it are written as they are", () => {
  const { document } = testWindow();
  const line = "<b>x</b> &amp; [[1]] y [[9]] <script>alert(1)</script>";
  const visual: Exercise = { kind: "exercise", lines: [line], blanks: [{ typed: "number" }], respond: { mode: "blanks" } };
  const prompt = document.createElement("p");
  prompt.append(...statementOf(document, line, visual, "es"));
  assert.equal(prompt.textContent, "<b>x</b> &amp; \u2003 y [[9]] <script>alert(1)</script>");
  assert.equal(prompt.querySelector("b, script"), null, "no element made of the tutor's words");
  assert.deepEqual([...prompt.children].map((child) => child.className), ["board-answer-blank board-answer-blank-number"]);
  assert.match(prompt.innerHTML, /&lt;b&gt;x&lt;\/b&gt; &amp;amp; <span/);
  // Through the page's card, and with its widget on it, all the same.
  const { element } = board(visual);
  const shown = element.querySelector(".board-question p");
  assert.ok(shown);
  assert.match(shown.textContent, /^<b>x<\/b> &amp; {2}y \[\[9\]\] <script>alert\(1\)<\/script>$/);
  assert.equal(shown.querySelector("b, script"), null);
  assert.equal(shown.querySelectorAll("input").length, 1);
});

test("a card without gaps is written exactly as before: its lines as plain text", () => {
  const { document } = testWindow();
  const lines = ["¿Cuál es igual a 1/2?", "<i>a</i> & b", "  dos  espacios ", "[[1]] sin huecos"];
  for (const visual of [
    { kind: "exercise", lines },
    { kind: "exercise", lines, options: ["2/4", "3/5"], respond: { mode: "choice" } },
    { kind: "exercise", lines, options: ["2/4", "3/5"], noneOfTheAbove: true, respond: { mode: "choices", choose: 2 } },
  ] satisfies Exercise[]) {
    for (const line of lines) {
      const before = document.createElement("p");
      before.textContent = line;
      const now = document.createElement("p");
      now.append(...statementOf(document, line, visual, "es"));
      assert.equal(now.outerHTML, before.outerHTML, line);
    }
    if (!visual.respond) continue;
    const { element } = board(visual);
    const written = [...element.querySelectorAll(".board-question p:not(.choices-note, .board-answer-note)")].map((p) => p.outerHTML);
    assert.deepEqual(written, lines.map((line) => {
      const p = document.createElement("p");
      p.textContent = line;
      return p.outerHTML;
    }));
  }
});

test("every gap on the card is a control in the sentence, named in the session's language", () => {
  for (const [language, gap] of [["es", "Espacio"], ["en", "Gap"]]) {
    const { element } = board(GAPS, { language });
    const card = element.querySelector(".board-question");
    assert.ok(card);
    const pick = card.querySelector(".board-answer-pick");
    assert.ok(pick);
    assert.equal(pick.getAttribute("role"), "group");
    assert.equal(pick.getAttribute("aria-label"), `${gap} 1`);
    assert.deepEqual([...pick.querySelectorAll("button")].map((b) => b.textContent), ["<", ">", "="]);
    assert.equal(card.querySelector("input")!.getAttribute("aria-label"), `${gap} 2`);
    assert.match(card.querySelector(".board-answer-slot")!.getAttribute("aria-label")!, new RegExp(`^${gap} 3: `));
    // The sentence reads in one piece around them.
    assert.match(card.querySelectorAll("p")[1].textContent, /^El doble de 6 es \.$/);
    assert.equal(card.querySelector(".board-answer-blank"), null, "no placeholder is left");
  }
});

test("the gaps are filled by choice, by writing and by tile, and «Listo» sends the contract's state", async () => {
  const { document, element, state, sent, window } = board(GAPS);
  assert.equal(state(), null, "nothing done yet");
  element.querySelector<HTMLButtonElement>('button[data-choice=">"]')!.click();
  const input = element.querySelector("input");
  assert.ok(input);
  assert.equal(input.getAttribute("inputmode"), "decimal");
  input.value = "12";
  input.dispatchEvent(new window.Event("input"));
  // The bank in the drawing's order; a tap puts a tile in the gap marked next.
  const tiles = [...element.querySelectorAll<HTMLButtonElement>(".board-answer-tile")];
  assert.deepEqual(tiles.map((t) => t.textContent), ["cuatro", "dos", "tres"]);
  const slot = element.querySelector<HTMLButtonElement>(".board-answer-slot");
  assert.ok(slot);
  assert.equal(slot.getAttribute("aria-pressed"), "true");
  tiles[2].click();
  assert.deepEqual(state(), { filled: [">", "12", "tres"] });
  assert.equal(slot.textContent, "tres");
  // A choice tapped again is taken back; another tile replaces the one there and gives it back.
  element.querySelector<HTMLButtonElement>('button[data-choice=">"]')!.click();
  tiles[1].click();
  assert.deepEqual(state(), { filled: ["", "12", "dos"] });
  // A second tap on a marked gap gives its tile back.
  slot.click();
  assert.deepEqual(state(), { filled: ["", "12", ""] });
  slot.click();
  tiles[0].click();
  element.querySelector<HTMLButtonElement>('button[data-choice="<"]')!.click();
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Listo")!.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sent, [{ revision: REVISION, kind: "exercise", mode: "blanks", state: { filled: ["<", "12", "cuatro"] }, submitted: true }]);
});

test("a tile fills as many gaps as it has copies, and the bank says how many are left", () => {
  const visual: Exercise = { kind: "exercise", lines: ["3 [[1]] 4 y 5 [[2]] 2 y 1 [[3]] 1"], blanks: [{}, {}, {}], tiles: ["<", "<", ">", "="], respond: { mode: "blanks" } };
  const { element, state } = board(visual);
  const less = () => [...element.querySelectorAll<HTMLButtonElement>(".board-answer-tile")].find((t) => t.dataset.tile === "<")!;
  assert.equal(less().textContent, "< ×2");
  less().click();
  less().click();
  assert.equal(less().textContent, "< ×0");
  assert.equal(less().disabled, true, "no copy left");
  less().click();
  assert.deepEqual(state(), { filled: ["<", "<", ""] });
  assert.match(less().getAttribute("aria-label")!, /quedan 0/);
});

test("a state that the drawing cannot hold is restored as empty gaps", () => {
  assert.deepEqual(restored(GAPS, { filled: [">", "12", "tres"] }), [">", "12", "tres"]);
  assert.deepEqual(restored(GAPS, { filled: ["≤", "x".repeat(25), "cinco"] }), ["", "", ""]);
  assert.deepEqual(restored(GAPS, { filled: [">"] }), ["", "", ""]);
  assert.deepEqual(restored(GAPS, null), ["", "", ""]);
  const two = { ...GAPS, lines: ["[[1]] [[2]]"], blanks: [{}, {}], tiles: ["dos", "tres"] };
  assert.deepEqual(restored(two, { filled: ["dos", "dos"] }), ["dos", ""], "one copy, one gap");
  const { document, host: h } = host(GAPS, { state: { filled: [">", "7", "dos"] } });
  const widget = mountExerciseBlanks(h);
  assert.deepEqual(widget.state(), { filled: [">", "7", "dos"] });
  assert.equal(document.querySelector("input")?.value, "7");
  // Taken off, the card reads as it was written.
  widget.destroy();
  assert.equal(document.querySelectorAll(".board-answer-blank").length, 3);
  assert.equal(document.querySelector("input, button"), null);
});

test("while an answer is on its way nothing can be changed, and Enter sends from any control", () => {
  const { document, host: h, calls } = host(GAPS);
  const widget = mountExerciseBlanks(h);
  const KeyboardEvent = document.defaultView!.KeyboardEvent;
  const input = document.querySelector("input");
  assert.ok(input);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  document.querySelector<HTMLButtonElement>(".board-answer-tile")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.equal(calls.submit, 2);
  // Space chooses here and never reaches push-to-talk; in the box it is a space.
  let heard = 0;
  document.addEventListener("keydown", () => { heard++; });
  document.querySelector<HTMLButtonElement>(".board-answer-choice")!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
  assert.deepEqual(widget.state(), { filled: ["<", "", ""] });
  document.querySelector<HTMLButtonElement>(".board-answer-tile")!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
  assert.deepEqual(widget.state(), { filled: ["<", "", "cuatro"] });
  input.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
  assert.equal(heard, 0);
  widget.lock(true);
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLButtonElement>("button, input")) assert.equal(control.disabled, true);
  document.querySelector<HTMLButtonElement>(".board-answer-tile")!.click();
  assert.deepEqual(widget.state(), { filled: ["<", "", "cuatro"] });
});

const QUESTION: Exercise & { options: string[] } = { kind: "exercise", lines: ["¿Cuál es igual a 1/2?"], options: ["2/3", "3/4", "1/3"], noneOfTheAbove: true };

test("none of the above comes last, and it and another are never marked together", () => {
  for (const language of LANGUAGES) {
    const { document, host: h } = host({ ...QUESTION, respond: { mode: "choices" } }, { language });
    const widget = mountExerciseChoice(h);
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".choice-option")];
    assert.deepEqual(buttons.map((b) => b.textContent), [...QUESTION.options, wordsIn(language, "session.answer_none_above")]);
    buttons[0].click();
    buttons[2].click();
    assert.deepEqual(widget.state(), { chosen: [0, 2] });
    buttons[3].click();
    assert.deepEqual(widget.state(), { chosen: [3] }, "none of the above unmarks the others");
    buttons[1].click();
    assert.deepEqual(widget.state(), { chosen: [1] }, "and another unmarks it");
    // Its rationale is the last, shown once the answer is right.
    assert.ok(widget.review);
    widget.review({ accepted: true, open: false, rationales: ["Más.", "Más.", "Menos.", "2/4 no está."] });
    assert.equal(document.querySelectorAll(".board-answer-rationales li").length, 4);
  }
});

test("one choice is taken back with a second tap, as Perseus's radio allows", () => {
  const { document, host: h } = host({ ...QUESTION, respond: { mode: "choice" } });
  const widget = mountExerciseChoice(h);
  const [first, second] = document.querySelectorAll<HTMLButtonElement>(".choice-option");
  first.click();
  second.click();
  assert.deepEqual(widget.state(), { chosen: [1] });
  second.click();
  assert.equal(widget.state(), null, "nothing marked, nothing to send");
});

test("the student is told how many to choose when the exercise says so", () => {
  for (const language of LANGUAGES) {
    const { document, host: h } = host({ ...QUESTION, noneOfTheAbove: undefined, respond: { mode: "choices", choose: 2 } }, { language });
    mountExerciseChoice(h);
    assert.equal(document.querySelector(".choices-options")?.getAttribute("aria-label"), wordsIn(language, "session.answer_choose_n", { n: 2 }));
    assert.equal(document.querySelector(".choices-note")?.textContent, wordsIn(language, "session.answer_n", { n: 2 }));
  }
});
