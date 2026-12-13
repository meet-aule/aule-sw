// Cards to arrange (visuals/arrange.ts) and the widget that moves them
// (widgets/arrange.ts). The drawings are checked over seeded random cards and
// arrangements (test/support/arrange-cases.ts), every arrangement of a few
// cards, and the widths the agent refuses labels by
// (apps/agent/src/aule_agent/arrange.py, whose test has the same table).
import assert from "node:assert/strict";
import { test } from "node:test";
import { attributes, fail, unescape } from "./support/board-svg.ts";

import type { Visual } from "../web/src/board-types.ts";
import type { AnswerState } from "../web/src/board-answer.ts";
import { testWindow } from "./support/dom.ts";

import { H, numericLabel, textWidth, W } from "../web/src/board-svg.ts";
import { wordsIn } from "../web/src/i18n.ts";
import { renderVisual } from "../web/src/visuals.ts";
import {
  bankOrder, binHolds, categorizerScene, fits, HIT, matcherScene, ordererScene, ordererWidth, rowWidth, SMALLEST, sorterScene, TARGET,
  timelineWidth, type Scene,
} from "../web/src/visuals/arrange.ts";
import { PHONE_SCALE, TYPE } from "../web/src/visuals/design.ts";
import { mountArrange } from "../web/src/widgets/arrange.ts";
import { WIDGETS } from "../web/src/widgets/index.ts";
import { categorizerCase, matcherCase, ordererCase, sorterCase } from "./support/arrange-cases.ts";
import { random, type Random } from "./support/board-cases.ts";

const LANGUAGES = ["es", "en"] as const;

function texts(svg: string) {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, value]) => {
    const a = attributes(raw);
    const size = Number(a["font-size"]);
    const width = textWidth(unescape(value), size);
    const x = Number(a.x), y = Number(a.y);
    const left = a["text-anchor"] === "middle" ? x - width / 2 : a["text-anchor"] === "end" ? x - width : x;
    return { value: unescape(value), size, anchor: a["text-anchor"], left, right: left + width, top: y - size * 0.72, bottom: y + size * 0.2 };
  });
}
// A card is a white rectangle with rounded corners and a black outline.
const cards = (svg: string) => [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="12" fill="#fff"/g)]
  .map(([, x, y, w, h]) => ({ x: +x, y: +y, w: +w, h: +h }));
type Written = ReturnType<typeof texts>[number];
type Card = ReturnType<typeof cards>[number];
const inside = (t: Written, c: Card) => t.left >= c.x - 1 && t.right <= c.x + c.w + 1 && t.top >= c.y - 1 && t.bottom <= c.y + c.h + 1;
const apart = (a: Written, b: Written) => Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 1 || Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) <= 1;
const boxApart = (a: Card, b: Card) => a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01;

/** What every drawing of cards keeps to, whatever its arrangement. */
function checkScene(scene: Scene, input: unknown) {
  const { body, spots, description } = scene;
  if (/NaN|undefined|Infinity/.test(body + description)) fail("a number in the drawing is not finite", input);
  const colours = new Set(body.match(/#[0-9a-f]{3,6}\b/gi));
  for (const colour of colours) if (!["#111", "#fff", "#8a8a8a"].includes(colour)) fail(`colour ${colour} is not one of the board's inks`, input);
  const written = texts(body);
  const drawn = cards(body);
  for (const t of written) {
    if (t.left < -1 || t.right > W + 1 || t.top < -1 || t.bottom > H + 1) fail(`"${t.value}" leaves the board`, input);
    if (t.size < SMALLEST) fail(`"${t.value}" is drawn at ${t.size}, under TYPE.min`, input);
  }
  for (let i = 0; i < written.length; i++) {
    for (let j = i + 1; j < written.length; j++) {
      if (!apart(written[i], written[j])) fail(`"${written[i].value}" overlaps "${written[j].value}"`, input);
    }
  }
  for (const c of drawn) {
    if (c.w < TARGET - 0.01 || c.h < TARGET - 0.01) fail(`a card is ${c.w}×${c.h}, under ${TARGET}`, input);
    if (c.x < 0 || c.y < 0 || c.x + c.w > W || c.y + c.h > H) fail("a card leaves the board", input);
  }
  for (let i = 0; i < drawn.length; i++) {
    for (let j = i + 1; j < drawn.length; j++) if (!boxApart(drawn[i], drawn[j])) fail("two cards overlap", input);
  }
  for (const spot of spots) {
    if (spot.w < TARGET - 0.01 || spot.h < TARGET - 0.01) fail(`spot ${spot.id} is under ${TARGET}`, input);
    if (spot.x < 0 || spot.y < 0 || spot.x + spot.w > W || spot.y + spot.h > H) fail(`spot ${spot.id} leaves the board`, input);
    if (!spot.label) fail(`spot ${spot.id} has no name`, input);
  }
  return { written, drawn };
}

/** The text drawn in a card, plain runs and fractions put back together, top to bottom. */
function cardText(written: Written[], c: Card | undefined) {
  assert.ok(c);
  const mine = written.filter((t) => inside(t, c)).sort((a, b) => a.top - b.top || a.left - b.left);
  return mine.map((t) => t.value).join("|");
}

// --- The widths both sides agree on ----------------------------------------------

test("cards are as wide as the agent measures them, and a finger's target on a phone", () => {
  // The same table is in apps/agent/tests/test_arrange.py.
  assert.deepEqual([2, 3, 4, 5, 6].map((n) => Math.round(rowWidth(n) * 100) / 100), [240, 240, 180, 140.8, 114.67]);
  assert.deepEqual([2, 3, 4, 5, 6].map((n) => timelineWidth(n, {})), [240, 240, 240, 240, 208]);
  assert.deepEqual([2, 3, 4, 5, 6].map((n) => timelineWidth(n, { startLabel: "antes", endLabel: "después" })), [240, 240, 240, 178, 139]);
  assert.deepEqual([2, 3, 4, 5, 6].map((n) => timelineWidth(n, { startLabel: "a" })), [240, 240, 240, 218, 179]);
  assert.equal(Math.round(ordererWidth() * 100) / 100, 111.33);
  assert.equal(ordererWidth("vertical"), 366);
  assert.deepEqual([2, 3].map(binHolds), [6, 4]);
  for (const [label, width, fit] of [
    ["12345", rowWidth(6), true], ["123456", rowWidth(6), false], ["mmmm", rowWidth(6), false], ["ab cd", rowWidth(6), true],
    ["3/4", 112, true], ["12/25 kg", 112, true], ["pares", 112, true], ["impares", 112, false],
    ["Sumo las decenas", 480, true], ["dos líneas de texto aquí y más todavía", 240, false],
    ["🍎🍎🍎", rowWidth(6), true], ["🍎🍎🍎🍎", rowWidth(6), false],
  ] as const) assert.equal(fits(label, width), fit, label);
  assert.equal(SMALLEST, TYPE.min);
  // A card's touch area is HIT more than the card on each side: 44 CSS pixels where the board is drawn smallest.
  assert.ok((TARGET + 2 * HIT) * PHONE_SCALE >= 44);
});

// --- Drawings ----------------------------------------------------------------------

const frame = (visual: Visual, language: string) => ({ top: visual.title ? 58 : 20, language });
const shuffled = (r: Random, n: number) => {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const k = r.int(0, i);
    [order[i], order[k]] = [order[k], order[i]];
  }
  return order;
};

test("a sorter draws each card at its place, in every arrangement, on the board and apart", () => {
  const r = random(901);
  for (let i = 0; i < 600; i++) {
    const visual = sorterCase(r);
    const language = r.pick(LANGUAGES);
    const order = shuffled(r, visual.cards.length);
    const picked = r.chance(0.3) ? `p${r.int(0, order.length - 1)}` : null;
    const scene = sorterScene(visual, frame(visual, language), order, picked);
    const { written, drawn } = checkScene(scene, { visual, order });
    assert.equal(drawn.length, visual.cards.length);
    scene.spots.forEach((spot, p) => {
      const card = drawn.find((c) => Math.abs(c.x - spot.x) < 0.01 && Math.abs(c.y - spot.y) < 0.01);
      if (!card) fail(`no card at place ${p}`, { visual, order });
      const want = numericLabel(visual.cards[order[p]], language);
      // Every word of the label is in its card.
      const got = cardText(written, card).replace(/\|/g, " ");
      for (const word of want.replace(/(\d+)\/(\d+)/g, "$1 $2").split(/\s+/).filter(Boolean)) {
        if (!got.includes(word)) fail(`place ${p} does not show ${want} (shows ${got})`, { visual, order });
      }
    });
  }
});

test("every order of four cards is drawn in that order, in a row, a column and a timeline", () => {
  const permutations = (items: number[]): number[][] => (items.length <= 1 ? [items] : items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])));
  const four = ["1/4", "1/2", "3/4", "1"];
  for (const visual of [
    { kind: "sorter", cards: four, legend: { startLabel: "menor", endLabel: "mayor" } },
    { kind: "sorter", cards: four.slice(0, 3), layout: "vertical", legend: { startLabel: "menor" } },
    { kind: "sorter", cards: four, variant: "timeline", legend: { startLabel: "antes", endLabel: "después" } },
  ] satisfies Visual<"sorter">[]) {
    for (const order of permutations(visual.cards.map((_, i) => i))) {
      const scene = sorterScene(visual, frame(visual, "es"), order);
      const { written, drawn } = checkScene(scene, { visual, order });
      const read = scene.spots.map((spot) => cardText(written, drawn.find((c) => c.x === Math.round(spot.x * 100) / 100 && c.y === Math.round(spot.y * 100) / 100)));
      assert.deepEqual(read, order.map((i) => visual.cards[i].replace("/", "|")));
    }
  }
});

test("an orderer, a categorizer and a matcher keep their cards on the board and apart in any arrangement", () => {
  const r = random(902);
  for (let i = 0; i < 600; i++) {
    const language = r.pick(LANGUAGES);
    const o = ordererCase(r);
    const most = o.layout === "vertical" ? 3 : 6;
    const row = Array.from({ length: r.int(0, most) }, () => r.int(0, o.cards.length - 1));
    const built = checkScene(ordererScene(o, frame(o, language), row), { o, row });
    assert.equal(built.drawn.length, o.cards.length + row.length);

    const c = categorizerCase(r);
    const holds = binHolds(c.bins.length);
    const bin = c.cards.map(() => (r.chance(0.3) ? null : r.int(0, c.bins.length - 1)));
    // A full box takes no more: the widget refuses a card, so no arrangement overfills one.
    c.bins.forEach((_, b) => {
      let n = 0;
      bin.forEach((where, k) => { if (where === b && ++n > holds) bin[k] = null; });
    });
    const sorted = checkScene(categorizerScene(c, frame(c, language), bin), { c, bin });
    assert.equal(sorted.drawn.length, c.cards.length);

    const m = matcherCase(r);
    const matched = checkScene(matcherScene(m, frame(m, language), shuffled(r, m.left.length), shuffled(r, m.right.length)), m);
    assert.equal(matched.drawn.length, 2 * m.left.length);
  }
});

test("the board draws the cards as the tutor wrote them, in a group the widget can hide", () => {
  for (const visual of [sorterCase(random(1)), ordererCase(random(2)), categorizerCase(random(3)), matcherCase(random(4))]) {
    const svg = renderVisual(visual, undefined, "es");
    assert.match(svg, /<g class="board-arrange">/);
    assert.doesNotMatch(svg, /stroke-width="6"/, "nothing is picked up on a drawing just put up");
  }
  const svg = renderVisual({ kind: "orderer", cards: ["3", "4"] }, undefined, "es");
  assert.match(svg, /stroke-dasharray="10 8"/, "the row starts with one empty place");
});

test("what a screen reader hears says the cards, the line's ends and the boxes, in each language", () => {
  const sorter: Visual<"sorter"> = { kind: "sorter", cards: ["0.5", "1/4"], legend: { startLabel: "menor", endLabel: "mayor" } };
  assert.match(sorterScene(sorter, frame(sorter, "es")).description, /Tarjetas: 0,5, 1\/4\. Ponlas en orden de menor a mayor/);
  assert.match(sorterScene(sorter, frame(sorter, "en")).description, /Cards: 0\.5, 1\/4\. Put them in order from menor to mayor/);
  const boxes: Visual<"categorizer"> = { kind: "categorizer", cards: ["2", "3"], bins: ["pares", "impares"] };
  assert.equal(categorizerScene(boxes, frame(boxes, "es"), [0, null]).description, "Tarjetas: 3. Cajas: pares, impares. pares: 2");
  const pairs: Visual<"matcher"> = { kind: "matcher", left: ["1/2", "1/4"], right: ["0,25", "0,5"], headings: ["Fracción", "Decimal"] };
  assert.equal(matcherScene(pairs, frame(pairs, "es")).description, "Fracción: 1/2, 1/4. Decimal: 0,25, 0,5");
  const row: Visual<"orderer"> = { kind: "orderer", cards: ["a", "b"] };
  assert.equal(ordererScene(row, frame(row, "en")).description, "Cards to use: a, b. Your row is empty");
  for (const language of LANGUAGES) {
    for (const key of ["board_place", "board_bank_card", "board_card_in", "board_pair_bottom", "arrange_keys", "arrange_full"]) {
      assert.ok(wordsIn(language, `session.${key}`), key);
    }
  }
});

test("a categorizer's shuffle is Perseus's: the same mix on every screen, and every card once", () => {
  const cards = ["2", "3", "4", "5", "6", "7"];
  const mixed = bankOrder({ cards, shuffle: true });
  assert.deepEqual([...mixed].sort(), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(bankOrder({ cards, shuffle: true }), mixed);
  assert.notDeepEqual(mixed, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(bankOrder({ cards }), [0, 1, 2, 3, 4, 5]);
});

// --- The widget ------------------------------------------------------------------------

function mount(visual: Visual<"sorter" | "categorizer" | "matcher" | "orderer">, state: AnswerState | null = null, language = "es") {
  const window = testWindow();
  const { document } = window;
  document.body.innerHTML = `<div id="board">${renderVisual(visual, undefined, language)}</div><div id="panel"></div>`;
  const events = { changed: 0, submitted: 0 };
  const widget = mountArrange({
    visual, svg: document.querySelector("svg"), panel: document.getElementById("panel")!, state, language,
    say: (key, values) => wordsIn(language, key, values),
    changed: () => events.changed++, submit: () => events.submitted++,
  });
  const spot = (id: string) => document.querySelector<SVGElement>(`[data-spot="${id}"]`)!;
  const key = (id: string, name: string) => spot(id).dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  return { window, document, widget, events, spot, key, space: (id: string) => key(id, " ") };
}

test("every kind of arrangement is a widget of the page", () => {
  for (const kind of ["sorter", "orderer", "categorizer", "matcher"]) assert.equal(WIDGETS[`${kind}.arrange`], mountArrange);
});

test("a sorter's card is picked up with Space and put down at another place; nothing is an answer before", () => {
  const { widget, events, space, spot, document } = mount({ kind: "sorter", cards: ["3/4", "1/2", "1/4"], respond: { mode: "arrange" } });
  assert.equal(document.querySelector(".board-arrange")!.getAttribute("visibility"), "hidden", "the first drawing is hidden");
  assert.equal(widget.state(), null);
  space("p2");
  assert.equal(spot("p2").getAttribute("aria-pressed"), "true");
  space("p0");
  assert.deepEqual(widget.state(), { cards: ["1/4", "3/4", "1/2"] });
  assert.equal(events.changed, 1);
  // Picked up and put down where it was: no change.
  space("p1");
  space("p1");
  assert.equal(events.changed, 1);
  widget.destroy();
  assert.equal(document.querySelector(".board-arrange")!.getAttribute("visibility"), null);
  assert.equal(document.querySelector("[data-spot]"), null);
});

test("Enter sends, Escape lets go, and a locked widget moves nothing", () => {
  const { widget, events, key, space, spot } = mount({ kind: "sorter", cards: ["a", "b"], respond: { mode: "arrange" } });
  space("p0");
  key("p0", "Escape");
  assert.equal(spot("p0").getAttribute("aria-pressed"), "false");
  key("p1", "Enter");
  assert.equal(events.submitted, 1);
  widget.lock(true);
  space("p0");
  space("p1");
  assert.equal(widget.state(), null);
});

test("an orderer's row is built from the bank, a card used twice, and taken apart with Delete", () => {
  const { widget, key, space } = mount({ kind: "orderer", cards: ["3", "×", "4"], respond: { mode: "arrange" } });
  space("b2");
  space("r0");
  space("b1");
  space("r1");
  space("b2");
  space("r2");
  assert.deepEqual(widget.state(), { cards: ["4", "×", "4"] });
  // A card of the row put back on the bank leaves the row.
  space("r0");
  space("b0");
  assert.deepEqual(widget.state(), { cards: ["×", "4"] });
  key("r0", "Delete");
  key("r0", "Delete");
  assert.equal(widget.state(), null);
});

test("a categorizer's card goes into a box, back to the bank, and not into a full one", () => {
  const cards = ["1", "2", "3", "4", "5"];
  const { widget, space, document } = mount({ kind: "categorizer", cards, bins: ["a", "b", "c"], respond: { mode: "arrange" } });
  for (const c of [0, 1, 2, 3]) {
    space(`c${c}`);
    space("x0");
  }
  space("c4");
  space("x0");
  assert.deepEqual(widget.state(), { bins: [["1", "2", "3", "4"], [], []] });
  assert.match(document.querySelector(".board-arrange-note")!.textContent, /llena/);
  // Still picked up, it goes into another box.
  space("x2");
  // Dropped on a card in a box, a card goes into that box.
  space("c0");
  space("c4");
  space("c1");
  space("bank");
  assert.deepEqual(widget.state(), { bins: [["3", "4"], [], ["1", "5"]] });
});

test("a matcher swaps two cards of the bottom row, and of the top only when order matters", () => {
  const visual: Visual<"matcher"> = { kind: "matcher", left: ["1/2", "1/4"], right: ["0,25", "0,5"], respond: { mode: "arrange" } };
  const plain = mount(visual);
  assert.equal(plain.spot("t0"), null, "the top row stays in place");
  plain.space("u0");
  plain.space("u1");
  assert.deepEqual(plain.widget.state(), { right: ["0,5", "0,25"] });
  const ordered = mount({ ...visual, orderMatters: true });
  ordered.space("t0");
  ordered.space("t1");
  assert.deepEqual(ordered.widget.state(), { right: ["0,25", "0,5"], left: ["1/4", "1/2"] });
});

test("drawn again, the widget starts from the student's own arrangement", () => {
  const { widget } = mount({ kind: "sorter", cards: ["a", "b", "c"], respond: { mode: "arrange" } }, { cards: ["c", "a", "b"] });
  assert.deepEqual(widget.state(), { cards: ["c", "a", "b"] });
  const boxes = mount({ kind: "categorizer", cards: ["1", "1", "2"], bins: ["x", "y"], respond: { mode: "arrange" } }, { bins: [["1"], ["1", "2"]] });
  assert.deepEqual(boxes.widget.state(), { bins: [["1"], ["1", "2"]] });
  // A state that names a card the drawing lacks is not taken.
  const odd = mount({ kind: "sorter", cards: ["a", "b"], respond: { mode: "arrange" } }, { cards: ["a", "z"] });
  assert.equal(odd.widget.state(), null);
});

test("the arrow keys go from place to place and every place is named", () => {
  const { document, key, spot } = mount({ kind: "sorter", cards: ["a", "b", "c"], respond: { mode: "arrange" } }, null, "en");
  spot("p0").focus();
  key("p0", "ArrowRight");
  assert.equal(document.activeElement?.getAttribute("data-spot"), "p1");
  assert.equal(spot("p1").getAttribute("aria-label"), "Place 2 of 3: b");
  assert.equal(document.querySelector(".board-answer-arrange")!.getAttribute("aria-label"), "Cards to move");
});
