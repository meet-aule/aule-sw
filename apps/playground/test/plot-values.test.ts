// Values set on a plot (web/src/widgets/plot-values.ts) in a stand-in page:
// by the keyboard, by the buttons under the board and by touch, a place at a
// time, redrawn on the drawing's own scale, and never anything before the
// student does something. Every plot here is invented.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { Visual } from "../web/src/board-types.ts";
import type { AnswerState } from "../web/src/board-answer.ts";
import { testWindow } from "./support/dom.ts";

import { wordsIn } from "../web/src/i18n.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { plotLayout, scaleOf, TILED } from "../web/src/visuals/plot.ts";
import { WIDGETS } from "../web/src/widgets/index.ts";
import { mountPlotValues, plotPlaces } from "../web/src/widgets/plot-values.ts";
import { random } from "./support/board-cases.ts";
import { plotCase } from "./support/plot-cases.ts";

const example: { visual: Visual<"plot"> & { answer: { values: number[] } } } = JSON.parse(readFileSync(new URL("../../../contracts/board/answers/plot.values.json", import.meta.url), "utf8"));
// What a screen gets: never the answer.
const { answer, ...asked } = example.visual;

function mount(visual: Visual<"plot">, { state = null, language = "es" }: { state?: AnswerState | null; language?: string } = {}) {
  const window = testWindow();
  const { document } = window;
  const holder = document.createElement("div");
  holder.innerHTML = renderVisual(visual, undefined, language);
  const panel = document.createElement("div");
  document.body.append(holder, panel);
  const svg = holder.querySelector("svg");
  // The pointer's place in the drawing's units: the stand-in SVG is drawn at 800 × 480.
  assert.ok(svg);
  svg.getScreenCTM = () => new window.DOMMatrix();
  const seen = { changes: 0, submits: 0 };
  const widget = mountPlotValues({
    visual, svg, panel, state, language,
    say: (key, values) => wordsIn(language, key, values),
    changed: () => seen.changes++, submit: () => seen.submits++,
  });
  const layer = svg.querySelector(".board-answer-plot");
  assert.ok(layer);
  const key = (name: string) => {
    const event = new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    layer.dispatchEvent(event);
    return event;
  };
  const pointer = (type: string, x: number, y: number, id = 1) => {
    const Event = window.PointerEvent ?? window.MouseEvent;
    const event = new Event(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: "touch" } });
    layer.dispatchEvent(event);
  };
  const buttons = [...panel.querySelectorAll("button")];
  const bars = () => [...svg.querySelectorAll("g.plot rect")].map((rect) => Number(rect.getAttribute("height")));
  return { window, svg, panel, widget, layer, key, pointer, buttons, bars, seen };
}

test("the page takes a plot's values on the board", () => {
  assert.equal(WIDGETS["plot.values"], mountPlotValues);
  assert.deepEqual(answer, { values: [3, 6, 2] });
});

test("the keyboard sets each bar a place at a time, and nothing is an answer before a change", () => {
  const { widget, key, seen, svg, bars } = mount(asked);
  assert.equal(widget.state(), null);
  for (let i = 0; i < 3; i++) key("ArrowUp");
  assert.deepEqual(widget.state(), { values: [3, 0, 0] });
  key("ArrowRight");
  key("End");
  key("PageDown");
  assert.deepEqual(widget.state(), { values: [3, 6, 0] });
  key("ArrowRight");
  key("ArrowUp");
  key("ArrowUp");
  assert.deepEqual(widget.state(), { values: [3, 6, 2] });
  const changes = seen.changes;
  key("ArrowRight"); // From the last category round to the first.
  key("Home");
  key("Home");
  key("ArrowDown");
  assert.deepEqual(widget.state(), { values: [0, 6, 2] });
  assert.equal(seen.changes, changes + 1, "a key that changes nothing is no change");
  assert.equal(key("Enter").defaultPrevented, true);
  assert.equal(seen.submits, 1);
  assert.equal(key(" ").defaultPrevented, true, "Space does not start push-to-talk");
  // The drawing is redrawn on the drawing's own scale: the second bar is three times the third.
  const [first, second, third] = bars();
  assert.equal(first, 0);
  assert.ok(Math.abs(second / third - 3) < 1e-9, `${second} ${third}`);
  const sliders = [...svg.querySelectorAll('[role="slider"]')];
  assert.deepEqual(sliders.map((s) => s.getAttribute("aria-valuetext")), ["Mon: 0", "Tue: 6", "Wed: 2"]);
  assert.deepEqual(sliders.map((s) => s.getAttribute("tabindex")), ["0", "-1", "-1"], "one category at a time in the tab order");
});

test("the buttons under the board do the same, and nothing moves while locked", () => {
  const { widget, buttons, panel, key } = mount(asked, { language: "en" });
  const [previous, less, more, next] = buttons;
  assert.deepEqual(buttons.map((b) => b.getAttribute("aria-label")), ["Previous", "Lower", "Raise", "Next"]);
  more.click();
  more.click();
  next.click();
  more.click();
  previous.click();
  previous.click();
  more.click();
  less.click();
  assert.deepEqual(widget.state(), { values: [2, 1, 0] });
  assert.equal(panel.querySelector("output")?.textContent, "Wed: 0");
  widget.lock(true);
  more.click();
  key("ArrowUp");
  assert.deepEqual(widget.state(), { values: [2, 1, 0] });
  assert.ok(buttons.every((b) => b.disabled));
  widget.lock(false);
  key("ArrowUp");
  assert.deepEqual(widget.state(), { values: [2, 1, 1] });
  widget.destroy();
  assert.equal(panel.children.length, 0);
});

test("a touch sets the bar under it, and a drag keeps to that bar", () => {
  const { widget, pointer } = mount(asked);
  const layout = plotLayout(asked, { top: 58 });
  const height = (value: number) => layout.y(value);
  pointer("pointerdown", layout.at(1), height(4));
  assert.deepEqual(widget.state(), { values: [0, 4, 0] });
  // Drawn over the next bar and above the top: still the same bar, at the top.
  pointer("pointermove", layout.at(2), height(7.2));
  pointer("pointermove", layout.at(2), 0);
  assert.deepEqual(widget.state(), { values: [0, 8, 0] });
  pointer("pointerup", layout.at(2), 0);
  pointer("pointermove", layout.at(0), height(1));
  assert.deepEqual(widget.state(), { values: [0, 8, 0] }, "no drag after the finger is lifted");
  pointer("pointerdown", layout.at(0) - layout.slot / 2 + 1, height(2.4));
  assert.deepEqual(widget.state(), { values: [2, 8, 0] }, "the nearest place, 2 of 0, 1, 2, 3");
});

test("a pictograph grows a picture at a time where it is tapped, and empties under its axis", () => {
  const visual: Visual<"plot"> = { ...asked, chart: "pic", picture: "🍎" };
  const { widget, pointer, svg } = mount(visual);
  const layout = plotLayout(visual, { top: 58 });
  // The third tile from the axis: three pictures of 2 each.
  pointer("pointerdown", layout.at(0), layout.base - 2.5 * layout.tile);
  pointer("pointerup", 0, 0);
  assert.deepEqual(widget.state(), { values: [6, 0, 0] });
  const pictures = () => [...svg.querySelectorAll("g.plot g[transform]")].length - 1;
  assert.equal(pictures(), 3);
  pointer("pointerdown", layout.at(0), layout.base + 10);
  pointer("pointerup", 0, 0);
  assert.deepEqual(widget.state(), { values: [0, 0, 0] });
  assert.equal(pictures(), 0);
  // Where a picture can go, a grey dot, as Perseus's tiles on a phone.
  assert.equal(svg.querySelectorAll('.board-answer-plot circle[fill="#8a8a8a"]').length, 3 * 4);
});

test("a histogram's bar is the one between the edges touched", () => {
  const visual: Visual<"plot"> = { ...asked, chart: "histogram", categories: ["0", "10", "20", "30"] };
  const { widget, pointer } = mount(visual);
  const layout = plotLayout(visual, { top: 58 });
  pointer("pointerdown", (layout.at(1) + layout.at(2)) / 2, layout.y(5));
  assert.deepEqual(widget.state(), { values: [0, 5, 0] });
});

test("a board drawn again starts from the student's own values", () => {
  const { widget, bars } = mount(asked, { state: { values: [1, 2, 3] } });
  assert.deepEqual(widget.state(), { values: [1, 2, 3] });
  assert.deepEqual(bars().map((h) => h / bars()[0]), [1, 2, 3]);
});

test("over random plots: every value set is a place the tutor takes, and the plot is a band a finger finds", () => {
  const r = random(811);
  for (let i = 0; i < 300; i++) {
    const visual = { ...plotCase(r), respond: { mode: "values", ...(r.chance(0.5) ? { snapsPerLine: r.int(1, 10) } : {}) } };
    const tiled = TILED.includes(visual.chart);
    if (!tiled) visual.values = visual.values.map(() => 0);
    const { widget, key, layer } = mount(visual, { language: r.pick(["es", "en"]) });
    const places = plotPlaces(visual);
    const { step, top } = scaleOf(visual);
    const per = tiled ? 1 : visual.respond.snapsPerLine ?? 2;
    for (let press = r.int(1, 30); press > 0; press--) key(r.pick(["ArrowUp", "ArrowUp", "ArrowDown", "PageUp", "ArrowRight", "End"]));
    const values = widget.state()?.values ?? [];
    assert.ok(Array.isArray(values));
    for (const value of values) {
      assert.equal(typeof value, "number");
      const k = Math.round((value * per) / step);
      assert.ok(Math.abs(k * (step / per) - value) < 1e-9 && value >= 0 && value <= top + 1e-9, JSON.stringify({ visual, value }));
      assert.equal(places.value(places.nearest(value)), value);
    }
    // At 360 CSS pixels the board is 0.45 of its 800 units: 98 units are 44 pixels.
    const band = layer.querySelector(".board-hit");
    assert.ok(band);
    assert.ok(Number(band.getAttribute("height")) >= 98 && Number(band.getAttribute("width")) >= 98, JSON.stringify(visual));
  }
});
