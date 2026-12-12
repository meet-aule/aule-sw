// Answers on the board (web/src/board-answer.ts, web/src/widgets/): where a
// number line's point can stop, pinned to the line visuals.ts draws; the
// widgets by pointer and by keyboard; what the controller sends and keeps;
// and every state checked against contracts/board/answer.v1.schema.json.
// The drawings are invented. A page of happy-dom stands in for the browser;
// test/browser/board-answers.spec.ts drags and taps in Chromium.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { Window } from "happy-dom";

import { BoardAnswers, TAKES, familyOf, replyOf } from "../web/src/board-answer.ts";
import { Board } from "../web/src/board.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { BAND, lineGeometry, nearestPlace, snapPlaces, TICK } from "../web/src/widgets/number-line-point.ts";
import { wordsIn } from "../web/src/i18n.ts";
import { random } from "./support/board-cases.ts";

// The contract's own validator, from the workspace's contracts package: no new dependency.
const contracts = new URL("../../../contracts/", import.meta.url);
const Ajv2020 = createRequire(new URL("package.json", contracts))("ajv/dist/2020.js").default;
const schema = JSON.parse(readFileSync(new URL("board/answer.v1.schema.json", contracts), "utf8"));
const validate = new Ajv2020({ allErrors: true, strict: true }).compile(schema);
const example = (name) => JSON.parse(readFileSync(new URL(`board/answers/${name}.json`, contracts), "utf8"));

const REVISION = "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f";
const strip = ({ answer, rationales, ...visual }) => visual;
const LINE = strip(example("number_line.point").visual);
const ONE = strip(example("exercise.choice").visual);
const SEVERAL = strip(example("exercise.choices").visual);

function valid(answer) {
  assert.ok(validate(answer), JSON.stringify([answer, validate.errors]));
  return answer;
}

/** A board on a page of its own, as app.ts puts it up: the drawing, then its widget. */
function page(visual, { replies = [], language = "es", interactive = () => true } = {}) {
  const { document } = new Window();
  const element = document.createElement("div");
  element.id = "board-drawing";
  document.body.append(element);
  const sent = [];
  let revision = REVISION;
  const answers = new BoardAnswers({
    enabled: () => true,
    interactive,
    language: () => language,
    say: (key, values) => wordsIn(language, key, values),
    revision: () => revision,
    send: async (answer) => {
      sent.push(valid(answer));
      return replies.length ? replies.shift() : { accepted: true, open: true };
    },
  });
  answers.drawn(visual);
  const draw = (live = true) => {
    element.innerHTML = renderVisual(visual, undefined, language);
    answers.shown(element, visual, live);
  };
  draw();
  const key = (target, name) => {
    const event = new document.defaultView.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  return {
    document, element, answers, sent, draw, key,
    setRevision: (next) => { revision = next; },
    done: () => element.querySelector(".board-answer-done"),
    note: () => element.querySelector(".board-answer-note"),
    layer: () => element.querySelector(".board-answer-line"),
    options: () => [...element.querySelectorAll(".choice-option")],
    state: () => answers.response()?.state ?? null,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// --- Where the point can stop, and where the line is drawn --------------------

test("the widget's geometry is the line visuals.ts draws, for every tick", () => {
  const r = random(1212);
  for (let n = 0; n < 300; n++) {
    const step = r.pick([1, 2, 5, 0.5, 0.25, 0.1, 1 / 3, 1 / 4, 1 / 8, 1 / 12, 10]);
    const from = r.int(-5, 5) * step;
    const steps = r.int(1, 20);
    const visual = { kind: "number_line", from, to: from + steps * step, step, ...(r.chance(0.5) ? { title: "Coloca el punto" } : {}) };
    const svg = renderVisual(visual, undefined, "es");
    const geometry = lineGeometry(visual);
    const lines = [...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)" stroke="#111" stroke-width="(\d+)"/g)]
      .map((m) => ({ x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4], width: +m[5] }));
    const axis = lines.find((l) => l.width === 3);
    assert.deepEqual([axis.x1, axis.y1, axis.x2], [geometry.left, geometry.y, geometry.right], JSON.stringify(visual));
    const ticks = lines.filter((l) => l.width === 2 && l.x1 === l.x2 && Math.abs(l.y1 - (geometry.y - TICK)) < 1e-9);
    assert.equal(ticks.length, steps + 1, JSON.stringify(visual));
    assert.equal(geometry.ticks.length, steps + 1, JSON.stringify(visual));
    ticks.forEach((t, i) => assert.ok(Math.abs(t.x1 - geometry.x(from + i * step)) < 1e-6, JSON.stringify([visual, i])));
  }
});

test("the point stops on ticks, on snapDivisions places between, and at the end", () => {
  const places = (visual) => snapPlaces({ kind: "number_line", respond: { mode: "point" }, ...visual }).places;
  assert.deepEqual(places({ from: 0, to: 10, step: 3 }), [0, 1.5, 3, 4.5, 6, 7.5, 9, 10]);
  assert.deepEqual(places({ from: 0, to: 0.3, step: 0.1 }), [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]);
  // Three thirds written as floats come to the end, not a place beside it.
  assert.deepEqual(places({ from: 0, to: 1, step: 1 / 3, respond: { mode: "point", snapDivisions: 1 } }), [0, 0.3333333333, 0.6666666667, 1]);
  for (let denominator = 1; denominator <= 12; denominator++) {
    for (let snap = 1; snap <= 12; snap++) {
      const line = { from: -3, to: -2, step: 1 / denominator, respond: { mode: "point", snapDivisions: snap } };
      const found = places(line);
      assert.equal(found.length, denominator * snap + 1, JSON.stringify(line));
      // Each within the tolerance the tutor matches a place with (1e-9) of its exact value.
      found.forEach((value, k) => assert.ok(Math.abs(value - (-3 + k / (denominator * snap))) < 1e-9, JSON.stringify([line, k])));
      assert.equal(nearestPlace(found, -2.0000001), found.length - 1);
    }
  }
});

test("a finger has a band at least 44 CSS pixels high on a 360-pixel phone", () => {
  assert.ok((BAND * 360) / 800 >= 44);
  const { layer } = page(LINE);
  assert.equal(Number(layer().querySelector(".board-hit").getAttribute("height")), BAND);
});

// --- The number line widget ---------------------------------------------------

test("the arrow keys move the point a place, Page keys a tick, Home and End to the ends", () => {
  const board = page(LINE);
  const layer = board.layer();
  assert.equal(board.state(), null);
  assert.equal(layer.getAttribute("role"), "slider");
  assert.equal(layer.getAttribute("aria-valuetext"), wordsIn("es", "session.answer_point_empty"));
  const moves = [["ArrowRight", 0], ["ArrowRight", 0.25], ["ArrowUp", 0.5], ["ArrowLeft", 0.25], ["PageUp", 0.75],
    ["End", 2], ["ArrowRight", 2], ["Home", 0], ["ArrowDown", 0], ["PageDown", 0]];
  for (const [name, value] of moves) {
    const event = board.key(layer, name);
    assert.ok(event.defaultPrevented, name);
    assert.deepEqual(valid(board.answers.response()).state, { value }, name);
  }
  // From nothing, Left starts at the right end.
  const fresh = page(LINE);
  fresh.key(fresh.layer(), "ArrowLeft");
  assert.deepEqual(fresh.state(), { value: 2 });
  // Its place is said by its tick, never its number.
  fresh.key(fresh.layer(), "ArrowLeft");
  assert.equal(fresh.layer().getAttribute("aria-valuetext"), wordsIn("es", "session.answer_between", { tick: 4, next: 5, part: 1, parts: 2 }));
});

test("a tap or a drag puts the point at the nearest place it can stop", () => {
  const board = page(LINE);
  const svg = board.element.querySelector("svg");
  // The page's pixels are the drawing's units here, shifted by 10.
  svg.getScreenCTM = () => ({ inverse: () => ({ a: 1, c: 0, e: -10 }) });
  const { x } = lineGeometry(LINE);
  const layer = board.layer();
  const pointer = (type, value, extra = {}) => layer.dispatchEvent(new board.document.defaultView.PointerEvent(type,
    { clientX: x(value) + 10, clientY: 300, pointerId: 7, button: 0, bubbles: true, cancelable: true, ...extra }));
  pointer("pointerdown", 0.3);
  assert.deepEqual(board.state(), { value: 0.25 });
  pointer("pointermove", 1.13);
  assert.deepEqual(board.state(), { value: 1.25 });
  pointer("pointermove", 9);
  assert.deepEqual(board.state(), { value: 2 });
  pointer("pointerup", 9);
  // Once let go, moving over the line moves nothing.
  pointer("pointermove", 0.5);
  assert.deepEqual(valid(board.answers.response()).state, { value: 2 });
  // Another mouse button is no tap.
  pointer("pointerdown", 0.5, { pointerType: "mouse", button: 2 });
  assert.deepEqual(board.state(), { value: 2 });
});

test("Enter and «Listo» send the answer once, with the drawing's revision, until it changes", async () => {
  const board = page(LINE, { replies: [{ accepted: true, open: true }, null, { accepted: false, open: true, reason: "stale" }] });
  const layer = board.layer();
  assert.equal(board.done().disabled, true);
  assert.equal(board.done().textContent, "Listo");
  board.key(layer, "ArrowRight");
  assert.equal(board.done().disabled, false);
  board.key(layer, "Enter");
  await tick();
  assert.deepEqual(board.sent, [{ revision: REVISION, kind: "number_line", mode: "point", state: { value: 0 }, submitted: true }]);
  // Taken: the view says it was sent, and «Listo» waits for a change.
  assert.equal(valid(board.answers.response()).submitted, true);
  assert.equal(board.done().disabled, true);
  board.done().click();
  await tick();
  assert.equal(board.sent.length, 1);
  board.key(layer, "ArrowRight");
  assert.equal(board.answers.response().submitted, false);
  // A call that did not go through, and one the tutor refused, say so and can be sent again.
  for (const _ of [1, 2]) {
    board.done().click();
    await tick();
    assert.equal(board.note().hidden, false);
    assert.equal(board.note().textContent, wordsIn("es", "session.answer_again"));
    assert.equal(board.done().disabled, false);
  }
  assert.equal(board.sent.length, 3);
});

test("an answer found right locks the widget and stays to be read", async () => {
  const board = page(LINE, { replies: [{ accepted: true, open: false }] });
  board.key(board.layer(), "End");
  board.done().click();
  await tick();
  assert.equal(board.answers.current.closed, true);
  assert.equal(board.layer().getAttribute("aria-disabled"), "true");
  board.key(board.layer(), "Home");
  assert.deepEqual(board.state(), { value: 2 });
  assert.equal(board.done().disabled, true);
});

test("the tutor refusing what it read lets the student send it again", async () => {
  const board = page(LINE);
  board.key(board.layer(), "End");
  board.done().click();
  await tick();
  assert.equal(board.answers.response().submitted, true);
  board.answers.refused("another-revision");
  assert.equal(board.answers.response().submitted, true);
  board.answers.refused(REVISION);
  assert.equal(board.answers.response().submitted, false);
  assert.equal(board.done().disabled, false);
});

test("reviewing the history takes the widget off and keeps the state; the device draws none", () => {
  let ink = false;
  const board = page(LINE, { interactive: () => !ink });
  board.key(board.layer(), "End");
  board.draw(false);
  assert.equal(board.layer(), null);
  assert.equal(board.done(), null);
  assert.deepEqual(board.state(), { value: 2 });
  board.draw(true);
  assert.ok(board.layer());
  assert.deepEqual(board.state(), { value: 2 });
  // The point is back where it was.
  assert.equal(board.layer().getAttribute("aria-valuenow"), "2");
  ink = true;
  board.draw(true);
  assert.equal(board.layer(), null);
  assert.deepEqual(board.state(), { value: 2 });
});

// --- The exercise widget ------------------------------------------------------

test("one option is chosen at a time and several can be marked, each state the contract's", async () => {
  const one = page(ONE);
  assert.equal(one.element.querySelector(".board-question h3").textContent, ONE.title);
  assert.deepEqual([...one.element.querySelectorAll(".board-question > p")].map((p) => p.textContent).slice(0, 1), ONE.lines);
  const buttons = one.options();
  assert.deepEqual(buttons.map((b) => b.textContent), ONE.options);
  for (const order of [[0], [2], [1, 0]]) {
    for (const i of order) buttons[i].click();
    const last = order[order.length - 1];
    assert.deepEqual(valid(one.answers.response()).state, { chosen: [last] });
    assert.deepEqual(buttons.map((b) => b.getAttribute("aria-pressed")), buttons.map((_, i) => String(i === last)));
  }
  // A second tap on the marked one takes it back, as Perseus's radio allows (deselectEnabled).
  buttons[0].click();
  assert.equal(one.answers.response(), null);
  assert.ok(buttons.every((b) => b.getAttribute("aria-pressed") === "false"));
  const several = page(SEVERAL);
  const marks = several.options();
  // Every combination of marks, tapped in a seeded order.
  const r = random(44);
  for (let set = 1; set < 2 ** marks.length; set++) {
    const wanted = marks.map((_, i) => i).filter((i) => set & (1 << i));
    const now = new Set(several.state()?.chosen ?? []);
    const flips = marks.map((_, i) => i).filter((i) => wanted.includes(i) !== now.has(i));
    for (const i of flips.sort(() => r.next() - 0.5)) marks[i].click();
    assert.deepEqual(valid(several.answers.response()).state, { chosen: wanted });
  }
  for (const i of [0, 1, 2, 3]) if (several.state()?.chosen.includes(i)) marks[i].click();
  assert.equal(several.answers.response(), null);
});

test("the keyboard moves between options, Space marks and Enter sends", async () => {
  const board = page(SEVERAL);
  const buttons = board.options();
  buttons[0].focus();
  board.key(buttons[0], "ArrowRight");
  assert.equal(board.document.activeElement, buttons[1]);
  board.key(buttons[1], "ArrowLeft");
  board.key(buttons[0], "ArrowLeft");
  assert.equal(board.document.activeElement, buttons[3]);
  const space = board.key(buttons[3], " ");
  // Space is the option's, not the page's talk button.
  assert.ok(space.defaultPrevented);
  board.key(buttons[2], " ");
  assert.deepEqual(board.state(), { chosen: [2, 3] });
  board.key(buttons[2], "Enter");
  await tick();
  assert.deepEqual(board.sent.map((answer) => answer.state), [{ chosen: [2, 3] }]);
  assert.ok(buttons.every((button) => button.disabled === false));
});

test("the rationales show once the tutor's reply brings one for each option", async () => {
  const rationales = ["Tops and bottoms are not added.", "Two quarters and one more.", "Too small."];
  for (const [reply, shown] of [
    [{ accepted: true, open: false, rationales }, true],
    [{ accepted: true, open: false, rationales: rationales.slice(1) }, false],
    [{ accepted: true, open: true }, false],
  ]) {
    const board = page(ONE, { replies: [reply] });
    board.options()[1].click();
    board.done().click();
    await tick();
    const list = board.element.querySelector(".board-answer-rationales");
    assert.equal(list.hidden, !shown);
    if (shown) {
      assert.deepEqual([...list.children].map((li) => li.textContent), ONE.options.map((option, i) => `${option}: ${rationales[i]}`));
      // Drawn again, it is still there.
      board.draw(true);
      assert.equal(board.element.querySelector(".board-answer-rationales").hidden, false);
      assert.ok(board.options().every((button) => button.disabled));
    }
  }
});

// --- What the page takes and tells -------------------------------------------

test("the page takes the families the contract has, and only drawings that ask for one", () => {
  assert.deepEqual([...TAKES].sort(), schema.oneOf.map(({ $ref }) => $ref.replace("#/$defs/", "")).sort());
  assert.equal(familyOf(LINE), "number_line.point");
  assert.equal(familyOf(ONE), "exercise.choice");
  assert.equal(familyOf({ ...LINE, respond: { mode: "points" } }), null);
  assert.equal(familyOf({ kind: "number_line", from: 0, to: 1, step: 1 }), null);
  const board = page({ kind: "number_line", from: 0, to: 1, step: 1 });
  assert.equal(board.answers.current, null);
  assert.equal(board.layer(), null);
});

test("only a reply of the tutor's shape is taken", () => {
  assert.deepEqual(replyOf('{"accepted":true,"open":false,"rationales":["a","b"]}'), { accepted: true, open: false, rationales: ["a", "b"] });
  assert.deepEqual(replyOf('{"accepted":false,"open":true,"reason":"stale"}'), { accepted: false, open: true, reason: "stale" });
  assert.deepEqual(replyOf('{"accepted":false,"open":true,"reason":"<b>"}'), { accepted: false, open: true });
  for (const bad of ["", "null", "[]", '{"accepted":"yes","open":true}', '{"accepted":true}', "{"]) assert.equal(replyOf(bad), null, bad);
});

test("the board view carries the answer, and the tutor can say it refused it", () => {
  let answer = null;
  const refused = [];
  const board = new Board({ visible: () => true, canApply: () => true, language: () => "es", paint() {}, display() {},
    answer: () => answer, refused: (revision) => refused.push(revision) });
  board.replace(LINE);
  assert.equal("answer" in board.view(), false);
  answer = { revision: board.drawn, kind: "number_line", mode: "point", state: { value: 0.75 }, submitted: false };
  const view = board.handle({ read: true }).view;
  assert.deepEqual(view.answer, valid(answer));
  // The drawing's revision stays while taps and presses change the board's.
  const drawn = board.drawn;
  board.interrupt();
  assert.equal(board.drawn, drawn);
  assert.notEqual(board.view().revision, drawn);
  assert.equal(board.handle({ refused: { revision: drawn, reason: "stale" } }).applied, true);
  assert.deepEqual(refused, [drawn]);
  board.replace(ONE);
  assert.notEqual(board.drawn, drawn);
});
