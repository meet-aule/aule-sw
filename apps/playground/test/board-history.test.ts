import assert from "node:assert/strict";
import { test } from "node:test";
import { printedHeight } from "../web/src/visuals/exercise.ts";
import { H } from "../web/src/visuals/design.ts";
import { BoardHistory } from "../web/src/board-history.ts";
import { Board } from "../web/src/board.ts";
import type { BoardFrame, BoardScene, Visual } from "../web/src/board-types.ts";

function widthOf(drawing?: BoardScene | Visual | null) {
  assert.ok(drawing?.kind === "rectangle" || drawing?.kind === "perimeter");
  return drawing.width;
}

function rectangle(width: number): Visual<"rectangle"> {
  return { kind: "rectangle", width, height: 4, unit: "cm" };
}

test("review reads the visible step while live visuals arrive, and returning live invalidates stale tutor edits", () => {
  let drawn: Visual | undefined;
  const history = new BoardHistory(repaint => {
    if (repaint) {
      drawn = (history.selected ?? history.live)?.visual;
      board.interrupt();
    }
  }, { limit: 3 });
  const board: Board = new Board({ display() {},
    visible: () => true, canApply: () => true, language: () => "es",
    paint: visual => { if (!history.selected) drawn = visual; },
    reviewed: () => history.selected,
    changed: () => history.record(board.frame(true)!),
  });
  board.enable();
  board.replace(rectangle(1));
  board.replace(rectangle(2));
  history.move(-1);
  const old = board.view();
  assert.equal(widthOf(old?.scene), 1);
  for (const n of [3, 4, 5, 6]) board.replace(rectangle(n));
  assert.equal(history.steps.length, 3);
  assert.equal(widthOf(drawn), 1);
  assert.equal(widthOf(board.view()?.scene), 1);
  assert.equal(board.handle({ expect: board.view()!.revision, scene: rectangle(7) }).applied, false);
  const beforeReturn = board.view()!.revision;
  history.follow();
  assert.equal(widthOf(drawn), 6);
  assert.equal(widthOf(board.view()?.scene), 6);
  assert.equal(board.handle({ expect: beforeReturn, scene: rectangle(7) }).applied, false);
});

test("playback starts at the first step, changes pace immediately, pauses and discards all state on exit", () => {
  let tick: (() => void) | null = null;
  let delay: number | undefined;
  function advance() {
    assert.ok(tick);
    tick();
  }
  const history = new BoardHistory(() => {}, {
    schedule(fn, ms) { tick = fn; delay = ms; return 1; },
    cancel() { tick = null; },
  });
  for (let n = 1; n <= 3; n++) history.record({ visual: rectangle(n), scene: rectangle(n), point: null });
  const first = history.steps[0];
  history.narrate(first, " Compare the sides. ");
  assert.equal(first.narration, "Compare the sides.");
  history.toggle();
  assert.equal(history.index, 0);
  assert.equal(delay, 3000);
  history.setSpeed(2);
  assert.equal(delay, 1500);
  advance();
  assert.equal(history.index, 1);
  history.toggle();
  assert.equal(tick, null);
  history.toggle();
  advance();
  assert.equal(history.index, 2);
  assert.equal(history.timer, null);
  history.reset();
  history.narrate(first, "late words from the previous room");
  assert.equal(first.narration, "Compare the sides.");
  assert.deepEqual(history.steps, []);
  assert.equal(history.speed, 1);
});

test("the default playback timer starts and stops without a browser window", () => {
  const history = new BoardHistory(() => {});
  for (const width of [1, 2]) history.record({ visual: rectangle(width), scene: rectangle(width), point: null });
  history.toggle();
  assert.notEqual(history.timer, null);
  history.stop();
  assert.equal(history.timer, null);
  assert.equal(history.index, 0);
});

test("a card can be reviewed while its original live surface stays with the engine", () => {
  const history = new BoardHistory(() => {});
  const card: BoardFrame = { visual: { kind: "exercise", lines: ["2 + 2"] }, scene: null, point: null };
  history.record(card, false);
  history.record(card, false);
  assert.equal(history.steps.length, 1);
  assert.equal(history.live, null);
  history.move(0);
  assert.deepEqual(history.selected?.visual, card.visual);
  history.follow();
  assert.equal(history.selected, null);
  assert.equal(history.live, null);
});

test("a question resumes the reviewed tutor drawing, leaves engine exercises read-only and rejects an older tutor edit", () => {
  const history = new BoardHistory(() => {});
  let editable = true;
  const board: Board = new Board({ display() {},
    visible: () => true, canApply: () => true, language: () => "es", paint() {},
    reviewed: () => history.selected,
    changed() {
      history.record(board.frame(editable)!);
    },
    resume() { history.selected = null; history.live = null; },
  });
  board.enable();
  board.replace(rectangle(2));
  editable = false;
  board.replace(rectangle(4));
  history.move(0);
  board.ask();
  assert.equal(widthOf(history.selected?.scene), 4);
  history.move(-1);
  const beforeSpeaking = board.view();
  editable = true;
  board.ask();
  assert.equal(history.selected, null);
  assert.equal(widthOf(board.view()?.scene), 2);
  assert.deepEqual(history.steps.map(s => widthOf(s.scene)), [2, 4, 2]);
  const change = { scene: { kind: "rectangle", width: 2, height: 4, mark: "left" }, keepPoint: true } as const;
  assert.equal(board.handle({ ...change, expect: beforeSpeaking!.revision }).applied, false);
  assert.equal(board.handle({ ...change, expect: board.view()!.revision }).applied, true);
  assert.equal(board.view()?.scene?.mark, "left");
});

test("adjusting a perimeter step preserves its fence across drawing, review, interruption and another design", () => {
  const history = new BoardHistory(() => {});
  const board: Board = new Board({ display() {},
    visible: () => true, canApply: () => true, language: () => "es", paint() {},
    reviewed: () => history.selected,
    changed() { history.record(board.frame(true)!); },
    resume() { history.selected = null; history.live = null; },
  });
  const first: Visual<"perimeter"> = { kind: "perimeter", startWidth: 2, startHeight: 8, width: 2, height: 8, unit: "m" };
  board.replace(first);
  const pending = board.view()!.revision;
  board.adjustWidth(3);
  assert.deepEqual(board.view()?.scene, { ...first, width: 3, height: 7 });
  assert.equal(board.handle({ expect: pending, scene: first }).applied, false);
  assert.deepEqual(history.steps.map(s => widthOf(s.visual)), [2, 3]);
  history.move(-1);
  board.adjustWidth(4);
  assert.deepEqual(board.view()?.scene, first);
  board.ask();
  board.adjustWidth(4);
  assert.deepEqual(board.view()?.scene, { ...first, width: 4, height: 6 });
  assert.deepEqual(history.steps.map(s => widthOf(s.visual)), [2, 3, 2, 4]);
});

test("notes keep three recent, distinct explanations and never repeat the exercise on the board", () => {
  const history = new BoardHistory(() => {});
  history.record({ visual: { kind: "exercise", lines: ["Compara", "1/2 y 1/3."] }, point: null, scene: null }, false);
  const step = history.steps[0];
  const caption = () => step.narration;
  history.narrate(step, "¿Compara 1/2 y 1/3?");
  assert.equal(caption(), "");
  for (const text of ["Primero.", "Mira las partes.", "Mira   las partes.", "8 + 3", "8 − 3"]) history.narrate(step, text);
  assert.equal(caption(), "Mira las partes.\n8 + 3\n8 − 3");
  history.narrate(step, "8 + 3");
  assert.equal(caption(), "Mira las partes.\n8 − 3\n8 + 3");
  history.narrate(step, "Texto ".repeat(1000));
  assert.ok(caption().length <= 480);
  assert.ok(caption().endsWith("8 + 3"), "an oversized fragment never crowds out a complete line");
});

test("printed notes condense old and repeated drawings without removing replay steps or selections", () => {
  const history = new BoardHistory(() => {});
  for (let width = 1; width <= 15; width++) history.record({ visual: rectangle(width), scene: rectangle(width), point: null });
  history.record({ visual: rectangle(6), scene: rectangle(6), point: null });
  history.narrate(history.live, "Última explicación.");
  history.move(-1);
  const selected = history.selected;
  const notes = history.notes();
  assert.deepEqual(notes.map(step => widthOf(step.visual)), [4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 6]);
  assert.equal(notes.at(-1)?.narration, "Última explicación.");
  assert.equal(history.steps.length, 16);
  assert.equal(history.selected, selected);
  history.reset();
  assert.deepEqual(history.notes(), []);
});

test("printed questions keep room for fractions and wrapping, and leave titled exercises and choices whole", () => {
  const short: Visual<"exercise"> = { kind: "exercise", lines: ["4 + 3"] };
  const fraction = printedHeight({ ...short, lines: ["1/2 + 1/4"] });
  assert.ok(fraction > printedHeight(short));
  assert.ok(fraction < H / 2);
  assert.ok(printedHeight({ ...short, lines: ["1/2 + 1/4", "3/8 + 1/8"] }) > fraction);
  assert.equal(printedHeight({ ...short, title: "Suma" }), H);
  assert.equal(printedHeight({ ...short, options: ["5", "6", "7"] }), H);
});
