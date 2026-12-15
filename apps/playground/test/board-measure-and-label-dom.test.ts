// What the measure-and-label drawings do on the live board, in a page made by
// happy-dom: what a tap opens, the ruler and the protractor moved and turned
// by keyboard (a real browser drags them: test/browser/board-measure.spec.ts),
// and the answers on a picture to label and on a graded group. The texts are
// invented.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Visual } from "../web/src/board-types.ts";
import type { AnswerHost } from "../web/src/board-answer.ts";
import { testWindow } from "./support/dom.ts";

import { wordsIn } from "../web/src/i18n.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { mountControls } from "../web/src/visuals/tools.ts";
import { mountGradedGroup } from "../web/src/widgets/graded-group-choice.ts";
import { mountLabelImage, nextMarker, REACH } from "../web/src/widgets/label-image-label.ts";

const window = testWindow();
const { document } = window;
const say: AnswerHost["say"] = (key, values) => wordsIn("es", key, values);

function drawn(visual: Visual, language = "es") {
  const holder = document.createElement("div");
  holder.innerHTML = renderVisual(visual, undefined, language);
  document.body.append(holder);
  const svg = holder.querySelector("svg");
  assert.ok(svg);
  return svg;
}

function press(target: Element, key: string, extra: KeyboardEventInit = {}) {
  const event = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  let stopped = false;
  const stop = event.stopPropagation.bind(event);
  event.stopPropagation = () => { stopped = true; stop(); };
  target.dispatchEvent(event);
  return { prevented: event.defaultPrevented, stopped };
}

const click = (target: Element) => target.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));

test("a definition's meaning is closed on the live board, opens with a tap, Enter or Space, and asks Aule once", () => {
  const visual: Visual = { kind: "definition", title: "Una palabra", prompt: "vértice", lines: ["Donde se juntan dos lados."] };
  const svg = drawn(visual);
  const asked: string[] = [];
  const undo = mountControls(svg, visual, { language: "es", ask: (question) => asked.push(question) });
  const toggle = svg.querySelector("[data-reveal-toggle]");
  const content = svg.querySelector("[data-reveal]");
  assert.ok(toggle && content);
  assert.equal(svg.getAttribute("role"), "group");
  assert.equal(svg.getAttribute("aria-label"), "Una palabra");
  assert.equal(toggle.getAttribute("role"), "button");
  assert.equal(toggle.getAttribute("aria-controls"), content.id);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(content.getAttribute("data-collapsed"), "true");
  click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(content.getAttribute("data-collapsed"), "false");
  assert.deepEqual(asked, ["¿Qué significa «vértice»?"]);
  click(toggle);
  assert.equal(content.getAttribute("data-collapsed"), "true");
  // Space opens it without starting push-to-talk, and the question is asked only once.
  assert.deepEqual(press(toggle, " "), { prevented: true, stopped: true });
  assert.equal(content.getAttribute("data-collapsed"), "false");
  press(toggle, "Enter");
  assert.equal(content.getAttribute("data-collapsed"), "true");
  assert.deepEqual(press(toggle, "a"), { prevented: false, stopped: false });
  assert.deepEqual(asked, ["¿Qué significa «vértice»?"]);
  undo();
  assert.equal(toggle.getAttribute("role"), null);
  assert.equal(content.getAttribute("data-collapsed"), null);
});

test("an explanation and a group's hint open the same way, in English too", () => {
  for (const [visual, question] of [
    [{ kind: "explanation", lines: ["Because 9/12 is more than 8/12."] }, "Why?"],
    [{ kind: "graded_group", questions: [{ text: "2 + 2?", options: ["3", "4"] }], hint: "Count on your fingers." }, "Can I have a hint?"],
  ] satisfies [Visual, string][]) {
    const svg = drawn(visual, "en");
    const asked: string[] = [];
    mountControls(svg, visual, { language: "en", ask: (q) => asked.push(q) });
    click(svg.querySelector("[data-reveal-toggle]")!);
    assert.deepEqual(asked, [question]);
  }
});

const markAt = (svg: SVGSVGElement, index: number) => {
  const line = svg.querySelector(`[data-tool="ruler"] line[data-mark="${index}"]`);
  assert.ok(line);
  return { x: Number(line.getAttribute("x1")), y: Number(line.getAttribute("y1")) };
};
const firstMark = (svg: SVGSVGElement) => markAt(svg, 0);
const markAngle = (svg: SVGSVGElement) => {
  const a = firstMark(svg), b = markAt(svg, 10);
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
};

test("the ruler moves with the arrow keys, further with Shift, and turns a degree with R, saying where it is", () => {
  const visual: Visual = { kind: "polygon", points: [[0, 0], [6, 0], [2, 4]], unit: "cm", ruler: { length: 8, unit: "cm" } };
  const svg = drawn(visual);
  const undo = mountControls(svg, visual, { language: "es", ask: () => {} });
  const ruler = svg.querySelector('[data-tool="ruler"]');
  assert.ok(ruler);
  assert.equal(ruler.getAttribute("tabindex"), "0");
  assert.match(ruler.getAttribute("aria-label")!, /^Regla: .*girada 0°$/);
  const start = firstMark(svg);
  assert.deepEqual(press(ruler, "ArrowRight"), { prevented: true, stopped: true });
  assert.ok(Math.abs(firstMark(svg).x - start.x - 4) < 0.02);
  press(ruler, "ArrowDown", { shiftKey: true });
  assert.ok(Math.abs(firstMark(svg).y - start.y - 20) < 0.02);
  const before = markAngle(svg);
  press(ruler, "r");
  assert.ok(Math.abs(markAngle(svg) - (before - 1)) < 0.05, `${markAngle(svg)} after ${before}`);
  assert.match(ruler.getAttribute("aria-label")!, /girada 1°$/);
  press(ruler, "R", { shiftKey: true });
  press(ruler, "PageDown");
  assert.match(ruler.getAttribute("aria-label")!, /girada 345°$/);
  // Grips take a finger's band and show a ring where they turn it.
  assert.equal(ruler.querySelectorAll("[data-grip]").length, 3);
  assert.equal(ruler.querySelectorAll(".board-grip").length, 2);
  undo();
  assert.deepEqual(press(ruler, "ArrowRight"), { prevented: false, stopped: false });
});

test("the protractor's arm is a slider: arrows a degree, Page keys ten, Home and End its ends, its angle written by the centre", () => {
  const visual: Visual = { kind: "clock", hour: 2, protractor: { angle: 30 } };
  const svg = drawn(visual);
  mountControls(svg, visual, { language: "es", ask: () => {} });
  const arm = svg.querySelector('.board-arm[role="slider"]');
  assert.ok(arm);
  const readout = () => svg.querySelector(".board-arm [data-readout]")!.textContent;
  assert.equal(arm.getAttribute("aria-valuenow"), "0");
  assert.equal(readout(), "0°");
  press(arm, "ArrowUp");
  press(arm, "PageUp");
  assert.equal(arm.getAttribute("aria-valuenow"), "11");
  assert.equal(arm.getAttribute("aria-valuetext"), "11°");
  assert.equal(readout(), "11°");
  press(arm, "End");
  assert.equal(readout(), "180°");
  press(arm, "ArrowUp");
  assert.equal(readout(), "180°");
  press(arm, "Home");
  press(arm, "ArrowDown");
  assert.equal(readout(), "0°");
  // Turning the protractor carries its arm round with it.
  const protractor = svg.querySelector('[data-tool="protractor"]');
  assert.ok(protractor);
  const tip = () => svg.querySelector(".board-arm line")!.getAttribute("x2");
  const was = tip();
  press(protractor, "PageUp");
  assert.notEqual(tip(), was);
});

// --- Answers -------------------------------------------------------------------

function host(visual: Visual, overrides: Partial<Pick<AnswerHost, "state">> = {}) {
  const svg = drawn(visual);
  const panel = document.createElement("section");
  document.body.append(panel);
  const calls = { changed: 0, submit: 0 };
  return {
    calls,
    host: {
      visual, svg, panel, state: null, language: "es", say,
      changed: () => calls.changed++, submit: () => calls.submit++, ...overrides,
    },
  };
}

const PICTURE: Visual<"label_image"> = {
  kind: "label_image",
  shapes: [{ shape: "ellipse", points: [[10, 10], [90, 90]] }],
  markers: [{ x: 50, y: 50, label: "el centro" }, { x: 80, y: 50, label: "el borde" }, { x: 50, y: 20, label: "arriba" }],
  choices: ["centro", "radio", "borde"],
  respond: { mode: "label" },
};

test("a picture's marker is chosen on it or by number, and named from the choices: one name each, or several", () => {
  const { host: made, calls } = host(PICTURE);
  const widget = mountLabelImage(made);
  const targets = [...made.svg.querySelectorAll("[data-marker-target]")];
  const [note, markers, choices] = made.panel.querySelectorAll<HTMLElement>(":scope > *");
  assert.equal(note.textContent, say("session.answer_label"));
  assert.equal(targets.length, 3);
  assert.equal(choices.hidden, true);
  assert.equal(widget.state(), null);
  click(targets[1]);
  assert.equal(choices.hidden, false);
  assert.equal(targets[1].getAttribute("aria-pressed"), "true");
  const buttons = [...choices.querySelectorAll("button")];
  click(buttons[2]);
  click(buttons[1]);
  assert.deepEqual(widget.state(), { labels: [[], [1], []] });
  assert.equal(calls.changed, 2);
  // Its name is written beside it, and said.
  assert.match(made.svg.querySelector(".board-answer-labels")!.innerHTML, />radio</);
  assert.equal(markers.children[1].getAttribute("aria-label"), "Marcador 2: radio");
  // Enter on a marker goes to its choices; Enter on a choice sends.
  press(targets[0], "Enter");
  assert.equal(document.activeElement, buttons[0]);
  press(buttons[0], "Enter");
  assert.equal(calls.submit, 1);
  widget.lock(true);
  click(buttons[2]);
  assert.deepEqual(widget.state(), { labels: [[], [1], []] });
  assert.ok(buttons.every((button) => button.disabled));
  widget.destroy();
  assert.equal(made.svg.querySelector(".board-answer-labels"), null);
  assert.equal(made.panel.children.length, 0);

  const several = mountLabelImage(host({ ...PICTURE, respond: { mode: "labels" } }, { state: { labels: [[2], [], [9]] } }).host);
  assert.deepEqual(several.state(), { labels: [[2], [], []] });
});

// Regression: #603, markers near each other each took only half the gap between them, under a finger's
// 44 px; and the names drawn beside the picture looked like buttons a tap did nothing on.
test("a press goes to the nearest marker within a finger's reach, and the names beside the picture take a tap", () => {
  const near: Visual<"label_image"> = { ...PICTURE, markers: [{ x: 40, y: 50, label: "uno" }, { x: 55, y: 50, label: "dos" }] };
  const { host: made, calls } = host(near);
  // The page's pixels are the drawing's units here.
  made.svg.getScreenCTM = () => new window.DOMMatrix();
  const widget = mountLabelImage(made);
  const targets = [...made.svg.querySelectorAll("[data-marker-target]")];
  for (const target of targets) assert.ok(Number(target.querySelector(".board-hit")!.getAttribute("r")) >= REACH);
  // Both circles take a press between the two markers: it goes to the nearer one, whichever is on top.
  const [a, b] = targets.map((target) => Number(target.querySelector(".board-hit")!.getAttribute("cx")));
  const y = Number(targets[0].querySelector(".board-hit")!.getAttribute("cy"));
  targets[1].dispatchEvent(new window.MouseEvent("click", { bubbles: true, clientX: a + (b - a) * 0.4, clientY: y, detail: 1 }));
  assert.equal(targets[0].getAttribute("aria-pressed"), "true");
  targets[0].dispatchEvent(new window.MouseEvent("click", { bubbles: true, clientX: a + (b - a) * 0.6, clientY: y, detail: 1 }));
  assert.equal(targets[1].getAttribute("aria-pressed"), "true");
  // A name beside the picture names the marker in hand, as its button under the picture does, outlined.
  const name = (c: number) => made.svg.querySelector(`.board-answer-names [data-name="${c}"]`)!;
  assert.equal(made.svg.querySelector(".board-answer-names")!.getAttribute("aria-hidden"), "true");
  click(name(1));
  assert.deepEqual(widget.state(), { labels: [[], [1]] });
  assert.equal(calls.changed, 1);
  const outlined = () => [...made.svg.querySelectorAll('.board-answer-labels rect[stroke-width="6"]')];
  // The pair is made and the marker is put down: taken again, its name is outlined beside the picture.
  assert.equal(outlined().length, 0);
  assert.equal(targets[1].getAttribute("aria-pressed"), "false");
  click(targets[1]);
  assert.equal(outlined().length, 1);
  // Regression: #603, a marker stayed in hand once it had its name, so the next name tapped, meant
  // for the next marker, renamed the one already done: «name, then marker» worked once only.
  click(name(0));
  assert.deepEqual(widget.state(), { labels: [[], [0]] }, "the marker in hand takes another name in the first's place");
  click(name(2));
  assert.deepEqual(widget.state(), { labels: [[], [0]] }, "put down, it keeps its name: the next one waits");
  click(targets[0]);
  assert.deepEqual(widget.state(), { labels: [[2], [0]] });
  click(name(1));
  click(targets[1]);
  assert.deepEqual(widget.state(), { labels: [[2], [1]] }, "name, then marker, a second time");
  click(targets[0]);
  click(name(0));
  assert.deepEqual(widget.state(), { labels: [[0], [1]] }, "marker, then name");
  // A marker that takes several names keeps the hand while they are given, and a name that came first puts it down.
  const many = host({ ...near, respond: { mode: "labels" } });
  const group = mountLabelImage(many.host);
  const pill = (c: number) => many.host.svg.querySelector(`.board-answer-names [data-name="${c}"]`)!;
  const marks = [...many.host.svg.querySelectorAll("[data-marker-target]")];
  click(marks[0]);
  click(pill(0));
  click(pill(1));
  assert.deepEqual(group.state(), { labels: [[0, 1], []] });
  click(marks[1]);
  click(pill(2));
  assert.deepEqual(group.state(), { labels: [[0, 1], [2]] });
  // A name that came first puts that marker down too: the next name waits for its own.
  const later = host({ ...near, respond: { mode: "labels" } });
  const first = mountLabelImage(later.host);
  const tap = (selector: string, i: number) => click(later.host.svg.querySelectorAll(selector)[i]);
  tap(".board-answer-names [data-name]", 0);
  tap("[data-marker-target]", 0);
  tap(".board-answer-names [data-name]", 1);
  tap("[data-marker-target]", 1);
  assert.deepEqual(first.state(), { labels: [[0], [1]] });
  // Tapped before any marker, it waits, dashed, for the next marker chosen.
  const fresh = host(near);
  const other = mountLabelImage(fresh.host);
  click(fresh.host.svg.querySelector('.board-answer-names [data-name="2"]')!);
  assert.equal(other.state(), null);
  assert.equal(fresh.host.svg.querySelector('.board-answer-labels rect[stroke-dasharray]') !== null, true);
  click(fresh.host.svg.querySelectorAll("[data-marker-target]")[0]);
  assert.deepEqual(other.state(), { labels: [[2], []] });
  // Locked, a tap names nothing.
  widget.lock(true);
  click(name(2));
  assert.deepEqual(widget.state(), { labels: [[0], [1]] });
  assert.equal(outlined().length, 0);
});

test("the arrow keys go from a marker to the nearest one that way, and round, as Perseus's label-image does", () => {
  const row = [{ x: 10, y: 50 }, { x: 40, y: 50 }, { x: 70, y: 52 }, { x: 40, y: 10 }];
  const right = { x: 1, y: 0 }, left = { x: -1, y: 0 }, up = { x: 0, y: -1 }, down = { x: 0, y: 1 };
  assert.equal(nextMarker(right, row, 0), 1);
  assert.equal(nextMarker(right, row, 1), 2);
  // Nothing further right: round to the farthest behind.
  assert.equal(nextMarker(right, row, 2), 0);
  assert.equal(nextMarker(left, row, 0), 2);
  assert.equal(nextMarker(up, row, 1), 3);
  // Two as near that way: the one listed first, as Perseus's stable sort leaves them.
  assert.equal(nextMarker(down, row, 3), 0);
  assert.equal(nextMarker(right, [{ x: 0, y: 0 }], 0), 0);
  // Every marker reachable from every other by going round in one direction.
  const r = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const next = r(7);
  for (let n = 0; n < 200; n++) {
    const markers = Array.from({ length: 2 + Math.floor(next() * 7) }, () => ({ x: Math.round(next() * 100), y: Math.round(next() * 100) }));
    for (const direction of [right, left, up, down]) {
      for (let i = 0; i < markers.length; i++) {
        const j = nextMarker(direction, markers, i);
        assert.ok(j >= 0 && j < markers.length && j !== i);
      }
    }
  }
});

const GROUP: Visual<"graded_group"> = {
  kind: "graded_group",
  questions: [{ text: "¿2 + 2?", options: ["3", "4", "5"] }, { text: "¿3 × 3?", options: ["6", "9"] }],
  respond: { mode: "choice" },
};

test("a group's questions are answered one option each, outlined on the picture, null where not yet", () => {
  const { host: made, calls } = host(GROUP);
  const widget = mountGradedGroup(made);
  const groups = [...made.panel.querySelectorAll('[role="radiogroup"]')];
  assert.equal(groups.length, 2);
  const options = groups.map((group) => [...group.querySelectorAll("button")]);
  assert.equal(options[0][1].textContent, "B. 4");
  assert.equal(widget.state(), null);
  click(options[1][1]);
  assert.deepEqual(widget.state(), { picks: [null, 1] });
  assert.equal(made.svg.querySelectorAll("g > rect[stroke-width=\"6\"]").length, 1);
  // The arrows move within a question and mark as they go; Enter sends.
  press(options[0][0], "ArrowRight");
  assert.deepEqual(widget.state(), { picks: [1, 1] });
  press(options[0][1], "ArrowLeft");
  press(options[0][0], "ArrowLeft");
  assert.deepEqual(widget.state(), { picks: [2, 1] });
  assert.equal(options[0][2].tabIndex, 0);
  assert.equal(options[0][0].tabIndex, -1);
  press(options[0][2], "Enter");
  assert.equal(calls.submit, 1);
  assert.equal(calls.changed, 4);
  widget.lock(true);
  click(options[1][0]);
  assert.deepEqual(widget.state(), { picks: [2, 1] });
  widget.destroy();
  assert.equal(made.panel.children.length, 0);
  assert.equal(made.svg.querySelector(".board-answer-picks"), null);
  // Regression: #603, the options drawn on the picture looked like buttons a tap did nothing on. A tap on
  // one chooses it, as its button does, and outlines it; the buttons stay what a keyboard reaches.
  const drawnOn = host(GROUP);
  const picked = mountGradedGroup(drawnOn.host);
  const picks = drawnOn.host.svg.querySelector(".board-answer-picks")!;
  assert.equal(picks.getAttribute("aria-hidden"), "true");
  assert.equal(picks.querySelectorAll("[data-pick]").length, 5);
  click(picks.querySelector('[data-pick="1 1"]')!);
  assert.deepEqual(picked.state(), { picks: [null, 1] });
  assert.equal(drawnOn.calls.changed, 1);
  assert.equal(drawnOn.host.svg.querySelectorAll("g > rect[stroke-width=\"6\"]").length, 1);
  // Over its own box and half the gap round it, so that two options' targets never overlap.
  const [first, second] = [...picks.querySelectorAll('[data-pick^="0 "]')].map((hit) => ["x", "width"].map((name) => Number(hit.getAttribute(name))));
  assert.ok(first[0] + first[1] <= second[0] + 1e-9);
  // A state it is drawn again with is kept, and one it cannot hold is dropped.
  assert.deepEqual(mountGradedGroup(host(GROUP, { state: { picks: [0, 7] } }).host).state(), { picks: [0, null] });
});
