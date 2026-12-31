import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Board } from "../web/src/board.ts";
import { BOARD_RPC, registerBoard } from "../web/src/board-rpc.ts";
import { perimeterWidths } from "../web/src/board-scene.ts";
import { renderVisual, selectVisualPart } from "../web/src/visuals.ts";
import type { BoardFrame, BoardScene, Visual } from "../web/src/board-types.ts";

type Step = { scene: BoardScene };
type Reply = {
  view: ReturnType<Board["view"]>;
  applied?: boolean;
  diagrams?: boolean;
  counterIcons?: boolean;
  methodVisuals?: boolean;
  maps?: boolean;
  exerciseOptions?: boolean;
  empty?: boolean;
};
const examples: Record<string, Step[]> = JSON.parse(
  readFileSync(new URL("../../../contracts/board/lesson.v1.example.json", import.meta.url), "utf8"),
);

test("an adjustable rectangle accepts only integer widths that keep both sides within fifty units", () => {
  const board = new Board({ display() {}, canApply: () => true, visible: () => true, language: () => "en", paint() {} });
  const initial: Visual<"perimeter"> = { kind: "perimeter", startWidth: 48, startHeight: 30, width: 48, height: 30, unit: "cm" };
  board.replace(initial);
  assert.deepEqual(perimeterWidths(initial), { min: 28, max: 50 });
  for (const width of [27, 28.5, 51, NaN]) board.adjustWidth(width);
  assert.deepEqual(board.view()?.scene, initial);
  board.adjustWidth(28);
  assert.deepEqual(board.view()?.scene, { ...initial, width: 28, height: 50 });
  board.adjustWidth(50);
  assert.deepEqual(board.view()?.scene, { ...initial, width: 50, height: 28 });
  assert.deepEqual(perimeterWidths({ startWidth: 1, startHeight: 1 }), { min: 1, max: 1 });
});

function tab(language = "es", exerciseOptions = true) {
  let markup = "", visible = true, canApply = true;
  const element = { contains: () => true, querySelector: () => null };
  const board = new Board({ display() {}, language: () => language, visible: () => visible, canApply: () => canApply,
    paint: (visual, options) => { markup = renderVisual(visual, options); } });
  let rpc!: (data: Parameters<Board["handle"]>[0], callerIdentity?: string) => Promise<Reply>;
  registerBoard({ localParticipant: { registerRpcMethod(name, handler) {
    assert.equal(name, BOARD_RPC);
    rpc = async (data, callerIdentity = "tutor") => JSON.parse(await handler({
      callerIdentity, payload: JSON.stringify(data), requestId: "test", responseTimeout: 1000,
    }));
  } } }, board, identity => identity === "tutor", { exerciseOptions });
  async function read() {
    const { view } = await rpc({ read: true });
    assert.ok(view);
    return view;
  }
  async function apply(item: Step, keepPoint = false) {
    return await rpc({ expect: (await read()).revision, scene: item.scene, keepPoint });
  }
  function point(id: string, type = "click", key?: string) {
    assert.ok(markup.includes(`data-part="${id}"`));
    const target = { dataset: { part: id }, setAttribute() {} };
    const event = new Event(type, { cancelable: true });
    Object.defineProperties(event, {
      key: { value: key },
      currentTarget: { value: element },
      target: { value: { closest: () => target } },
    });
    selectVisualPart(event, board);
    return event.cancelBubble;
  }
  return { board, rpc, read, apply, point, markup: () => markup, visible: (v: boolean) => { visible = v; }, canApply: (v: boolean) => { canApply = v; } };
}

test("the board advertises pictograms on its first read", async () => {
  const capabilities = await tab().rpc({ read: true });
  assert.equal(capabilities.counterIcons, true);
  assert.equal(capabilities.methodVisuals, true);
  assert.equal(capabilities.maps, false, "a page the server gave no maps says so");
});

test("the tutor sees whether this session can submit an exercise from the board", async () => {
  assert.equal((await tab("es", true).rpc({ read: true })).exerciseOptions, true);
  assert.equal((await tab("es", false).rpc({ read: true })).exerciseOptions, false);
});

test("the tutor is told when an earlier step is in front of the student", async () => {
  let reviewed: BoardFrame | null = null;
  const board = new Board({ display() {}, visible: () => true, canApply: () => true, language: () => "es", paint() {}, reviewed: () => reviewed });
  let rpc!: () => Promise<{ reviewing?: boolean }>;
  registerBoard({ localParticipant: { registerRpcMethod(_name, handler) {
    rpc = async () => JSON.parse(await handler({ callerIdentity: "tutor", payload: '{"read":true}', requestId: "test", responseTimeout: 1000 }));
  } } }, board, () => true, { exerciseOptions: true });
  assert.equal((await rpc()).reviewing, false);
  reviewed = { visual: { kind: "exercise", lines: ["7 + 5"] }, scene: null, point: null, options: undefined, editable: false } as unknown as BoardFrame;
  assert.equal((await rpc()).reviewing, true);
});

// The board lives in the page: one loaded again has none, and the tutor puts its last drawing back (#936).
test("the tutor is told when the page has no drawing", async () => {
  const page = tab();
  assert.equal((await page.rpc({ read: true })).empty, true);
  assert.equal((await page.apply(examples.fraction[0])).empty, false);
  assert.equal((await page.rpc({ read: true })).empty, false);
  page.board.reset();
  assert.equal((await page.rpc({ read: true })).empty, true);
});

test("an actual cell and side are selectable and labelled in either session language", async () => {
  for (const language of ["en", "es"]) {
    const page = tab(language);
    assert.equal((await page.apply(examples.fraction[0])).applied, true);
    assert.equal((await page.apply(examples.fraction[1], true)).applied, true);
    assert.equal((page.markup().match(/role="button"/g) || []).length, 6);
    assert.ok(page.markup().includes(language === "en" ? "Bar 2, part 3 of 4" : "Barra 2, parte 3 de 4"));
    page.point("r2c3");
    assert.equal((await page.read()).point, "r2c3");
    assert.equal((await page.apply(examples.fraction[2], true)).view?.point, "r2c3");
    assert.equal((await page.apply(examples.perimeter[0])).view?.point, null);
    assert.ok(page.markup().includes(language === "en" ? "Right side" : "Lado derecho"));
    assert.ok(page.point("right", "keydown", "Enter"));
    assert.equal((await page.read()).point, "right");
    assert.ok(page.point("left", "keydown", " "));
    assert.equal((await page.read()).point, "left");
  }
});

test("the tutor can compose, edit, mark and erase diagram objects on the selectable board", async () => {
  const page = tab("es");
  const [start, curve, mark, erased] = examples.diagram;
  const first = await page.apply(start);
  assert.equal(first.diagrams, true);
  assert.equal(first.applied, true);
  assert.match(page.markup(), /marker-end="url\(#arrow\)"/);
  assert.match(page.markup(), /data-board-draw="text"/);
  assert.match(page.markup(), /aria-label="d1. Flecha"/);
  assert.equal((await page.apply(curve)).applied, true);
  assert.equal((page.markup().match(/data-board-draw/g) || []).length, 1);
  assert.match(page.markup(), /<polyline [^>]+data-board-draw="stroke"/);
  assert.ok(page.point("d3", "keydown", "Enter"));
  assert.equal((await page.apply(mark, true)).view?.point, "d3");
  assert.match(page.markup(), /data-part="d3"[^>]+data-marked="true"/);
  assert.doesNotMatch(page.markup(), /data-board-draw/);
  assert.equal((await page.apply(erased)).applied, true);
  assert.doesNotMatch(page.markup(), /data-part="d2"/);
  assert.match(page.markup(), /data-part="d1"/);
});

test("diagram labels are escaped and numeric strokes cannot inject SVG markup", () => {
  const items: Visual<"diagram">["items"] = [{ part: "d1", shape: "text", points: [[5, 5]], label: "<tag> 1/2" }];
  const svg = renderVisual({ kind: "diagram", items });
  assert.match(svg, /&lt;tag&gt;/);
  assert.doesNotMatch(svg, /<tag>/);
  assert.match(svg, /<line /, "fractions are typeset");
  assert.throws(() => renderVisual({ kind: "diagram", items: [
    { part: "d1", shape: "stroke", points: [[1, 2], ['5" bad="' as unknown as number, 4]] },
  ] }));
});

test("reusing an item ID changes its shape while preserving the other ink", async () => {
  const page = tab("en");
  const items: Visual<"diagram">["items"] = [
    { part: "d1", shape: "box", points: [[70, 80], [20, 30]] },
    { part: "d2", shape: "line", points: [[20, 80], [70, 30]] },
  ];
  await page.apply({ scene: { kind: "diagram", items } });
  assert.match(page.markup(), /aria-label="d1. Rectangle"/);
  const updated: Visual<"diagram">["items"] = [{ ...items[0], shape: "ellipse" }, items[1]];
  const changed = await page.apply({ scene: { kind: "diagram", items: updated } });
  assert.ok(changed.view?.scene?.kind === "diagram");
  assert.equal(changed.view.scene.items.length, 2);
  assert.match(page.markup(), /<ellipse [^>]*data-board-draw="stroke"/);
  assert.doesNotMatch(page.markup(), /<line [^>]*data-board-draw="stroke"/);
  assert.match(page.markup(), /aria-label="d1. Ellipse"/);
});

test("an interruption or new point invalidates an in-flight step while retaining the exact drawing", async () => {
  const page = tab();
  await page.apply(examples.fraction[0]);
  const before = await page.read(), drawing = page.markup();
  page.board.interrupt();
  const late = await page.rpc({ expect: before.revision, scene: examples.fraction[1].scene, keepPoint: true });
  assert.equal(late.applied, false);
  assert.deepEqual(late.view?.scene, before.scene);
  assert.equal(page.markup(), drawing);
  const after = await page.read();
  page.point("r1c2");
  assert.equal((await page.rpc({ expect: after.revision, scene: examples.perimeter[0].scene })).applied, false);
  assert.equal((await page.read()).point, "r1c2");
  page.canApply(false);
  assert.equal((await page.apply(examples.fraction[1])).applied, false);
  page.visible(false);
  assert.equal((await page.rpc({ read: true })).view, null);
  assert.deepEqual(await page.rpc({ read: true }, "someone-else"), {});
  page.visible(true);
  page.board.reset();
  assert.equal((await page.read()).scene, null);
  assert.equal((await page.rpc({ expect: before.revision, scene: examples.fraction[1].scene })).applied, false);
});

test("a bar added by a step has its fraction written only when the tutor says so", async () => {
  const page = tab();
  const add = async (rows: [number, number][], labelled?: boolean) =>
    await page.rpc({ expect: (await page.read()).revision, scene: { kind: "bars", rows }, keepPoint: rows.length > 1, labelled });
  await add([[5, 6]], true);
  assert.match(page.markup(), />5\/6</);
  await add([[5, 6], [2, 3]]);
  assert.match(page.markup(), />5\/6</, "the bar that was up keeps its fraction");
  assert.doesNotMatch(page.markup(), />2\/3</, "the new one may be the question");
  await add([[1, 4]]);
  assert.doesNotMatch(page.markup(), /<text /);
});

test("scripted visuals keep their authored labels and replace the previous selection", async () => {
  const page = tab();
  await page.read();
  page.board.replace({ kind: "fraction_bars", fractions: [{ numerator: 1, denominator: 2, label: "A" }] });
  page.point("r1c2");
  await page.apply(examples.fraction[1], true);
  assert.ok(page.markup().includes(">A<"));
  page.board.replace({ kind: "exercise", lines: ["7 + 5"] });
  assert.equal((await page.read()).point, null);
  assert.equal((await page.read()).scene, null);
});

test("a pizza drawn by the tutor reports the exact slice that was selected", async () => {
  const page = tab("es");
  await page.read();
  page.board.replace({kind: "fraction_circle", fractions: [{numerator: 0, denominator: 4, labelled: false}]});
  assert.equal((page.markup().match(/role="button"/g) || []).length, 4);
  assert.ok(page.markup().includes("Círculo 1, porción 3 de 4"));
  page.point("r1c3");
  const {scene, point} = await page.read();
  assert.deepEqual(scene, {kind: "circles", rows: [[0,4]]});
  assert.equal(point, "r1c3");
});

test("a step gone back over gives way to a drawing only once the student has asked about it", () => {
  const drawn: Visual[] = [];
  const step = { visual: { kind: "exercise", lines: ["7 + 5"] }, scene: null, point: null, options: undefined, editable: false } as unknown as BoardFrame;
  const other = { ...step };
  let reviewed: BoardFrame | null = null;
  const board: Board = new Board({
    visible: () => true, canApply: () => true, language: () => "es", paint: (visual) => { drawn.push(visual); },
    display: (visual) => board.replace(visual), reviewed: () => reviewed, follow: () => { reviewed = null; board.interrupt(); },
  });
  const next: Visual = { kind: "exercise", lines: ["9 + 6"] };
  const puts = () => board.handle({ expect: board.view()?.revision, replace: next }).applied;
  reviewed = step;
  assert.equal(puts(), false, "only reading");
  board.ask();
  assert.equal(reviewed, step, "what they ask about stays in sight");
  reviewed = other;
  assert.equal(puts(), false, "they went on to read another step");
  reviewed = step;
  board.ask();
  assert.equal(board.handle({ expect: "stale", replace: next }).applied, false);
  assert.equal(reviewed, step);
  assert.equal(puts(), true);
  assert.equal(reviewed, null);
  assert.deepEqual(drawn, [next]);
});

test("the tutor clears only the board it read", async () => {
  const page = tab();
  await page.apply(examples.fraction[0]);
  const { revision } = await page.read();
  assert.equal((await page.rpc({ expect: "stale", clear: true })).applied, false);
  assert.notEqual((await page.read()).scene, null);
  page.canApply(false);
  assert.equal((await page.rpc({ expect: revision, clear: true })).applied, false, "the student is speaking");
  page.canApply(true);
  const cleared = await page.rpc({ expect: revision, clear: true });
  assert.equal(cleared.applied, true);
  assert.equal(cleared.view?.scene, null);
  assert.notEqual(cleared.view?.revision, revision);
});
