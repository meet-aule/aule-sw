import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../web/src/board.ts";
import { sceneOf, validPerimeter } from "../web/src/board-scene.ts";
import type { BoardScene, Visual } from "../web/src/board-types.ts";

function board(paint: Board["paint"] = () => {}) {
  return new Board({ visible: () => true, canApply: () => true, language: () => "es", display() {}, paint });
}

test("editing an input, history frame or tutor view cannot silently change the live drawing", () => {
  const surface = board();
  const diagram: Visual<"diagram"> = { kind: "diagram", items: [{ part: "d1", shape: "arrow", points: [[10, 20], [80, 70]] }] };
  const expected = structuredClone(diagram);
  assert.equal(surface.frame(true), null);
  surface.replace(diagram);
  const revision = surface.view()!.revision;
  diagram.items.length = 0;
  const frame = surface.frame(true);
  const scene = surface.view()?.scene;
  assert.ok(frame?.visual.kind === "diagram" && scene?.kind === "diagram");
  frame.visual.items[0].points[0][0] = 99;
  scene.items[0].shape = "line";
  assert.deepEqual(surface.view(), { revision, scene: expected, point: null });
  assert.deepEqual(surface.frame(false), { visual: expected, scene: expected, point: null, options: undefined, editable: false });
});

test("unknown tutor scene kinds cannot be silently drawn as fraction bars", () => {
  const painted: Visual[] = [];
  const surface = board(visual => painted.push(visual));
  surface.enable();
  surface.replace({ kind: "rectangle", width: 2, height: 8, unit: "cm" });
  const view = surface.view();
  assert.ok(view);
  // Deliberately violate the wire contract, as an older client might.
  const scene = { kind: "other", rows: [[1, 2]] };
  const response = surface.handle({ expect: view.revision, scene: scene as BoardScene });
  assert.deepEqual(response, { applied: false, view });
  assert.equal(painted.length, 1);
});

test("an invalid width or perimeter cannot be committed even by a view with no validation", () => {
  const surface = board();
  const valid: Visual<"perimeter"> = { kind: "perimeter", startWidth: 2, startHeight: 8, width: 3, height: 7, unit: "m" };
  surface.replace(valid);
  surface.enable();
  const view = surface.view();
  assert.ok(view);
  for (const change of [{ width: 4 }, { width: 0, height: 10 }, { width: 2.5, height: 7.5 }, { unit: "km" }]) {
    const invalid = { ...valid, ...change } as Visual<"perimeter">;
    assert.equal(validPerimeter(invalid), false);
    assert.throws(() => sceneOf(invalid), /Invalid equal-perimeter comparison/);
    assert.deepEqual(surface.handle({ expect: view.revision, scene: invalid }), { applied: false, view });
  }
});
