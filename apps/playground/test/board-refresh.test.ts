// "Actualizar pizarra" asks the tutor (contracts/board/refresh.v1): what the page sends, what it
// makes of the answer, and which drawing it says it has. The drawings are invented.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { askForTheBoard } from "../web/src/board-refresh.ts";
import { Board } from "../web/src/board.ts";
import type { BoardFrame, Visual } from "../web/src/board-types.ts";
import { wordsIn } from "../web/src/i18n.ts";

const contract = JSON.parse(readFileSync(new URL("../../../contracts/board/refresh.v1.schema.json", import.meta.url), "utf8"));
const ID = "bb5afa6e-ce3c-482e-8512-b7e8c79fb60f";
const states: string[] = contract.$defs.reply.properties.board.enum;

test("the page sends the drawing it has and reads each answer of the contract, with words for the child in both languages", async () => {
  const sent: string[] = [];
  for (const state of states) {
    const found = await askForTheBoard(async (payload) => { sent.push(payload); return JSON.stringify({ board: state }); }, ID);
    assert.equal(found, state);
    for (const language of ["es", "en"]) {
      const said = wordsIn(language, `session.board_refresh_${state}`);
      assert.ok(said && !said.includes("board_refresh"), `${language} ${state}`);
    }
  }
  assert.deepEqual(sent.map((payload) => JSON.parse(payload)), states.map(() => ({ revision: ID })));
});

test("a tutor that does not know the call is told apart from one that could not answer", async () => {
  const failing = (error: unknown) => askForTheBoard(async () => { throw error; }, "");
  assert.equal(await failing(Object.assign(new Error("Method not supported at destination"), { code: 1400 })), null);
  assert.equal(await failing(Object.assign(new Error("Response timeout"), { code: 1502 })), "unavailable");
  assert.equal(await failing(new Error("the room is closed")), "unavailable");
  for (const answer of ["", "{", "null", "[]", "{}", '{"board":"other"}', '{"board":3}']) {
    assert.equal(await askForTheBoard(async () => answer, ""), "unavailable", answer);
  }
});

test("a call that never ends is given up on in time", async () => {
  assert.equal(await askForTheBoard(() => new Promise(() => {}), "", 20), "unavailable");
});

test("the page has the drawing the tutor sent last through taps and its own redraws, and not once it went back to another", () => {
  let reviewed: BoardFrame | null = null;
  const drawn: Visual[] = [];
  const board = new Board({
    visible: () => true, canApply: () => true, language: () => "es", paint: (visual) => { drawn.push(visual); },
    display: (visual) => board.replace(visual), reviewed: () => reviewed, resume: () => { reviewed = null; },
  });
  assert.equal(board.held, "", "an empty board");
  const revision = () => board.view()!.revision;
  const circle = { kind: "circles", rows: [[3, 8]], mark: null };
  const first = board.handle({ expect: revision(), scene: circle as never, keepPoint: false });
  assert.equal(first.applied, true);
  const held = board.held;
  assert.equal(held, first.view!.revision, "the revision the tutor was told");
  board.selectPart("r1c2");
  board.interrupt();
  assert.notEqual(revision(), held);
  assert.equal(board.held, held);
  // A step of before, asked about, is the board's drawing now.
  const before = board.frame(true);
  const next = board.handle({ expect: revision(), replace: { kind: "exercise", lines: ["64 − 28 = ?"] } as Visual });
  assert.equal(board.held, next.view!.revision);
  reviewed = before;
  board.ask();
  assert.notEqual(board.held, next.view!.revision);
  assert.notEqual(board.held, "");
  board.reset();
  assert.equal(board.held, "");
});

test("a rectangle the student resizes is still the tutor's drawing", () => {
  const board = new Board({ visible: () => true, canApply: () => true, language: () => "es", paint: () => {}, display: () => {} });
  const scene: Visual<"perimeter"> = { kind: "perimeter", startWidth: 48, startHeight: 30, width: 48, height: 30, unit: "cm" };
  const { applied, view } = board.handle({ expect: board.view()!.revision, scene, keepPoint: false });
  assert.equal(applied, true);
  board.adjustWidth(40);
  assert.notEqual(board.view()!.revision, view!.revision, "the student changed it");
  assert.equal(board.held, view!.revision);
});
