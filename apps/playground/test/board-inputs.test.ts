// Answers written on the board: the drawings of numeric_input, expression,
// matrix and a table to fill (web/src/visuals/inputs.ts, table.ts), the
// keypad (web/src/keypad.ts), and the widgets that take them
// (web/src/widgets/typed.ts, cells.ts) through the page's controller, every
// state checked against contracts/board/answer.v1.schema.json. Drawings are
// invented; a page of happy-dom stands in for the browser, and
// test/browser/board-inputs.spec.ts types in Chromium.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { attributes } from "./support/board-svg.ts";

import { answerPage, example, REVISION, valid } from "./support/answer-page.ts";

import type { Visual } from "../web/src/board-types.ts";
import { TAKES } from "../web/src/board-answer.ts";
import { H, textWidth, TYPE, W } from "../web/src/board-svg.ts";
import { wordsIn } from "../web/src/i18n.ts";
import { type KeypadOptions, cleaned, keysOf, markOf, shown } from "../web/src/keypad.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { random } from "./support/board-cases.ts";

const contracts = new URL("../../../contracts/", import.meta.url);
type Input = Visual<"numeric_input" | "expression" | "matrix">;
const drawing = (name: Input["kind"]): Input => JSON.parse(readFileSync(new URL(`visuals/examples/${name}.json`, contracts), "utf8"));
const NUMBER = example<Visual<"numeric_input">>("numeric_input.typed");
const EXPRESSION = example<Visual<"expression">>("expression.typed");
const MATRIX = example<Visual<"matrix">>("matrix.cells");
const CELLS = example<Visual<"table">>("table.cells");
const ROWS = example<Visual<"table">>("table.rows");

/** Every <text> and <rect> of a drawing, with the room it takes. */
function shapes(svg: string) {
  const texts = [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, content]) => {
    const a = attributes(raw);
    const size = Number(a["font-size"]);
    const width = textWidth(content, size);
    const x = Number(a.x);
    const left = a["text-anchor"] === "start" ? x : a["text-anchor"] === "end" ? x - width : x - width / 2;
    return { kind: "text", content, size, left, right: left + width, top: Number(a.y) - size * 0.8, bottom: Number(a.y) + size * 0.2 };
  });
  const rects = [...svg.matchAll(/<rect ([^>]*)\/>/g)].map(([, raw]) => {
    const a = attributes(raw);
    const left = Number(a.x ?? 0), top = Number(a.y ?? 0);
    return {
      kind: "rect", width: a.width, height: a.height,
      "data-input": a["data-input"], "data-align": a["data-align"], "data-blank": a["data-blank"],
      left, top, right: left + Number(a.width), bottom: top + Number(a.height),
    };
  });
  return { texts, rects, boxes: rects.filter((rect) => rect["data-input"]) };
}

type Bounds = { left: number; right: number; top: number; bottom: number };
const overlaps = (a: Bounds, b: Bounds) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function inside(svg: string, name: string) {
  const { texts, boxes } = shapes(svg);
  for (const shape of [...texts, ...boxes]) {
    assert.ok(shape.left >= -0.5 && shape.right <= W + 0.5 && shape.top >= -0.5 && shape.bottom <= H + 0.5, `${name}: ${JSON.stringify(shape)} is off the board`);
  }
  for (const box of boxes) for (const text of texts) assert.ok(!overlaps(box, text), `${name}: «${text.content}» is on a box`);
  return { texts, boxes };
}

// --- The drawings ------------------------------------------------------------

test("each drawing to write in shows its question, its box and what goes around it, in black on white", () => {
  for (const visual of [drawing("numeric_input"), drawing("expression"), drawing("matrix"), NUMBER, EXPRESSION, MATRIX]) {
    for (const language of ["es", "en"]) {
      const svg = renderVisual(visual, undefined, language);
      assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
      const { boxes } = inside(svg, visual.kind);
      const expected = visual.kind === "matrix" ? visual.matrixBoardSize[0] * visual.matrixBoardSize[1] : 1;
      assert.equal(boxes.length, expected, visual.kind);
      assert.deepEqual([...new Set(svg.match(/#[0-9a-f]{3,6}\b/gi))].sort(), ["#111", "#fff"], visual.kind);
      const name = attributes(svg.match(/<svg ([^>]*)>/)![1])["aria-label"];
      if (visual.prefix) assert.ok(name.includes(visual.prefix), name);
      const box = visual.kind === "matrix" ? "board_input_matrix" : visual.labelText ? "board_input_named" : "board_input";
      const said = wordsIn(language, `session.${box}`, visual.kind === "matrix"
        ? { rows: visual.matrixBoardSize[0], columns: visual.matrixBoardSize[1] }
        : { label: visual.labelText ?? "" });
      assert.ok(name.includes(said), `${language}: ${name}`);
    }
  }
});

test("the box of a number is narrower when small, and where it writes is marked", () => {
  const box = (visual: Input) => shapes(renderVisual(visual)).boxes[0];
  const normal = box({ kind: "numeric_input", lines: ["2 + 2"] });
  const small = box({ kind: "numeric_input", lines: ["2 + 2"], size: "small", textAlign: "right" });
  assert.ok(Number(small.width) < Number(normal.width));
  assert.equal(small["data-align"], "right");
  assert.ok(Number(box({ kind: "expression", lines: ["2x + x"] }).width) > Number(normal.width));
});

test("random questions with long texts around the box stay on the board, apart from it", () => {
  const r = random(0x1b0c);
  const words = ["A =", "x =", "cm²", "soles", "3/4 de", "el área es", "km por hora", "= 12 345,5 m"];
  for (let i = 0; i < 300; i++) {
    const kind = (["numeric_input", "expression", "matrix"] as const)[r.int(0, 2)];
    // A number and an expression always state their question; a matrix may not.
    const lines = Array.from({ length: r.int(kind === "matrix" ? 0 : 1, 6) }, () => `${r.int(1, 999)}/${r.int(2, 99)} + ${"x".repeat(r.int(1, 40))}`.slice(0, 60));
    const question: Pick<Input, "lines" | "prefix" | "suffix"> = lines.length ? { lines } : {};
    if (r.int(0, 1)) question.prefix = words[r.int(0, words.length - 1)].padEnd(r.int(1, 24), "a").slice(0, 24);
    if (r.int(0, 1)) question.suffix = words[r.int(0, words.length - 1)];
    const visual: Input = kind === "matrix"
      ? { kind, ...question, matrixBoardSize: [r.int(1, 6), r.int(1, 6)] }
      : kind === "numeric_input" && r.int(0, 1) ? { kind, ...question, size: "small" } : { kind, ...question };
    const svg = renderVisual(visual, undefined, r.int(0, 1) ? "es" : "en");
    const { texts, boxes } = inside(svg, JSON.stringify(visual));
    for (const text of texts) assert.ok(text.size >= TYPE.floor, `${JSON.stringify(visual)}: text at ${text.size}`);
    // A matrix with more rows and lines than the board holds is refused by the agent
    // (board_answers/matrix.py); drawn anyway, its boxes may be smaller.
    const holds = visual.kind !== "matrix" || visual.matrixBoardSize[0] + (visual.lines?.length ?? 0) <= 8;
    if (holds) for (const box of boxes) assert.ok(Number(box.width) >= 24 && Number(box.height) >= 24, JSON.stringify(visual));
  }
});

test("a table to fill draws its ? cells as boxes in reading order, and keeps its ? without respond", () => {
  const svg = renderVisual(CELLS);
  const blanks = shapes(svg).boxes.map((box) => box["data-blank"]);
  assert.deepEqual(blanks, ["0", "1"]);
  assert.doesNotMatch(svg, />\?</);
  const plain = renderVisual({ kind: "table", headers: CELLS.headers, cells: CELLS.cells });
  assert.equal(shapes(plain).boxes.length, 0);
  assert.equal(plain.match(/>\?</g)!.length, 2);
  assert.equal(shapes(renderVisual(ROWS)).boxes.length, 4);
});

// --- The keypad ----------------------------------------------------------------

const say = (language: string) => (key: string) => wordsIn(language, key);

test("the keypad has the keys its box needs, with the session's decimal mark", () => {
  const ids = (options: KeypadOptions) => keysOf(options, say(options.language)).flat().map((key) => key.id);
  const number = ids({ pad: "number", language: "es" });
  for (const id of ["0", "9", "mark", "minus", "over", "space", "percent", "back", "left", "right"]) assert.ok(number.includes(id), id);
  assert.ok(!number.includes("letter-x") && !number.includes("plus"));
  assert.equal(keysOf({ pad: "number", language: "es" }, say("es")).flat().find((key) => key.id === "mark")!.label, ",");
  assert.equal(keysOf({ pad: "number", language: "en" }, say("en")).flat().find((key) => key.id === "mark")!.label, ".");
  const expression = ids({ pad: "expression", language: "es" });
  for (const id of ["plus", "minus", "times", "divide", "over", "open", "close", "power", "letter-x"]) assert.ok(expression.includes(id), id);
  assert.ok(!expression.includes("equals") && !expression.includes("at-most"));
  const relations = ids({ pad: "expression", language: "en", letters: ["x", "y"], sets: ["basic relations", "advanced relations"] });
  for (const id of ["letter-y", "equals", "less", "greater", "at-most", "at-least", "not-equal"]) assert.ok(relations.includes(id), id);
  assert.ok(!relations.includes("power") && !relations.includes("divide"));
  // Every key a screen reader names is named in both languages.
  for (const language of ["es", "en"]) {
    for (const key of keysOf({ pad: "expression", language, sets: ["basic+div", "prealgebra", "basic relations", "advanced relations"] }, say(language)).flat()) {
      assert.ok(key.name && !key.name.startsWith("session."), `${language}: ${key.id}`);
    }
  }
});

test("what is typed keeps only what the keypad writes, with the session's mark", () => {
  const es: KeypadOptions = { pad: "number", language: "es" };
  assert.equal(cleaned("0.75", es), "0,75");
  assert.equal(cleaned("1 1/2", es), "1 1/2");
  assert.equal(cleaned("−3,5%", es), "-3,5%");
  assert.equal(cleaned("tres", es), "");
  assert.equal(cleaned("2,5", { pad: "number", language: "en" }), "2.5");
  const expression: KeypadOptions = { pad: "expression", language: "es", letters: ["x"], times: true };
  assert.equal(cleaned("2*x + 3:y", expression), "2×x + 3÷");
  assert.equal(cleaned("x²", expression), "x2");
  assert.equal(cleaned("2·x", { ...expression, times: false }), "2·x");
  assert.equal(cleaned("1".repeat(300), es).length, 40);
  assert.equal(cleaned("x".repeat(300), expression).length, 200);
  const r = random(0x4b3d);
  const alphabet = "0123456789.,-−/%  +*×·:÷()^=<>≤≥≠xyzXabc€!?";
  for (let i = 0; i < 500; i++) {
    const options: KeypadOptions = r.int(0, 1)
      ? { pad: "number", language: r.int(0, 1) ? "es" : "en" }
      : { pad: "expression", language: r.int(0, 1) ? "es" : "en", letters: ["x", "y"], times: Boolean(r.int(0, 1)) };
    const raw = Array.from({ length: r.int(0, 60) }, () => alphabet[r.int(0, alphabet.length - 1)]).join("");
    const once = cleaned(raw, options);
    assert.equal(cleaned(once, options), once, raw);
    const other = markOf(options.language) === "," ? "." : ",";
    assert.ok(!once.includes(other), `${raw} → ${once}`);
    if (options.pad === "number") assert.match(once, /^[0-9 ,.\-/%]*$/);
  }
});

test("the drawing's box shows a power raised and a minus as a minus sign", () => {
  assert.equal(shown("x^2+3x-2"), "x²+3x−2");
  assert.equal(shown("2^-1"), "2⁻¹");
  assert.equal(shown("x^"), "x^");
  assert.equal(shown("-0,5"), "−0,5");
});

// --- The widgets -----------------------------------------------------------------

function page(visual: Input | Visual<"table">, options?: Parameters<typeof answerPage>[1]) {
  const board = answerPage(visual, options);
  const { element } = board;
  return {
    ...board,
    press: (id: string) => element.querySelector<HTMLButtonElement>(`.keypad-key[data-key="${id}"]`)!.click(),
    field: () => element.querySelector<HTMLInputElement>(".keypad-field")!,
    fields: () => [...element.querySelectorAll<HTMLInputElement>(".keypad-field")],
    mirrored: () => [...element.querySelectorAll(".board-answer-layer text")].map((text) => text.textContent),
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the page takes every kind of answer written on the board", () => {
  for (const family of ["numeric_input.typed", "expression.typed", "matrix.cells", "table.cells", "table.rows"]) assert.ok(TAKES.includes(family), family);
});

test("a number is written with the keys where the caret is, shown in the box, and sent with Enter", async () => {
  const board = page(NUMBER);
  assert.equal(board.state(), null);
  assert.equal(board.done()!.disabled, true);
  for (const id of ["0", "mark", "7", "5"]) board.press(id);
  assert.equal(board.field().value, "0,75");
  assert.deepEqual(valid({ revision: REVISION, kind: "numeric_input", mode: "typed", state: board.state(), submitted: false }).state, { text: "0,75" });
  assert.deepEqual(board.mirrored(), ["0,75"]);
  // The caret moves left and a key writes there; delete takes the character before it.
  board.press("left");
  board.press("left");
  board.press("back");
  assert.equal(board.field().value, "075");
  board.field().setSelectionRange(1, 1);
  board.press("mark");
  assert.equal(board.field().value, "0,75");
  assert.equal(board.done()!.disabled, false);
  board.key(board.field(), "Enter");
  await tick();
  assert.equal(board.sent.length, 1);
  assert.deepEqual(board.sent[0].state, { text: "0,75" });
  assert.equal(board.sent[0].submitted, true);
});

test("a keyboard writes in the field as the keys do, and a space there is no push-to-talk", () => {
  const board = page(NUMBER, { language: "en" });
  const field = board.field();
  assert.equal(field.inputMode, "none");
  field.value = "1.5,2abc";
  field.dispatchEvent(new board.window.Event("input", { bubbles: true }));
  assert.equal(field.value, "1.5.2");
  let heard = false;
  board.document.body.addEventListener("keydown", (event) => { if (event.key === " ") heard = true; });
  board.key(field, " ");
  assert.equal(heard, false);
});

test("the keys are one tab stop that the arrow keys move through, and Space on one is no push-to-talk", () => {
  const board = page(EXPRESSION);
  const keys = [...board.element.querySelectorAll<HTMLButtonElement>(".keypad-key")];
  assert.deepEqual(keys.filter((key) => key.tabIndex === 0).map((key) => key.dataset.key), ["7"]);
  board.key(keys[0], "ArrowRight");
  assert.equal(board.document.activeElement?.getAttribute("data-key"), "8");
  board.key(board.document.activeElement, "ArrowDown");
  assert.equal(board.document.activeElement?.getAttribute("data-key"), "5");
  board.key(board.document.activeElement, "End");
  assert.equal(board.document.activeElement?.getAttribute("data-key"), "6");
  assert.deepEqual(keys.filter((key) => key.tabIndex === 0).map((key) => key.dataset.key), ["6"]);
  let heard = false;
  board.document.body.addEventListener("keydown", (event) => { if (event.key === " ") heard = true; });
  board.key(board.document.activeElement, " ");
  assert.equal(heard, false);
  // Every key has a name a screen reader says.
  for (const key of keys) assert.ok(key.getAttribute("aria-label") || key.textContent.trim(), key.dataset.key);
});

test("an expression is written with its letters and signs, and is locked once it is right", async () => {
  const board = page(EXPRESSION, { replies: [{ accepted: true, open: false }] });
  for (const id of ["letter-x", "power", "2", "plus", "3", "letter-x", "plus", "2"]) board.press(id);
  assert.equal(board.field().value, "x^2+3x+2");
  assert.deepEqual(board.state(), { text: "x^2+3x+2" });
  board.done()!.click();
  await tick();
  assert.deepEqual(board.sent.map((answer) => answer.state), [{ text: "x^2+3x+2" }]);
  assert.equal(board.field().disabled, true);
  assert.ok([...board.element.querySelectorAll<HTMLButtonElement>(".keypad-key")].every((key) => key.disabled));
  board.press("1");
  assert.equal(board.field().value, "x^2+3x+2");
});

test("a number aligned to the right is written from the right, in the field and in the box", () => {
  const board = page({ ...NUMBER, textAlign: "right" });
  assert.equal(board.field().style.textAlign, "right");
  board.press("7");
  assert.equal(board.element.querySelector(".board-answer-layer text")?.getAttribute("text-anchor"), "end");
});

test("a coefficient's empty box can be sent: it is 1", () => {
  const board = page({ ...NUMBER, coefficient: true });
  assert.deepEqual(board.state(), { text: "" });
  assert.equal(board.done()!.disabled, false);
});

test("a matrix is filled box by box, the keys writing in the box last chosen", () => {
  const board = page(MATRIX);
  const fields = board.fields();
  assert.equal(fields.length, 9);
  assert.equal(fields[4].getAttribute("aria-label"), wordsIn("es", "session.answer_cell", { row: 2, column: 2 }));
  fields[0].focus();
  board.press("4");
  fields[1].focus();
  board.press("2");
  fields[3].focus();
  board.press("1");
  fields[4].focus();
  board.press("3");
  const state = board.state();
  assert.deepEqual(state, { cells: [["4", "2", ""], ["1", "3", ""], ["", "", ""]] });
  valid({ revision: REVISION, kind: "matrix", mode: "cells", state, submitted: false });
  assert.deepEqual(board.mirrored(), ["4", "2", "1", "3"]);
});

test("a table's boxes are its ? cells, beside the cells it gives, and come back as they were", () => {
  const board = page(CELLS);
  const fields = board.fields();
  assert.equal(fields.length, 2);
  assert.equal(fields[0].getAttribute("aria-label"), wordsIn("es", "session.answer_cell", { row: 2, column: "Precio (S/)" }));
  const given = [...board.element.querySelectorAll(".answer-cells-given")].map((cell) => cell.textContent);
  assert.deepEqual(given, ["1", "4", "2", "3"]);
  fields[0].focus();
  board.press("8");
  assert.deepEqual(board.state(), { blanks: ["8", ""] });
  valid({ revision: REVISION, kind: "table", mode: "cells", state: board.state(), submitted: false });
  // The board drawn again keeps what was written, in the fields and in the drawing.
  board.draw();
  assert.deepEqual(board.fields().map((field) => field.value), ["8", ""]);
  assert.deepEqual(board.mirrored(), ["8"]);
  assert.deepEqual(board.state(), { blanks: ["8", ""] });
});

// Regression: on a board too short to show the field under its drawing (a small phone, a phone on
// its side, a laptop's short window) the drawing's box was all a child saw to write in, and it
// took no tap: the field and the keys were out of sight under the drawing.
test("a tap on the drawing's box takes its field, and a finger's brings the keys under it", () => {
  const board = page(NUMBER);
  const field = () => board.field();
  const box = () => board.element.querySelector('[data-input="box"]')!;
  // A press as a browser tells it: the pointer, then the click, which in Safari is a mouse's event.
  const tap = (target: Element, pointerType: string) => {
    target.dispatchEvent(new board.window.PointerEvent("pointerdown", { bubbles: true, pointerType }));
    target.dispatchEvent(new board.window.MouseEvent("click", { bubbles: true }));
  };
  // A page of the tests has no layout: a board 188 px tall with its keys 290 px down it, as on a
  // 360 × 584 phone, where the keypad (318 px) cannot fit under the field.
  const at = (element: Element, top: number, bottom: number) => Object.assign(element, { getBoundingClientRect: () => ({ top, bottom }) });
  const lay = (tall: number, keys = 290, typed = keys - 60) => {
    at(board.element, 0, tall);
    at(board.element.querySelector(".keypad")!, keys, keys + 318);
    at(field(), typed, typed + 52);
    board.element.scrollTop = 0;
  };
  lay(188);
  assert.notEqual(board.document.activeElement, field());
  // A mouse has a keyboard beside it: the field takes its place and nothing moves.
  tap(box(), "mouse");
  assert.equal(board.document.activeElement, field());
  assert.equal(board.element.scrollTop, 0);
  // A finger: the keypad's top comes to the board's.
  tap(box(), "touch");
  assert.equal(board.element.scrollTop, 290);
  board.element.scrollTop = 0;
  tap(field(), "touch");
  assert.equal(board.element.scrollTop, 290);
  // The question over the box takes a finger as the box does.
  board.element.scrollTop = 0;
  field().blur();
  tap(board.element.querySelector("svg text")!, "touch");
  assert.equal(board.document.activeElement, field());
  assert.equal(board.element.scrollTop, 290);
  // A board the keypad fits in (a tablet, a tall phone) scrolls no further than its last row needs:
  // the fraction's bar and the key that erases come into sight, and the question stays as far as it can.
  lay(500);
  tap(box(), "touch");
  assert.equal(board.element.scrollTop, 108);
  // Scrolled past its first rows, under the field that stays at the box's top, it comes back from them.
  lay(500, -100, 0);
  board.element.scrollTop = 400;
  tap(field(), "touch");
  assert.equal(board.element.scrollTop, 300);
  // Nothing moves when the whole keypad shows.
  lay(700);
  tap(box(), "touch");
  assert.equal(board.element.scrollTop, 0);
  board.press("3");
  assert.equal(field().value, "3");
  // The widget put up again on the drawing that stays: the box takes the new field, and only it.
  const old = field();
  let taken = 0;
  old.addEventListener("focus", () => { taken += 1; });
  board.answers.shown(board.element, NUMBER, true);
  assert.notEqual(field(), old);
  tap(box(), "mouse");
  assert.equal(board.document.activeElement, field());
  assert.equal(taken, 0);
  assert.equal(field().value, "3");
});

test("a tap on a box of a table's drawing takes that box's field, where the keys then write", () => {
  const board = page(CELLS);
  const marks = [...board.element.querySelectorAll('[data-input="cell"]')];
  assert.equal(marks.length, 2);
  const tap = (target: Element) => {
    target.dispatchEvent(new board.window.PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    target.dispatchEvent(new board.window.MouseEvent("click", { bubbles: true }));
  };
  tap(marks[1]);
  assert.equal(board.document.activeElement, board.fields()[1]);
  board.press("9");
  assert.deepEqual(board.state(), { blanks: ["", "9"] });
  tap(marks[0]);
  board.press("6");
  assert.deepEqual(board.state(), { blanks: ["6", "9"] });
});

test("a table in any order takes every cell", () => {
  const board = page(ROWS);
  const fields = board.fields();
  assert.equal(fields.length, 4);
  for (const [i, value] of ["2", "5", "1", "3"].entries()) {
    fields[i].focus();
    board.press(value);
  }
  assert.deepEqual(board.state(), { blanks: ["2", "5", "1", "3"] });
  valid({ revision: REVISION, kind: "table", mode: "rows", state: board.state(), submitted: true });
});
