import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { textWidth } from "../web/src/board-svg.ts";
import type { Visual } from "../web/src/board-types.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { setMaps } from "../web/src/visuals/maps.ts";
import { MAPS } from "./support/maps.ts";

setMaps(MAPS);

const examples = new URL("../../../contracts/visuals/examples/", import.meta.url);
const example = <T extends Visual = Visual>(name: string): T => JSON.parse(readFileSync(new URL(`${name}.json`, examples), "utf8"));
const count = (svg: string, tag: string) => svg.split(`<${tag} `).length - 1;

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

test("bars to tell apart are marked by place, never two neighbours alike, and are still drawn in ink", () => {
  const marks = (svg: string) => [...svg.matchAll(/<rect [^>]* data-tone="(\d)"\/>/g)].map(([, place]) => Number(place));
  const bars = (length: number, label: string) => Array.from({ length }, (_, i) => ({ label, value: i + 1 }));
  const charts: Visual[] = [];
  // A short name leaves the bars upright; a long one lays them down.
  for (let n = 1; n <= 8; n++) for (const label of ["A", "l".repeat(16)]) charts.push({ kind: "bar_chart", title: "T", bars: bars(n, label) });
  for (let n = 1; n <= 12; n++) charts.push({ kind: "plot", chart: "bar", categories: Array(n).fill("A"), values: bars(n, "A").map((bar) => bar.value) });
  for (let n = 2; n <= 4; n++) charts.push({ kind: "bar_model", model: "part_whole", bars: bars(n, "A"), relationLabel: "?" });
  charts.push({ kind: "bar_model", model: "comparison", bars: bars(2, "A"), relationLabel: "?" });
  for (const chart of charts) {
    const svg = renderVisual(chart), places = marks(svg);
    const count = chart.kind === "plot" ? chart.values.length : (chart as Visual<"bar_chart">).bars.length;
    assert.deepEqual(places, Array.from({ length: count }, (_, i) => i % 4 + 1), JSON.stringify(chart));
    assert.ok(places.every((place, i) => place !== places[i + 1]), JSON.stringify(chart));
    assert.match(svg, /^<svg [^>]* data-tones="true">/);
    for (const colour of svg.match(/#[0-9a-f]{3,6}\b/gi) ?? []) assert.ok(["#111", "#fff", "#8a8a8a"].includes(colour), colour);
  }
  // One series, or parts of a whole, stays in one colour.
  for (const name of ["plot.histogram", "plot.dotplot", "plot.line", "plot.pic", "fraction_bars", "number_line"]) {
    assert.doesNotMatch(renderVisual(example(name)), /data-tone/, name);
  }
});

test("two series stand side by side in the same two colours in every group, with a legend and both named in words", () => {
  const boxes = (svg: string) => [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" fill="([^"]+)" [^>]*data-tone="(\d)"\/>/g)]
    .map(([, x, y, width, height, fill, place]) => ({ x: +x, y: +y, width: +width, height: +height, mark: `${fill} ${place}` }));
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} and ${b}`);
  const values: [number, number][] = [[12, 9], [7, 10], [0, 14], [5, 5], [8, 3]];
  // A short name leaves the bars upright; a long one lays them down.
  for (const [name, least, along, across] of [["Mes", 1, "height", "width"], ["m".repeat(16), 2, "width", "height"]] as const) {
    for (let n: number = least; n <= 5; n++) {
      const chart: Visual<"bar_chart"> = { kind: "bar_chart", series: ["Niñas", "Niños"], bars: values.slice(0, n).map((pair) => ({ label: name, values: pair })) };
      const svg = renderVisual(chart), [first, second, ...bars] = boxes(svg);
      // Ink and grey on the device, orange and blue on the page: the legend's as the bars'.
      assert.deepEqual([first.mark, second.mark], ["#111 1", "#8a8a8a 2"]);
      assert.deepEqual(bars.map((bar) => bar.mark), chart.bars.flatMap(() => [first.mark, second.mark]));
      const start = across === "width" ? "x" : "y";
      const scale = Math.max(...bars.map((bar) => bar[along])) / Math.max(...values.slice(0, n).flat());
      values.slice(0, n).flat().forEach((value, i) => near(bars[i][along], value * scale));
      for (let i = 0; i < bars.length; i += 2) near(bars[i][start] + bars[i][across], bars[i + 1][start]);
      for (let i = 2; i < bars.length; i += 2) assert.ok(bars[i][start] > bars[i - 1][start] + bars[i - 1][across], "a gap between two groups");
      const written = textNodes(svg).map((node) => node.value);
      for (const said of ["Niñas", "Niños", name, ...values.slice(0, n).flat().map(String)]) assert.ok(written.includes(said), said);
    }
  }
  const chart = example("bar_chart.series");
  assert.match(renderVisual(chart, undefined, "es"), /aria-label="Libros leídos\. Dos barras por grupo: Niñas, Niños\. Abril: Niñas 12, Niños 9\. /);
  assert.match(renderVisual(chart, undefined, "en"), /aria-label="Libros leídos\. Two bars in each group: Niñas, Niños\. Abril: Niñas 12, /);
  // What came without a value for each series is not drawn wrong.
  const broken = { kind: "bar_chart", series: ["A", "B"], bars: [{ label: "a", values: [1] }] };
  assert.throws(() => renderVisual(broken as unknown as Visual), /two values/);
});

test("a fraction bar has one part per denominator and shades the numerator", () => {
  const svg = renderVisual({ kind: "fraction_bars", fractions: [{ numerator: 3, denominator: 8 }] });

  assert.equal(count(svg, "rect") - 2, 8, "eight parts, plus the background and the outline");
  assert.equal(svg.match(/<rect [^>]*fill="#111"\/>/g)!.length, 3, "three shaded parts");
  assert.equal(count(svg, "line"), 7, "a divider between every two parts");
  assert.equal(svg.split('stroke="#fff"').length - 1, 2, "white dividers between shaded parts");
  assert.match(svg, />3\/8</);
});

test("a shape whose fraction is the question has nothing written next to it", () => {
  for (const kind of ["fraction_bars", "fraction_circle"] as const) {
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
  for (const kind of ["fraction_bars", "fraction_circle"] as const) {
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
  for (const kind of ["fraction_bars", "fraction_circle"] as const) {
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

// Regression: #672. The question remains readable in the image's name when the board stacks its fractions.
test("an exercise stacks a tight fraction and leaves a spaced division as text", () => {
  const stacked = renderVisual({ kind: "exercise", lines: ["3/4 + 1/4 = ?"] });
  assert.equal(accessible(stacked), "Ejercicio. 3/4 + 1/4 = ?");
  assert.ok(!stacked.slice(stacked.indexOf(">") + 1).includes("3/4"), "no literal slash fraction in the drawing");
  assert.ok(stacked.includes(">3<") && stacked.includes(">4<"), "numerator and denominator drawn apart");
  assert.ok(count(stacked, "line") >= 2, "a dividing bar per fraction");
  assert.match(stacked, />\+</, "the operators stay as text");

  const division = renderVisual({ kind: "exercise", lines: ["12 / 4 = ?"] });
  assert.ok(division.includes(">12 / 4 = ?<"), "a spaced division keeps its slash");
  assert.equal(count(division, "line"), 0, "and draws no fraction bar");
});

test("a stacked fraction keeps the words before it and the punctuation after it at its side", () => {
  const nodes = (svg: string) => [...svg.matchAll(/<text x="([^"]+)" y="[^"]+" font-size="([^"]+)"[^>]*text-anchor="(\w+)">([^<]*)<\/text>/g)]
    .map(([, x, size, anchor, value]) => ({ x: Number(x), size: Number(size), anchor, value }));
  for (const [line, before, after, space] of [["Ana regala 1/3.", "Ana regala", ".", false], ["Come 2/5 del pastel", "Come", "del pastel", true]] as const) {
    const svg = renderVisual({ kind: "exercise", lines: [line] });
    const [, x1, x2] = svg.match(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="\2"/)!.map(Number).filter((_, i) => i !== 2);
    const texts = nodes(svg);
    const words = texts.find((t) => t.value === before);
    const tail = texts.find((t) => t.value === after);
    // The words before end at the fraction, one space from its bar; what follows
    // starts at its other side, a space away or, for a full stop, touching it.
    assert.ok(words && tail);
    assert.equal(words.anchor, "end", line);
    assert.equal(tail.anchor, "start", line);
    assert.ok(x1 - words.x > 0 && x1 - words.x <= 0.4 * words.size, `${line}: ${x1 - words.x} before`);
    assert.ok(tail.x - x2 > 0 && tail.x - x2 <= (space ? 0.4 : 0.1) * tail.size, `${line}: ${tail.x - x2} after`);
  }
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

// Regression: #603, a jump labelled with a mixed number was written flat, «+1 1/2», and read «+11/2» on a
// phone, beside ticks that write their fractions stacked.
test("a jump's label stacks its fraction as the ticks do, with its foot where a plain label's is", () => {
  const visual = example<Visual<"number_line">>("number_line.mixed");
  const svg = renderVisual(visual, undefined, "es");
  const texts = [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)" font-size="([^"]+)" font-weight="600" text-anchor="(\w+)">([^<]*)<\/text>/g)]
    .map(([, x, y, size, anchor, value]) => ({ x: Number(x), y: Number(y), size: Number(size), anchor, value }));
  assert.doesNotMatch(svg, />\+1 1\/2</);
  const whole = texts.find((t) => t.value === "+1");
  assert.ok(whole, "«+1» on its own");
  // Its 1 over its 2, right after the whole, with the bar between them.
  const [over, under] = [texts.find((t) => t.value === "1" && t.x > whole.x), texts.find((t) => t.value === "2" && t.x > whole.x)];
  assert.ok(over && under && over.x === under.x && over.y < whole.y && under.y > whole.y);
  const bars = [...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="\2" stroke="#111" stroke-width="2"\/>/g)]
    .map(([, x1, y, x2]) => ({ x1: Number(x1), y: Number(y), x2: Number(x2) }));
  assert.ok(bars.some((bar) => bar.x1 < over.x && over.x < bar.x2 && over.y < bar.y && bar.y < under.y), "a bar between them");
  // A plain label on the same jump has its foot (its baseline and its descent) where the denominator has its own.
  const plain = renderVisual({ ...visual, jumps: [{ ...visual.jumps![0], label: "+3" }] }, undefined, "es");
  const [, y, size] = plain.match(/<text x="[^"]+" y="([^"]+)" font-size="([^"]+)" font-weight="600" text-anchor="middle">\+3<\/text>/)!.map(Number);
  assert.ok(Math.abs(y + 0.2 * size - (under.y + 0.2 * under.size)) < 0.5, `${y + 0.2 * size} and ${under.y + 0.2 * under.size}`);
});

test("a long number line thins its ticks, and a backwards one is refused", () => {
  const svg = renderVisual({ kind: "number_line", from: 0, to: 1000, step: 1 });
  assert.ok(count(svg, "text") <= 21);

  assert.throws(() => renderVisual({ kind: "number_line", from: 5, to: 5, step: 1 }), /greater than from/);
});

test("a number line with a step larger than its span labels both its ends and rejects an unbounded tick count", () => {
  const render = (step: number): string => runInNewContext("renderVisual(visual)", {
    renderVisual, visual: { kind: "number_line", from: 2, to: 5, step },
  }, { timeout: 1000 });
  const svg = render(10);
  // As in Khan Academy's Perseus, the range's ends are always ticks and always labelled.
  assert.equal(count(svg, "text"), 2);
  assert.match(svg, />2</);
  assert.match(svg, />5</);
  for (const step of [0, -1, Number.MIN_VALUE]) assert.throws(() => render(step), /number_line: step/);
});

test("an inequality is an open or filled dot on its number with a thick ray to its side, told without its number", () => {
  const svg = renderVisual(example("number_line.inequality"), undefined, "es");
  // x > 3 on a line from -2 to 8: the sixth tick, at 50 + 700 · 5/10; the
  // arrowhead's tip at the board's right margin, 784.
  assert.match(svg, /<circle cx="400" cy="[^"]+" r="12" fill="#fff" stroke="#111" stroke-width="4"\/>/);
  assert.match(svg, /<path d="M 414 (\S+) L 760 \1" fill="none" stroke="#111" stroke-width="8"\/>/);
  assert.match(svg, /<path d="M 784 \S+ L 760 \S+ L 760 \S+ Z" fill="#111"\/>/);
  assert.match(svg, /aria-label="x &gt; 3\. Recta numérica con etiquetas [^"]*\. Punto vacío en la marca 6 desde la izquierda, con una flecha gruesa hacia la derecha"/);
  const filled = renderVisual({ ...example<Visual<"number_line">>("number_line.inequality"), inequality: { value: 3, rel: "le" } }, undefined, "en");
  assert.match(filled, /<circle cx="400" cy="[^"]+" r="14" fill="#111"\/>/);
  assert.match(filled, /<path d="M 386 (\S+) L 40 \1" fill="none"/);
  assert.match(filled, /Filled dot on tick 6 from the left, with a thick arrow to the left"/);
});

test("a line labelled only at two ticks names its marks above their dots for comparing", () => {
  const svg = renderVisual(example("number_line.compare"), undefined, "es");
  // Only 0 and 1 are written, in bold, and not the ends -1 and 2.
  const below = [...svg.matchAll(/<text [^>]*font-weight="(\d+)"[^>]*>([^<]*)<\/text>/g)].map(([, weight, value]) => [value, weight]);
  assert.deepEqual(below.filter(([value]) => !["A", "B"].includes(value) && !value.startsWith("¿")), [["0", "700"], ["1", "700"]]);
  for (const [name, at] of [["A", 50 + ((0.5 + 1) / 3) * 700], ["B", 50 + ((0.75 + 1) / 3) * 700]] as const) {
    const x = Math.round(at * 100) / 100;
    assert.match(svg, new RegExp(`<text x="${x}" y="[^"]+" font-size="33" font-weight="700" text-anchor="middle">${name}</text>`), name);
  }
  assert.match(svg, /Recta numérica con etiquetas 0; 1\. Punto A en la marca 7 desde la izquierda\. Punto B en la marca 8 desde la izquierda"/);
  // A name is also kept apart from a name on a mark close by.
  const close = renderVisual({ kind: "number_line", from: 0, to: 1, step: 0.1, marks: [0.5, 0.5, 0.6], names: ["ABCD", "EFGH", "IJKLMNOP"] });
  const ys = [...close.matchAll(/<text x="[^"]+" y="([^"]+)" font-size="[\d.]+" font-weight="700"/g)].map(([, y]) => Number(y));
  assert.equal(new Set(ys).size, 3, "three rows: the same place twice, and a long name beside them");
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
  // The incoming JSON can violate the contract before it reaches the renderer.
  const render = (value: unknown) => renderVisual(value as Visual);
  assert.throws(() => render({ kind: "video" }), /unknown kind/);
  assert.throws(() => render(null), /unknown kind/);
});

test("long text is made smaller until it fits, never cut", () => {
  const widest = (svg: string) =>
    Math.max(...[...svg.matchAll(/font-size="([\d.]+)"[^>]*>([^<]*)</g)].map(([, size, value]) => textWidth(value, Number(size))));
  const long = "Tengo una bolsa: 5 pelotas rojas y 1 pelota azul adentro.";
  const cases: Visual[] = [
    { kind: "exercise", title: "t".repeat(80), lines: [long, "Sacas una sin mirar."] },
    { kind: "table", headers: ["h".repeat(24), "b"], cells: [["c".repeat(24), "1"]] },
    { kind: "bar_chart", bars: Array.from({ length: 8 }, (_, i) => ({ label: "l".repeat(16), value: i })) },
  ];
  for (const visual of cases) assert.ok(widest(renderVisual(visual)) <= 800, visual.kind);

  // Lines of one exercise share a size, so the statement reads as one block.
  const sizes = [...renderVisual({ kind: "exercise", lines: [long, "Sacas una sin mirar."] }).matchAll(/font-size="([\d.]+)" font-weight="600"/g)].map((m) => m[1]);
  assert.equal(new Set(sizes).size, 1);
  // A short one keeps its large size.
  assert.match(renderVisual({ kind: "exercise", lines: ["3/4 + 1/4 = ?"] }), /font-size="48"/);
});

test("a clock shows its twelve numbers and moves the short hand with the minutes", () => {
  const hands = (svg: string) => [...svg.matchAll(/<line x1="400" y1="[\d.]+" x2="([\d.]+)" y2="([\d.]+)"[^>]*stroke-linecap="round"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const three = renderVisual({ kind: "clock", hour: 3 });
  assert.equal(count(three, "text"), 12, "the independent-reading clock only labels its hours");
  assert.doesNotMatch(three, /stroke-dasharray/);
  for (let n = 1; n <= 12; n += 1) assert.match(three, new RegExp(`>${n}</text>`));
  const [[hourX, hourY], [minuteX, minuteY]] = hands(three);
  // At three o'clock the short hand points right and the long one straight up.
  assert.ok(hourX > 400 && Math.abs(hourY - minuteY) > 50 && Math.abs(minuteX - 400) < 0.01);
  // At half past three the long hand points down and the short one has moved below the 3.
  const [[, halfHourY], [, halfMinuteY]] = hands(renderVisual({ kind: "clock", hour: 3, minute: 30 }));
  assert.ok(halfHourY > hourY && halfMinuteY > halfHourY);
});

test("a clock highlights either hand even when they overlap at twelve", () => {
  for (const [focusHand, width, es, en] of [
    ["hour", 12, "Manecilla corta de las horas", "Short hour hand"],
    ["minute", 8, "Manecilla larga de los minutos", "Long minute hand"],
  ] as const) {
    const visual: Visual<"clock"> = { kind: "clock", hour: 12, focusHand };
    const svg = renderVisual(visual);
    const hands = svg.match(/<line [^>]*stroke-linecap="round"[^>]*>/g);
    assert.ok(hands);
    assert.equal(hands.length, 2);
    assert.match(hands[0], /stroke-dasharray=/);
    assert.doesNotMatch(hands[1], /stroke-dasharray=/);
    assert.match(hands[1], new RegExp(`stroke-width="${width}"`));
    for (const [language, label] of [["es", es], ["en", en]]) {
      const drawing = renderVisual(visual, undefined, language);
      assert.match(drawing, new RegExp(`aria-label="[^"]*${label}`));
      assert.match(drawing, new RegExp(`<text [^>]*>${label}</text>`));
    }
  }
});

test("a polygon is built from equal sides, three lengths or corners, and drawn the same way", () => {
  const edges = (svg: string) => svg.match(/<path d="M [^"]*Z"/)![0].split(" L ").length;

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
  const margins = [...svg.matchAll(/<text x="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(margins.length, 2);
  assert.equal(new Set(margins).size, 1);
  assert.equal(svg.match(/xml:space="preserve"/g)?.length, 2);
  assert.match(svg, />if 1\/2 &lt; 1:</);
  assert.match(svg, />    print\(&#39;&lt;ok&gt;&#39;\)</);
});
test("the learner compares rectangles at one scale while width and height exchange units", () => {
  const view: Visual<"perimeter"> = { kind: "perimeter", startWidth: 2, startHeight: 8, width: 4, height: 6, unit: "m" };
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
  assert.throws(() => renderVisual({ ...view, unit: "other" } as Visual), /perimeter/);
});

const textNodes = (svg: string) => [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*>([^<]*)<\/text>/g)]
  .map(([, x, y, value]) => ({ x: Number(x), y: Number(y), value }));
const accessible = (svg: string) => svg.match(/<svg[^>]* aria-label="([^"]+)"/)![1];

test("bar models preserve lengths without disclosing unlabelled values", () => {
  const bars = [{ label: "?", value: 7 }, { label: "3.5", value: 3.5 }];
  const widths = (svg: string) => [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)"/g)]
    .map(([, x, y, width]) => ({ x: Number(x), y: Number(y), width: Number(width) }));
  for (const model of ["part_whole", "comparison"] as const) {
    const drawing = renderVisual({ kind: "bar_model", bars, model, relationLabel: "?" }, undefined, "es");
    const [a, b] = widths(drawing);
    assert.equal(a.width, b.width * 2);
    assert.equal(model === "comparison" ? b.x : a.x + a.width, model === "comparison" ? a.x : b.x);
    assert.ok(model === "comparison" ? b.y > a.y : b.y === a.y);
    assert.match(accessible(drawing), /3,5/);
    assert.doesNotMatch(accessible(drawing), /7|10,5/);
    assert.match(drawing, /role="img"/);
    assert.doesNotMatch(drawing, />7</);
  }
});

test("column addition carries and decimal subtraction borrows through zero one column at a time", () => {
  const draw = (operator: "+" | "-", operands: [string, string], worked: number, language = "en") =>
    renderVisual({ kind: "column_operation", operator, operands, worked }, undefined, language);
  assert.match(accessible(draw("+", ["59", "41"], 0)), /Result: \?$/);
  assert.match(accessible(draw("+", ["59", "41"], 1)), /Carry 1 to column 2.*Result: \?0$/);
  assert.match(accessible(draw("+", ["59", "41"], 2)), /Result: 100$/);
  assert.match(accessible(draw("-", ["100.00", "0.01"], 1, "es")), /columna 5.*columna 1.*Resultado: \?\?\?,\?9$/);
  assert.match(accessible(draw("-", ["100.00", "0.01"], 5, "es")), /Resultado: 99,99$/);
  assert.match(accessible(draw("-", ["11.00", "11"], 4)), /Result: 0.00$/);
  const decimalMarks = textNodes(draw("+", ["2", "14.07"], 2, "es")).filter(n => n.value === ",");
  assert.equal(decimalMarks.length, 3);
  assert.equal(new Set(decimalMarks.map(n => n.x)).size, 1, "both operands and the result align at the decimal mark");
  assert.throws(() => draw("-", ["1", "3"], 0));
});

test("long division puts the quotient below the divisor; each product ends at the active dividend column", () => {
  const draw = (dividend: number, divisor: number, worked: number) => renderVisual({ kind: "long_division", dividend, divisor, worked }, undefined, "en");
  const svg = draw(763, 6, 2), nodes = textNodes(svg);
  const ys = [...new Set(nodes.map(n => n.y))].sort((a, b) => a - b);
  const row = (i: number) => nodes.filter(n => n.y === ys[i]).sort((a, b) => a.x - b.x);
  const divider = Number(svg.match(/<line x1="([^"]+)" y1="[^"]+" x2="\1"/)![1]);
  const digits = row(0).filter(n => n.x < divider);
  const divisor = row(0).find(n => n.x > divider);
  assert.ok(divisor);
  const quotient = row(1).filter(n => n.x > divider);
  assert.equal(quotient.map(n => n.value).join(""), "12?");
  assert.equal(quotient[0].x, divisor.x);
  assert.ok(quotient[0].y > divisor.y);
  for (const [i, end] of [[1, 0], [3, 1]]) {
    const product = row(i).filter(n => n.x < divider);
    assert.equal(product[0].value, "−");
    assert.equal(product.at(-1)!.x, digits[end].x);
  }
  assert.match(accessible(svg), /Quotient: 12\?. 7 − 6 = 1. 16 − 12 = 4/);
  assert.match(accessible(draw(612, 3, 3)), /Quotient: 204.*1 − 0 = 1/);
  assert.match(accessible(draw(2, 7, 1)), /Quotient: 0. 2 − 0 = 2/);
  assert.doesNotMatch(accessible(draw(763, 6, 0)), /127|remainder|−/);
  assert.throws(() => draw(4, 0, 1));
});

test("passive and interactive board labels use the session decimal mark; code keeps literal text", () => {
  for (const language of ["es", "en"]) {
    const localized = language === "es" ? "1,5" : "1.5";
    for (const visual of [
      { kind: "number_line", from: 1, to: 2, step: 0.5 },
      { kind: "bar_chart", bars: [{ label: "A", value: 1.5 }] },
      { kind: "rectangle", width: 1.5, height: 2 },
      { kind: "polygon", regular: 3, side: 1.5 },
      { kind: "table", headers: ["A"], cells: [["1.5"]] },
      { kind: "bar_model", model: "comparison", bars: [{ label: "1.5", value: 1.5 }, { label: "3", value: 3 }], relationLabel: "?" },
    ] satisfies Visual[]) {
      const markup = renderVisual(visual, undefined, language);
      assert.match(markup, /role="img"/);
      assert.ok(textNodes(markup).some(n => n.value === localized), visual.kind);
      assert.ok(textNodes(renderVisual(visual, { language })).some(n => n.value === localized), visual.kind);
    }
    if (language === "en") assert.match(renderVisual({ kind: "table", headers: ["N"], cells: [["1,234"]] }, undefined, language), />1,234</);
    assert.match(renderVisual({ kind: "code", lines: ["v = 1.5"] }, undefined, language), />v = 1\.5</);
  }
});

test("a number line localizes decimals in its heading and accessible name", () => {
  const title = "Recta 1.2.3: de -0.2 a 1.5, con pasos de 0.1.";
  const visual: Visual<"number_line"> = { kind: "number_line", from: -0.2, to: 1.5, step: 0.1, title };
  for (const [language, heading] of [["es", "Recta 1.2.3: de -0,2 a 1,5, con pasos de 0,1."], ["en", title]]) {
    const svg = renderVisual(visual, { language });
    // A long heading wraps onto a second line.
    const title = [...svg.matchAll(/<text class="board-title"[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(" ");
    assert.equal(title, heading);
    assert.ok(svg.includes('aria-label="' + heading));
  }
});

test("decimal number lines keep readable labels apart and preserve thousandths", () => {
  const svg = renderVisual({ kind: "number_line", from: 0, to: 0.01, step: 0.001, marks: [0.001, 0.0015] }, undefined, "es");
  assert.match(accessible(svg), /Recta numérica.*0,01.*Punto en la marca 2.*Punto después de la marca 2/);
  assert.match(svg, /lang="es"/);
  const labels = [...svg.matchAll(/<text x="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>([^<]*)<\/text>/g)];
  assert.ok(labels.some(([, , , label]) => /^0,00[1-9]$/.test(label)));
  assert.equal(labels.at(-1)![3], "0,01");
  let right = 0;
  for (const [, x, size, label] of labels) {
    const half = Number(size) * label.length * 0.58 / 2;
    assert.ok(Number(size) * 341 / 800 >= 12);
    assert.ok(Number(x) - half >= right);
    right = Number(x) + half;
  }
});
