import assert from "node:assert/strict";
import { test } from "node:test";
import { BoardHistory } from "../public/board-history.js";
import { Board } from "../public/board.js";

function rectangle(width) {
  return { kind: "rectangle", width, height: 4, unit: "cm" };
}

test("review reads the visible step while live visuals arrive, and returning live invalidates stale tutor edits", () => {
  let drawn, board;
  const history = new BoardHistory(repaint => {
    if (repaint) {
      drawn = (history.selected ?? history.live)?.visual;
      board.interrupt();
    }
  }, { limit: 3 });
  board = new Board({
    visible: () => true, canApply: () => true, language: () => "es",
    paint: visual => { if (!history.selected) drawn = visual; },
    reviewed: () => history.selected,
    changed: () => history.record({ visual: board.visual, scene: board.scene, point: board.point, options: board.options() }),
  });
  board.enable();
  board.replace(rectangle(1));
  board.replace(rectangle(2));
  history.move(-1);
  const old = board.view();
  assert.equal(old.scene.width, 1);
  for (const n of [3, 4, 5, 6]) board.replace(rectangle(n));
  assert.equal(history.steps.length, 3);
  assert.equal(drawn.width, 1);
  assert.equal(board.view().scene.width, 1);
  assert.equal(board.handle({ expect: board.view().revision, scene: rectangle(7) }).applied, false);
  const beforeReturn = board.view().revision;
  history.follow();
  assert.equal(drawn.width, 6);
  assert.equal(board.view().scene.width, 6);
  assert.equal(board.handle({ expect: beforeReturn, scene: rectangle(7) }).applied, false);
});

test("playback starts at the first step, changes pace immediately, pauses and discards all state on exit", () => {
  let tick = null, delay;
  const history = new BoardHistory(() => {}, {
    schedule(fn, ms) { tick = fn; delay = ms; return 1; },
    cancel() { tick = null; },
  });
  for (let n = 1; n <= 3; n++) history.record({ visual: rectangle(n) });
  const first = history.steps[0];
  history.narrate(first, " Compare the sides. ");
  assert.equal(first.narration, "Compare the sides.");
  history.toggle();
  assert.equal(history.index, 0);
  assert.equal(delay, 3000);
  history.setSpeed(2);
  assert.equal(delay, 1500);
  tick();
  assert.equal(history.index, 1);
  history.toggle();
  assert.equal(tick, null);
  history.toggle();
  tick();
  assert.equal(history.index, 2);
  assert.equal(history.timer, null);
  history.reset();
  history.narrate(first, "late words from the previous room");
  assert.equal(first.narration, "Compare the sides.");
  assert.deepEqual(history.steps, []);
  assert.equal(history.speed, 1);
});

test("a card can be reviewed while its original live surface stays with the engine", () => {
  const history = new BoardHistory(() => {});
  const card = { visual: { kind: "exercise", lines: ["2 + 2"] }, scene: null, point: null };
  history.record(card, false);
  history.record(card, false);
  assert.equal(history.steps.length, 1);
  assert.equal(history.live, null);
  history.move(0);
  assert.deepEqual(history.selected.visual, card.visual);
  history.follow();
  assert.equal(history.selected, null);
  assert.equal(history.live, null);
});

test("a question resumes the reviewed tutor drawing, leaves engine exercises read-only and rejects an older tutor edit", () => {
  const history = new BoardHistory(() => {});
  let board, editable = true;
  board = new Board({
    visible: () => true, canApply: () => true, language: () => "es", paint() {},
    reviewed: () => history.selected,
    changed() {
      history.record({ visual: board.visual, scene: board.scene, point: board.point, options: board.options(), editable });
    },
    resume() { history.selected = null; history.live = null; },
  });
  board.enable();
  board.replace(rectangle(2));
  editable = false;
  board.replace(rectangle(4));
  history.move(0);
  board.ask();
  assert.equal(history.selected.scene.width, 4);
  history.move(-1);
  const beforeSpeaking = board.view();
  editable = true;
  board.ask();
  assert.equal(history.selected, null);
  assert.equal(board.view().scene.width, 2);
  assert.deepEqual(history.steps.map(s => s.scene.width), [2, 4, 2]);
  const change = { scene: { kind: "rectangle", width: 2, height: 4, mark: "left" }, keepPoint: true };
  assert.equal(board.handle({ ...change, expect: beforeSpeaking.revision }).applied, false);
  assert.equal(board.handle({ ...change, expect: board.view().revision }).applied, true);
  assert.equal(board.view().scene.mark, "left");
});

test("adjusting a perimeter step preserves its fence across drawing, review, interruption and another design", () => {
  const history = new BoardHistory(() => {});
  let board;
  board = new Board({
    visible: () => true, canApply: () => true, language: () => "es", paint() {},
    reviewed: () => history.selected,
    changed() { history.record({ visual: board.visual, scene: board.scene, point: null, editable: true }); },
    resume() { history.selected = null; history.live = null; },
  });
  const first = { kind: "perimeter", startWidth: 2, startHeight: 8, width: 2, height: 8, unit: "m" };
  board.replace(first);
  const pending = board.view().revision;
  board.adjustWidth(3);
  assert.deepEqual(board.view().scene, { ...first, width: 3, height: 7 });
  assert.equal(board.handle({ expect: pending, scene: first }).applied, false);
  assert.deepEqual(history.steps.map(s => s.visual.width), [2, 3]);
  history.move(-1);
  board.adjustWidth(4);
  assert.deepEqual(board.view().scene, first);
  board.ask();
  board.adjustWidth(4);
  assert.deepEqual(board.view().scene, { ...first, width: 4, height: 6 });
  assert.deepEqual(history.steps.map(s => s.visual.width), [2, 3, 2, 4]);
});
