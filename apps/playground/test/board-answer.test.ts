// Answers on the board (web/src/board-answer.ts, web/src/widgets/): where a
// number line's point can stop, pinned to the line visuals.ts draws; the
// widgets by pointer and by keyboard; what the controller sends and keeps;
// and every state checked against contracts/board/answer.v1.schema.json.
// The drawings are invented. A page of happy-dom stands in for the browser;
// test/browser/board-answers.spec.ts drags and taps in Chromium.
import assert from "node:assert/strict";
import { test } from "node:test";

import { answerPage as page, example, REVISION, schema, valid } from "./support/answer-page.ts";

import { type AnswerEnvelope, type AnswerReply, TAKES, familyOf, replyOf } from "../web/src/board-answer.ts";
import { Board } from "../web/src/board.ts";
import type { Visual } from "../web/src/board-types.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { BAND, lineGeometry, nearestPlace, snapPlaces, TICK } from "../web/src/widgets/number-line-point.ts";
import { REACH as PLANE_REACH } from "../web/src/widgets/coordinate-plane-graph.ts";
import { REACH as MARKER_REACH } from "../web/src/widgets/label-image-label.ts";
import { holdTouch } from "../web/src/board-svg.ts";
import { FINGER, PHONE_SCALE } from "../web/src/visuals/design.ts";
import { REACH } from "../web/src/visuals/reveal.ts";
import { GRIP } from "../web/src/visuals/tools.ts";
import { wordsIn } from "../web/src/i18n.ts";
import { random } from "./support/board-cases.ts";
import { testWindow } from "./support/dom.ts";

type Exercise = Visual<"exercise"> & { options: string[] };
const LINE = example<Visual<"number_line">>("number_line.point");
const ONE = example<Exercise>("exercise.choice");
const SEVERAL = example<Exercise>("exercise.choices");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// --- Where the point can stop, and where the line is drawn --------------------

test("the widget's geometry is the line visuals.ts draws, for every tick", () => {
  const r = random(1212);
  for (let n = 0; n < 300; n++) {
    const step = r.pick([1, 2, 5, 0.5, 0.25, 0.1, 1 / 3, 1 / 4, 1 / 8, 1 / 12, 10]);
    const from = r.int(-5, 5) * step;
    const steps = r.int(1, 20);
    const visual: Visual<"number_line"> = { kind: "number_line", from, to: from + steps * step, step, ...(r.chance(0.5) ? { title: "Coloca el punto" } : {}) };
    const svg = renderVisual(visual, undefined, "es");
    const geometry = lineGeometry(visual);
    const lines = [...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)" stroke="#111" stroke-width="(\d+)"/g)]
      .map((m) => ({ x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4], width: +m[5] }));
    const axis = lines.find((l) => l.width === 3);
    assert.ok(axis);
    assert.deepEqual([axis.x1, axis.y1, axis.x2], [geometry.left, geometry.y, geometry.right], JSON.stringify(visual));
    const ticks = lines.filter((l) => l.width === 2 && l.x1 === l.x2 && Math.abs(l.y1 - (geometry.y - TICK)) < 1e-9);
    assert.equal(ticks.length, steps + 1, JSON.stringify(visual));
    assert.equal(geometry.ticks.length, steps + 1, JSON.stringify(visual));
    ticks.forEach((t, i) => assert.ok(Math.abs(t.x1 - geometry.x(from + i * step)) < 1e-6, JSON.stringify([visual, i])));
  }
});

test("the point stops on ticks, on snapDivisions places between, and at the end", () => {
  const places = (visual: Omit<Visual<"number_line">, "kind">) => snapPlaces({ kind: "number_line", respond: { mode: "point" }, ...visual }).places;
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

// Regression: #603, the bands were sized as if the board were 360 CSS px wide on a 360 px phone; it is
// drawn at PHONE_SCALE there, so each was under 44 px.
test("every band a finger taps or drags on a drawing is 44 CSS pixels across on the smallest phone", () => {
  assert.ok(FINGER * PHONE_SCALE >= 44);
  for (const [name, across] of [["a number line's band", BAND], ["what a tap opens", REACH], ["a tool's grip", GRIP],
    ["a plane's point", 2 * PLANE_REACH], ["a picture's marker", 2 * MARKER_REACH]] as const) {
    assert.ok(across * PHONE_SCALE >= 44, `${name}: ${across * PHONE_SCALE} px`);
  }
  const { layer } = page(LINE);
  assert.equal(Number(layer()!.querySelector(".board-hit")!.getAttribute("height")), BAND);
});

// Regression: #603, a phone took a drag that started on a handle for a pan of the board, and cancelled
// the pointer after a few pixels; touch-action on an SVG's children does not stop it in Chromium.
test("a finger that lands on a handle is held for the drag, anywhere else on the drawing it scrolls the board", () => {
  const { document, TouchEvent } = testWindow();
  const touch = (target: Element) => {
    const event = new TouchEvent("touchstart", { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  document.body.innerHTML = '<svg><text>Título</text><g class="handle"><rect/></g></svg>';
  const svg = document.querySelector("svg")!, [text, handle] = [document.querySelector("text")!, document.querySelector("rect")!];
  let locked = false;
  const release = holdTouch(svg, ".handle", () => locked);
  assert.equal(touch(handle), true);
  assert.equal(touch(text), false);
  locked = true;
  assert.equal(touch(handle), false);
  locked = false;
  release();
  assert.equal(touch(handle), false);
  // Each widget that drags holds its own handles, while it takes an answer and until it goes.
  for (const [name, own] of [["number_line.point", ".board-answer-line"], ["coordinate_plane.linear", ".board-answer-plane"],
    ["plot.values", "g.board-answer-plot"], ["sorter.arrange", ".board-answer-arrange"]] as const) {
    const board = page(example(name));
    const svg = board.element.querySelector("svg")!;
    const hit = svg.querySelector(`${own} .board-hit`)!;
    const layer = hit.closest(own)!;
    const held = (target: Element) => {
      const event = new board.window.TouchEvent("touchstart", { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(held(hit), true, name);
    assert.equal(held(svg), false, name);
    board.answers.drawn(null);
    // Gone with the widget: its layer put back on the drawing holds nothing.
    svg.append(layer);
    assert.equal(held(hit), false, name);
  }
});

test("while a widget is on the board the page says so, for a phone's board to take the room it needs", () => {
  const board = page(LINE);
  const root = board.document.documentElement;
  assert.equal(root.hasAttribute("data-answering"), true);
  // Reviewing the history takes the widget off, and the mark with it; the live drawing brings both back.
  board.draw(false);
  assert.equal(root.hasAttribute("data-answering"), false);
  board.draw(true);
  assert.equal(root.hasAttribute("data-answering"), true);
  board.answers.drawn(null);
  assert.equal(root.hasAttribute("data-answering"), false);
});

// --- The number line widget ---------------------------------------------------

test("the arrow keys move the point a place, Page keys a tick, Home and End to the ends", () => {
  const board = page(LINE);
  const layer = board.layer();
  assert.ok(layer);
  assert.equal(board.state(), null);
  assert.equal(layer.getAttribute("role"), "slider");
  assert.equal(layer.getAttribute("aria-valuetext"), wordsIn("es", "session.answer_point_empty"));
  const moves: [string, number][] = [["ArrowRight", 0], ["ArrowRight", 0.25], ["ArrowUp", 0.5], ["ArrowLeft", 0.25], ["PageUp", 0.75],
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
  assert.equal(fresh.layer()?.getAttribute("aria-valuetext"), wordsIn("es", "session.answer_between", { tick: 4, next: 5, part: 1, parts: 2 }));
});

test("a tap or a drag puts the point at the nearest place it can stop", () => {
  const board = page(LINE);
  const svg = board.element.querySelector("svg");
  // The page's pixels are the drawing's units here, shifted by 10.
  assert.ok(svg);
  svg.getScreenCTM = () => new board.window.DOMMatrix().translate(10, 0);
  const { x } = lineGeometry(LINE);
  const layer = board.layer();
  assert.ok(layer);
  const pointer = (type: string, value: number, extra: PointerEventInit = {}) => layer.dispatchEvent(new board.window.PointerEvent(type,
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
  assert.ok(layer);
  assert.equal(board.done()!.disabled, true);
  assert.equal(board.done()!.textContent, "Listo");
  board.key(layer, "ArrowRight");
  assert.equal(board.done()!.disabled, false);
  board.key(layer, "Enter");
  await tick();
  assert.deepEqual(board.sent, [{ revision: REVISION, kind: "number_line", mode: "point", state: { value: 0 }, submitted: true }]);
  // Taken: the view says it was sent, and «Listo» waits for a change.
  assert.equal(valid(board.answers.response()).submitted, true);
  assert.equal(board.done()!.disabled, true);
  board.done()!.click();
  await tick();
  assert.equal(board.sent.length, 1);
  board.key(layer, "ArrowRight");
  assert.equal(board.answers.response()?.submitted, false);
  // A call that did not go through, and one the tutor refused, say so and can be sent again.
  for (const _ of [1, 2]) {
    board.done()!.click();
    await tick();
    assert.equal(board.note()!.hidden, false);
    assert.equal(board.note()!.textContent, wordsIn("es", "session.answer_again"));
    assert.equal(board.done()!.disabled, false);
  }
  assert.equal(board.sent.length, 3);
});

test("an answer found right locks the widget and stays to be read", async () => {
  const board = page(LINE, { replies: [{ accepted: true, open: false }] });
  board.key(board.layer(), "End");
  board.done()!.click();
  await tick();
  assert.equal(board.answers.current?.closed, true);
  assert.equal(board.layer()?.getAttribute("aria-disabled"), "true");
  board.key(board.layer(), "Home");
  assert.deepEqual(board.state(), { value: 2 });
  assert.equal(board.done()!.disabled, true);
});

test("the tutor refusing what it read lets the student send it again", async () => {
  const board = page(LINE);
  board.key(board.layer(), "End");
  board.done()!.click();
  await tick();
  assert.equal(board.answers.response()?.submitted, true);
  board.answers.refused("another-revision");
  assert.equal(board.answers.response()?.submitted, true);
  board.answers.refused(REVISION);
  assert.equal(board.answers.response()?.submitted, false);
  assert.equal(board.done()!.disabled, false);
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
  assert.equal(board.layer()?.getAttribute("aria-valuenow"), "2");
  ink = true;
  board.draw(true);
  assert.equal(board.layer(), null);
  assert.deepEqual(board.state(), { value: 2 });
});

// --- The exercise widget ------------------------------------------------------

test("one option is chosen at a time and several can be marked, each state the contract's", async () => {
  const one = page(ONE);
  assert.equal(one.element.querySelector(".board-question h3")?.textContent, ONE.title);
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
  const chosen = () => {
    const selected = several.state()?.chosen ?? [];
    assert.ok(Array.isArray(selected) && selected.every(Number.isInteger));
    return selected;
  };
  // Every combination of marks, tapped in a seeded order.
  const r = random(44);
  for (let set = 1; set < 2 ** marks.length; set++) {
    const wanted = marks.map((_, i) => i).filter((i) => set & (1 << i));
    const now = new Set(chosen());
    const flips = marks.map((_, i) => i).filter((i) => wanted.includes(i) !== now.has(i));
    for (const i of flips.sort(() => r.next() - 0.5)) marks[i].click();
    assert.deepEqual(valid(several.answers.response()).state, { chosen: wanted });
  }
  for (const i of [0, 1, 2, 3]) if (chosen().includes(i)) marks[i].click();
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
  ] satisfies [AnswerReply, boolean][]) {
    const board = page(ONE, { replies: [reply] });
    board.options()[1].click();
    board.done()!.click();
    await tick();
    const list = board.element.querySelector<HTMLElement>(".board-answer-rationales")!;
    assert.equal(list.hidden, !shown);
    if (shown) {
      assert.deepEqual([...list.children].map((li) => li.textContent), ONE.options.map((option, i) => `${option}: ${rationales[i]}`));
      // Drawn again, it is still there.
      board.draw(true);
      assert.equal(board.element.querySelector<HTMLElement>(".board-answer-rationales")!.hidden, false);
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
  let answer: AnswerEnvelope | null = null;
  const refused: string[] = [];
  const board = new Board({ visible: () => true, canApply: () => true, language: () => "es", paint() {}, display() {},
    answer: () => answer, refused: (revision) => refused.push(revision) });
  board.replace(LINE);
  assert.equal("answer" in board.view()!, false);
  answer = { revision: board.drawn, kind: "number_line", mode: "point", state: { value: 0.75 }, submitted: false };
  const view = board.handle({ read: true }).view;
  assert.deepEqual(view?.answer, valid(answer));
  // The drawing's revision stays while taps and presses change the board's.
  const drawn = board.drawn;
  board.interrupt();
  assert.equal(board.drawn, drawn);
  assert.notEqual(board.view()?.revision, drawn);
  assert.equal(board.handle({ refused: { revision: drawn, reason: "stale" } }).applied, true);
  assert.deepEqual(refused, [drawn]);
  board.replace(ONE);
  assert.notEqual(board.drawn, drawn);
});
