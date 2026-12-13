// The number line's answers on the page (widgets/number-line-point.ts): where
// the point stops when the student cuts the line into other parts, what the
// readout writes, and the widget itself, mounted on a drawing in happy-dom and
// driven by its keys and buttons. Real browsers drive it by pointer as well in
// test/browser/number-line-answer.spec.ts. Every drawing here is invented.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Visual } from "../web/src/board-types.ts";
import type { AnswerState } from "../web/src/board-answer.ts";
import { testWindow } from "./support/dom.ts";

import { wordsIn } from "../web/src/i18n.ts";
import { renderVisual } from "../web/src/visuals.ts";
import {
  cut, mountNumberLinePoint, readout, resnap, REVERSED, snapPlaces, START_REL, startParts, TOGGLED,
} from "../web/src/widgets/number-line-point.ts";
import { random } from "./support/board-cases.ts";

test("cut into other parts, the point keeps to the nearest place, a half rounded up, as Perseus moves it", () => {
  for (let parts = 1; parts <= 12; parts++) {
    for (let snap = 1; snap <= 4; snap++) {
      const line = cut({ kind: "number_line", from: -1, to: 2, step: 1, respond: { mode: "point", snapDivisions: snap, divisionRange: [1, 12] } }, parts);
      const { places } = snapPlaces(line);
      assert.equal(places.length, parts * snap + 1);
      places.forEach((value, k) => assert.equal(resnap(places, value), k));
      const unit = 3 / (parts * snap);
      for (let k = 0; k < places.length - 1; k++) {
        // A half is exact in binary only when the units are: there it goes up.
        const binary = Number.isInteger(Math.log2(parts * snap));
        if (binary) assert.equal(resnap(places, -1 + (k + 0.5) * unit), k + 1, "a half goes up");
        assert.equal(resnap(places, -1 + (k + 0.25) * unit), k);
        assert.equal(resnap(places, -1 + (k + 0.75) * unit), k + 1);
      }
      assert.equal(resnap(places, -7), 0, "kept on the line");
      assert.equal(resnap(places, 9), places.length - 1);
    }
  }
});

test("every place of a line cut into parts is a whole number of its units, within the tutor's tolerance", () => {
  const r = random(1201);
  for (let i = 0; i < 3000; i++) {
    const from = r.int(-20, 20) / r.pick([1, 2, 4, 10]);
    const span = r.int(1, 40) / r.pick([1, 2, 3, 10]);
    const parts = r.int(1, 20);
    const snap = r.int(1, 12);
    const { places } = snapPlaces(cut({ kind: "number_line", from, to: from + span, step: span, respond: { mode: "point", snapDivisions: snap } }, parts));
    if (places.length !== parts * snap + 1) assert.fail(`${places.length} places, not ${parts * snap + 1}: ${JSON.stringify({ from, span, parts, snap })}`);
    places.forEach((value, k) => {
      const exact = from + (k * span) / (parts * snap);
      if (Math.abs(value - exact) >= 1e-9) assert.fail(`place ${k} is ${value}, not ${exact}`);
    });
  }
});

test("the readout writes a short decimal in the session's language, else a fraction", () => {
  assert.equal(readout(0.75, "es"), "0,75");
  assert.equal(readout(0.125, "en"), "0.125");
  assert.equal(readout(3, "es"), "3");
  assert.equal(readout(2 / 3, "es"), "2/3");
  assert.equal(readout(Number((-1 / 3).toFixed(10)), "en"), "-1/3");
  assert.equal(readout(0.6666666667, "es"), "2/3", "a place sent with ten decimals");
});

test("the two buttons of an inequality reach every relation and undo themselves", () => {
  const reached = new Set([START_REL, REVERSED[START_REL], TOGGLED[START_REL], REVERSED[TOGGLED[START_REL]]]);
  assert.deepEqual([...reached].sort(), ["ge", "gt", "le", "lt"]);
  for (const rel of reached) assert.equal(REVERSED[REVERSED[rel]], rel), assert.equal(TOGGLED[TOGGLED[rel]], rel);
});

/** The widget on a drawing, with a host that keeps what it is told. */
function mounted(visual: Visual<"number_line">, { language = "es", state = null }: { language?: string; state?: AnswerState | null } = {}) {
  const window = testWindow();
  const { document } = window;
  const stage = document.createElement("div");
  stage.innerHTML = renderVisual(visual, undefined, language);
  const panel = document.createElement("div");
  document.body.append(stage, panel);
  const told = { changed: 0, submitted: 0 };
  const widget = mountNumberLinePoint({
    visual, svg: stage.querySelector("svg"), panel, state, language,
    say: (key, values) => wordsIn(language, key, values),
    changed: () => told.changed++,
    submit: () => told.submitted++,
  });
  const layer = stage.querySelector(".board-answer-line");
  assert.ok(layer);
  const press = (key: string) => layer.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const buttons = () => [...panel.querySelectorAll("button")];
  const tap = (label: string) => buttons().find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!.click();
  const ticks = () => stage.querySelectorAll("[data-ticks] line").length;
  return { widget, told, layer, press, tap, buttons, ticks, panel, stage, window };
}

test("an inequality is put down filled with its ray to the right, then turned and opened by its buttons", () => {
  const visual: Visual<"number_line"> = { kind: "number_line", from: 0, to: 4, step: 1, respond: { mode: "inequality" } };
  const { widget, told, layer, press, tap, buttons } = mounted(visual);
  assert.equal(widget.state(), null, "nothing until the student puts it down");
  assert.deepEqual(buttons().map((b) => b.textContent), ["Cambiar de lado", "Punto vacío"]);
  press("ArrowRight");
  press("PageUp");
  assert.deepEqual(widget.state(), { value: 1, rel: "ge" });
  assert.match(layer.getAttribute("aria-valuetext")!, /^Punto relleno en la marca 2 desde la izquierda, con una flecha gruesa hacia la derecha$/);
  tap("Cambiar de lado");
  assert.deepEqual(widget.state(), { value: 1, rel: "le" });
  tap("Punto vacío");
  assert.deepEqual(widget.state(), { value: 1, rel: "lt" });
  assert.equal(buttons()[1].getAttribute("aria-pressed"), "true");
  assert.match(layer.getAttribute("aria-valuetext")!, /^Punto vacío .* hacia la izquierda$/);
  assert.ok(told.changed >= 4);
  press("Enter");
  assert.equal(told.submitted, 1);
  widget.lock(true);
  assert.ok(buttons().every((b) => b.disabled));
  tap("Cambiar de lado");
  assert.deepEqual(widget.state(), { value: 1, rel: "lt" }, "locked, nothing changes");
  widget.destroy();
  assert.equal(buttons().length, 0);
});

test("the tick controller cuts the line into the parts chosen, within its range, and draws them", () => {
  const visual: Visual<"number_line"> = { kind: "number_line", from: 0, to: 1, step: 0.5, respond: { mode: "point", divisionRange: [1, 4], snapDivisions: 1, initialX: 0.5 } };
  assert.equal(startParts(visual), 2);
  const { widget, tap, buttons, ticks, panel } = mounted(visual, { language: "en" });
  // Perseus starts the point at initialX, and the line in the parts of its step.
  assert.deepEqual(widget.state(), { value: 0.5, divisions: 2 });
  assert.equal(ticks(), 3);
  assert.match(panel.textContent, /Parts: 2/);
  tap("More parts");
  assert.deepEqual(widget.state(), { value: Number((2 / 3).toFixed(10)), divisions: 3 }, "a half goes to the nearest third");
  assert.equal(ticks(), 4);
  tap("More parts");
  assert.deepEqual(widget.state(), { value: 0.75, divisions: 4 });
  assert.ok(buttons().find((b) => b.getAttribute("aria-label") === "More parts")!.disabled, "four is the most");
  for (let i = 0; i < 5; i++) tap("Fewer parts");
  // 3/4, then 2/3, then 1/2, which is half of one part and goes up to its end.
  assert.deepEqual(widget.state(), { value: 1, divisions: 1 }, "one part stops at its ends only");
  widget.destroy();
  assert.equal(ticks(), 3, "the line is drawn as the tutor sent it again");
});

test("drawn again, the widget takes back the student's own state", () => {
  const visual: Visual<"number_line"> = { kind: "number_line", from: 0, to: 2, step: 1, respond: { mode: "inequality", divisionRange: [1, 8], showTooltips: true } };
  const { widget, ticks, stage, layer } = mounted(visual, { state: { value: 0.75, rel: "gt", divisions: 4 } });
  assert.deepEqual(widget.state(), { value: 0.75, rel: "gt", divisions: 4 });
  assert.equal(ticks(), 5);
  // showTooltips writes the number beside the point, and says it.
  assert.ok([...stage.querySelectorAll(".board-answer-line text")].some((t) => t.textContent === "0,75"));
  assert.match(layer.getAttribute("aria-valuetext")!, /^Punto vacío 0,75, /);
});

test("cut into any parts in any label style, the redrawn ticks and the point stay on the line the board drew", () => {
  const r = random(1213);
  for (let n = 0; n < 60; n++) {
    const denominator = r.pick([1, 2, 3, 4, 5, 10]);
    const from = r.int(-4, 4) / denominator, length = r.int(1, 6);
    const low = r.int(1, 4), high = r.int(low + 1, 12);
    const first = r.int(low, high);
    const visual: Visual<"number_line"> = {
      kind: "number_line", from, to: from + length, step: length / first,
      ...(r.chance(0.5) ? { title: "Coloca el punto donde va" } : {}),
      ...(r.chance(0.7) ? { labelStyle: r.pick(["decimal", "improper", "mixed", "non-reduced"] as const) } : {}),
      respond: { mode: "point", divisionRange: [low, high], snapDivisions: 1, initialX: from },
    };
    const { stage, tap, press } = mounted(visual);
    for (let k = r.int(0, first); k > 0; k--) press("ArrowRight");
    const axis = stage.querySelector('line[stroke-width="3"]');
    assert.ok(axis);
    const [left, right, y] = ["x1", "x2", "y1"].map((name) => Number(axis.getAttribute(name)));
    for (let parts = first; parts > low; parts--) tap("Menos partes");
    for (let parts = low; parts <= high; parts++) {
      // The ticks stand up; a stacked fraction's bar under them lies down.
      const xs = [...stage.querySelectorAll("[data-ticks] line")].filter((t) => t.getAttribute("x1") === t.getAttribute("x2"))
        .map((t) => Number(t.getAttribute("x1")));
      const where = JSON.stringify([visual, parts]);
      assert.equal(xs.length, parts + 1, where);
      xs.forEach((at, k) => assert.ok(Math.abs(at - (left + ((right - left) * k) / parts)) < 1e-6, where));
      const point = stage.querySelector(".board-answer-line g[transform]")!.getAttribute("transform")!;
      const [px, py] = point.match(/translate\(([^ ]+) ([^)]+)\)/)!.slice(1).map(Number);
      assert.ok(xs.some((at) => Math.abs(at - px) < 1e-6) && Math.abs(py - y) < 1e-9, `${where}: the point at ${px}`);
      if (parts < high) tap("Más partes");
    }
  }
});
