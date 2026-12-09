import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { renderVisual } from "../web/src/visuals.ts";

const examples = new URL("../../../contracts/visuals/examples/", import.meta.url);
const example = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, examples), "utf8"));
const count = (svg, tag) => svg.split(`<${tag} `).length - 1;

test("every example in the contract can be drawn", () => {
  const names = readdirSync(examples).map((file) => file.replace(".json", ""));
  assert.ok(names.length >= 7);
  for (const name of names) {
    const svg = renderVisual(example(name));
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 800 480"/, name);
    assert.match(svg, /<\/svg>$/, name);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/, name);
  }
});

test("the drawing uses black on white only", () => {
  for (const name of ["fraction_bars", "fraction_circle", "bar_chart", "number_line"]) {
    const colours = new Set(renderVisual(example(name)).match(/#[0-9a-f]{3,6}\b/gi));
    assert.deepEqual([...colours].sort(), ["#111", "#fff"], name);
  }
});

test("a fraction bar has one part per denominator and shades the numerator", () => {
  const svg = renderVisual({ kind: "fraction_bars", fractions: [{ numerator: 3, denominator: 8 }] });

  assert.equal(count(svg, "rect") - 2, 8, "eight parts, plus the background and the outline");
  assert.equal(svg.match(/<rect [^>]*fill="#111"\/>/g).length, 3, "three shaded parts");
  assert.equal(count(svg, "line"), 7, "a divider between every two parts");
  assert.equal(svg.split('stroke="#fff"').length - 1, 2, "white dividers between shaded parts");
  assert.match(svg, />3\/8</);
});

test("a shape whose fraction is the question has nothing written next to it", () => {
  for (const kind of ["fraction_bars", "fraction_circle"]) {
    const asked = renderVisual({ kind, fractions: [{ numerator: 3, denominator: 8, labelled: false }] });
    assert.doesNotMatch(asked, /<text /, kind);
    assert.doesNotMatch(asked, /3\/8/, kind);
    // A label that came with it is not written either; the next shape keeps its own.
    const mixed = renderVisual({
      kind,
      fractions: [
        { numerator: 3, denominator: 8, label: "tres octavos", labelled: false },
        { numerator: 1, denominator: 2 },
      ],
    });
    assert.doesNotMatch(mixed, /tres octavos|3\/8/, kind);
    assert.match(mixed, />1\/2</, kind);
    assert.match(renderVisual({ kind, fractions: [{ numerator: 3, denominator: 8, labelled: true }] }), />3\/8</);
  }
});

test("a fraction circle cuts the denominator into slices and shades the numerator", () => {
  const svg = renderVisual({ kind: "fraction_circle", fractions: [{ numerator: 3, denominator: 4 }] });

  assert.equal(count(svg, "path") - 1, 4, "four slices, plus the arrow head's own path");
  assert.equal((svg.match(/<path [^>]*fill="#111" stroke="#fff"/g) || []).length, 3, "three shaded slices with light edges");
  assert.match(svg, /<path [^>]*fill="#fff" stroke="#111"/, "a white slice with dark edges");
  assert.match(svg, />3\/4</);

  // A whole (denominator 1) is a single circle, filled when the numerator is 1.
  const whole = renderVisual({ kind: "fraction_circle", fractions: [{ numerator: 1, denominator: 1 }] });
  assert.equal(count(whole, "circle"), 1);
});

test("a fully shaded pizza keeps each cut visible and its outer rim intact", () => {
  const svg = renderVisual({ kind: "fraction_circle", fractions: [{ numerator: 4, denominator: 4, labelled: false }] });
  assert.equal((svg.match(/<path [^>]*fill="#111" stroke="#fff"/g) || []).length, 4);
  assert.match(svg, /<circle [^>]*fill="none" stroke="#111"/);
  assert.doesNotMatch(svg, /<text /);
});

test("improper fractions show each whole and the remaining shaded parts at the same scale", () => {
  for (const kind of ["fraction_bars", "fraction_circle"]) {
    const fractions = [5, 3, 8, 0].map(numerator => ({ numerator, denominator: 4, labelled: false }));
    const svg = renderVisual({ kind, fractions });
    const bars = kind === "fraction_bars";
    const parts = [...svg.matchAll(bars ? /<rect x="[^"]+" [^>]*fill="(#111|#fff)"\/>/g : /<path d="M [^>]+ Z" fill="(#111|#fff)"/g)]
      .map(match => match[1]);
    const fillPerWhole = [];
    for (let i = 0; i < parts.length; i += 4) {
      fillPerWhole.push(parts.slice(i, i + 4).filter(fill => fill === "#111").length);
    }
    assert.deepEqual(fillPerWhole, [4, 1, 3, 4, 4, 0], kind);
    const sizes = [...svg.matchAll(bars
      ? /<rect [^>]*width="([^"]+)" height="([^"]+)" fill="none"/g
      : /<circle [^>]*r="([^"]+)" fill="none"/g)].map(match => match.slice(1).join(","));
    assert.equal(sizes.length, 6, kind);
    assert.equal(new Set(sizes).size, 1, kind);
    assert.doesNotMatch(svg, /<text /, kind);
  }
});

test("the largest fraction draws twenty-four distinct whole units with one caption", () => {
  const fractions = [{ numerator: 24, denominator: 1, label: "A" }];
  for (const kind of ["fraction_bars", "fraction_circle"]) {
    const svg = renderVisual({ kind, fractions });
    const positions = [...svg.matchAll(kind === "fraction_bars"
      ? /<rect x="([^"]+)" y="([^"]+)" width="[^"]+" height="[^"]+" fill="#111"/g
      : /<circle cx="([^"]+)" cy="([^"]+)" r="[^"]+" fill="#111"/g)]
      .map(match => match.slice(1).join(","));
    assert.equal(positions.length, 24, kind);
    assert.equal(new Set(positions).size, 24, kind);
    assert.equal(count(svg, "text"), 1, kind);
    assert.match(svg, />A</, kind);
  }
});

test("an array draws rows times columns dots", () => {
  assert.equal(count(renderVisual({ kind: "dot_array", rows: 3, columns: 4 }), "circle"), 12);
  assert.equal(count(renderVisual({ kind: "dot_array", rows: 12, columns: 12 }), "circle"), 144);
});

test("an exercise stacks a tight fraction and leaves a spaced division as text", () => {
  const stacked = renderVisual({ kind: "exercise", lines: ["3/4 + 1/4 = ?"] });
  assert.ok(!stacked.includes("3/4"), "no literal slash fraction");
  assert.ok(stacked.includes(">3<") && stacked.includes(">4<"), "numerator and denominator drawn apart");
  assert.ok(count(stacked, "line") >= 2, "a dividing bar per fraction");
  assert.ok(stacked.includes("> + <"), "the operators stay as text");

  const division = renderVisual({ kind: "exercise", lines: ["12 / 4 = ?"] });
  assert.ok(division.includes("12 / 4 = ?"), "a spaced division keeps its slash");
  assert.equal(count(division, "line"), 0, "and draws no fraction bar");
});

test("counters draw each group with its own fill and label", () => {
  const svg = renderVisual({
    kind: "counters",
    groups: [
      { count: 5, fill: "solid", label: "rojas" },
      { count: 1, fill: "open", label: "azul" },
    ],
  });

  assert.equal(count(svg, "circle"), 6, "one circle per counter");
  assert.equal((svg.match(/<circle[^>]*fill="#111"\/>/g) || []).length, 5, "five solid");
  assert.equal((svg.match(/<circle[^>]*stroke="#111"[^>]*\/>/g) || []).length, 1, "one open outline");
  assert.ok(svg.includes('fill="#8a8a8a"'), "the open group is a real grey (the panel shows four greys)");
  assert.deepEqual(
    [...new Set(svg.match(/#[0-9a-f]{3,6}/gi))].sort(),
    ["#111", "#8a8a8a", "#fff"],
    "black, grey and white only",
  );
  assert.ok(svg.includes(">rojas<") && svg.includes(">azul<"), "each group is named");
});

test("every counter icon has its own drawing and preserves count, group labels and marks", () => {
  const schema = JSON.parse(readFileSync(new URL("../visual.v1.schema.json", examples), "utf8"));
  const drawings = new Set();
  for (const icon of schema.properties.icon.enum) {
    const svg = renderVisual({ kind: "counters", icon, groups: [
      { count: 2, label: "A" }, { count: 1, fill: "open", label: "B" },
    ] });
    const items = [...svg.matchAll(/<g role="img" aria-label="([^"]+)"[^>]*>(.*?)<\/g>/g)];
    assert.deepEqual(items.map(item => item[1]), [icon, icon, icon]);
    assert.equal(items[0][2], items[1][2]);
    assert.match(items[0][2], /fill="#111" stroke="#111"/);
    assert.match(items[2][2], /fill="#fff" stroke="#111"/);
    assert.ok(svg.includes(">A<") && svg.includes(">B<"));
    assert.equal(count(svg, "circle"), 0, "no generic replacement counters");
    drawings.add(items[0][2]);
  }
  assert.equal(drawings.size, schema.properties.icon.enum.length);
  assert.throws(() => renderVisual({ kind: "counters", icon: "unknown", groups: [{ count: 1 }] }));
});

test("a number line labels its ticks, marks points and draws jumps", () => {
  const svg = renderVisual(example("number_line"));

  for (const label of ["0", "10", "20", "+6"]) assert.ok(svg.includes(`>${label}<`), label);
  assert.equal(count(svg, "circle"), 1);
  assert.equal(count(svg, "path") - 1, 1, "one jump, plus the arrow head's own path");
});

test("a long number line thins its ticks, and a backwards one is refused", () => {
  const svg = renderVisual({ kind: "number_line", from: 0, to: 1000, step: 1 });
  assert.ok(count(svg, "text") <= 21);

  assert.throws(() => renderVisual({ kind: "number_line", from: 5, to: 5, step: 1 }), /greater than from/);
});

test("a number line with a step larger than its span draws its starting tick and rejects an unbounded tick count", () => {
  const render = step => runInNewContext("renderVisual(visual)", {
    renderVisual, visual: { kind: "number_line", from: 2, to: 5, step },
  }, { timeout: 1000 });
  const svg = render(10);
  assert.equal(count(svg, "text"), 1);
  assert.match(svg, />2</);
  for (const step of [0, -1, Number.MIN_VALUE]) assert.throws(() => render(step), /number_line: step/);
});

test("a table keeps its columns even when a row is short", () => {
  const svg = renderVisual({ kind: "table", headers: ["a", "b", "c"], cells: [["1"], ["2", "3", "4", "5"]] });

  assert.equal(count(svg, "rect") - 1, 9);
  assert.ok(!svg.includes(">5<"));
});

test("text from the tutor cannot become markup", () => {
  const svg = renderVisual({ kind: "exercise", title: '<script>alert("x")</script>', lines: ["a < b & c > d"] });

  assert.ok(!svg.includes("<script"));
  assert.ok(svg.includes("a &lt; b &amp; c &gt; d"));
  assert.ok(svg.includes('aria-label="&lt;script&gt;'));
});

test("an unknown kind is refused", () => {
  assert.throws(() => renderVisual({ kind: "video" }), /unknown kind/);
  assert.throws(() => renderVisual(null), /unknown kind/);
});

test("long text is made smaller until it fits, never cut", () => {
  const widest = (svg) =>
    Math.max(...[...svg.matchAll(/font-size="([\d.]+)"[^>]*>([^<]*)</g)].map(([, size, value]) => Number(size) * value.length * 0.58));
  const long = "Tengo una bolsa: 5 pelotas rojas y 1 pelota azul adentro.";
  const cases = [
    { kind: "exercise", title: "t".repeat(80), lines: [long, "Sacas una sin mirar."] },
    { kind: "table", headers: ["h".repeat(24), "b"], cells: [["c".repeat(24), "1"]] },
    { kind: "bar_chart", bars: Array.from({ length: 8 }, (_, i) => ({ label: "l".repeat(16), value: i })) },
  ];
  for (const visual of cases) assert.ok(widest(renderVisual(visual)) <= 800, visual.kind);

  // Lines of one exercise share a size, so the statement reads as one block.
  const sizes = [...renderVisual({ kind: "exercise", lines: [long, "Sacas una sin mirar."] }).matchAll(/font-size="([\d.]+)" font-weight="600"/g)].map((m) => m[1]);
  assert.equal(new Set(sizes).size, 1);
  // A short one keeps its large size.
  assert.match(renderVisual({ kind: "exercise", lines: ["3/4 + 1/4 = ?"] }), /font-size="44"/);
});

test("a clock shows its twelve numbers and moves the short hand with the minutes", () => {
  const hands = (svg) => [...svg.matchAll(/<line x1="400" y1="[\d.]+" x2="([\d.]+)" y2="([\d.]+)"[^>]*stroke-linecap="round"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const three = renderVisual({ kind: "clock", hour: 3 });
  for (let n = 1; n <= 12; n += 1) assert.match(three, new RegExp(`>${n}</text>`));
  const [[hourX, hourY], [minuteX, minuteY]] = hands(three);
  // At three o'clock the short hand points right and the long one straight up.
  assert.ok(hourX > 400 && Math.abs(hourY - minuteY) > 50 && Math.abs(minuteX - 400) < 0.01);
  // At half past three the long hand points down and the short one has moved below the 3.
  const [[, halfHourY], [, halfMinuteY]] = hands(renderVisual({ kind: "clock", hour: 3, minute: 30 }));
  assert.ok(halfHourY > hourY && halfMinuteY > halfHourY);
});

test("a polygon is built from equal sides, three lengths or corners, and drawn the same way", () => {
  const edges = (svg) => svg.match(/<path d="M [^"]*Z"/)[0].split(" L ").length;

  const hexagon = renderVisual({ kind: "polygon", regular: 6, side: 4, unit: "cm" });
  assert.equal(edges(hexagon), 6);
  assert.equal(hexagon.split(">4 cm<").length - 1, 1, "the length is written once, by the bottom side");

  const right = renderVisual({ kind: "polygon", sides: [4, 3, 5], labels: ["4 cm", "3 cm", "?"] });
  assert.equal(edges(right), 3);
  assert.equal(count(right, "path") - count(hexagon, "path"), 1, "its right angle is marked");
  assert.match(right, />\?</);
  assert.doesNotMatch(right, />5</, "the hidden side's length is not written");

  const trapezoid = renderVisual({
    kind: "polygon",
    points: [[0, 0], [8, 0], [6, 3], [2, 3]],
    labels: ["8 m", "", "4 m"],
  });
  assert.equal(edges(trapezoid), 4);
  assert.match(trapezoid, />8 m</);
  assert.equal(count(trapezoid, "text"), 2, "an empty label writes nothing");

  const square = renderVisual({ kind: "polygon", regular: 4 });
  assert.equal(count(square, "path") - count(hexagon, "path"), 4, "four right angles");

  assert.throws(() => renderVisual({ kind: "polygon", sides: [1, 2, 10] }), /do not make a triangle/);
  assert.throws(() => renderVisual({ kind: "polygon", points: [[0, 0], [1, 0], [2, 0]] }), /do not make a shape/);
});

test("code preserves indentation, division and literal markup at a shared left margin", () => {
  const svg = renderVisual({kind:"code", lines:["if 1/2 < 1:", "    print('<ok>')"]});
  assert.equal(count(svg, "line"), 0);
  assert.equal(svg.match(/<text x="32"/g)?.length, 2);
  assert.equal(svg.match(/xml:space="preserve"/g)?.length, 2);
  assert.match(svg, />if 1\/2 &lt; 1:</);
  assert.match(svg, />    print\(&#39;&lt;ok&gt;&#39;\)</);
});
test("the learner compares rectangles at one scale while width and height exchange units", () => {
  const view = { kind: "perimeter", startWidth: 2, startHeight: 8, width: 4, height: 6, unit: "m" };
  for (const [language, original, current] of [["en", "First design", "Your design"], ["es", "Primer diseño", "Tu diseño"]]) {
    const svg = renderVisual(view, { language });
    assert.ok(svg.includes(`aria-label="${original}: 2 × 8 m"`));
    assert.ok(svg.includes(`aria-label="${current}: 4 × 6 m"`));
    assert.match(svg, />P = 20 m</);
    const boxes = [...svg.matchAll(/<rect x="[^"]+" y="[^"]+" width="([^"]+)" height="([^"]+)"/g)];
    assert.equal(boxes.length, 2);
    const unit = Number(boxes[0][1]) / 2;
    assert.equal(Number(boxes[0][2]), unit * 8);
    assert.equal(Number(boxes[1][1]), unit * 4);
    assert.equal(Number(boxes[1][2]), unit * 6);
    assert.doesNotMatch(svg, /m²/);
  }
  assert.match(renderVisual({ ...view, startWidth: 45, startHeight: 3, width: 28, height: 20, unit: "cm" }), />P = 96 cm</);
  const extremes = renderVisual({ kind: "perimeter", startWidth: 50, startHeight: 1, width: 1, height: 50, unit: "cm" });
  const rightLabels = [...extremes.matchAll(/<text x="([^"]+)"[^>]*font-size="([^"]+)"[^>]*text-anchor="start">([^<]+)<\/text>/g)];
  assert.equal(rightLabels.length, 2);
  rightLabels.forEach(([, x, size, label], panel) => {
    assert.ok(Number(size) * 320 / 800 >= 13);
    assert.ok(Number(x) + label.length * Number(size) * 0.58 <= (panel + 1) * 400);
  });
  assert.throws(() => renderVisual({ ...view, height: 5 }), /perimeter/);
  assert.throws(() => renderVisual({ ...view, unit: "other" }), /perimeter/);
});
