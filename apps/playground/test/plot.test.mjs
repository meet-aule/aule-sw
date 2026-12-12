// Plots (contracts/visuals, kind plot): the scale both sides work out, the
// marks measured against it over thousands of seeded plots, and a bar plot
// read the same as today's bar_chart. Every plot here is invented.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { GREY, H, INK, numericLabel, W } from "../web/src/board-svg.ts";
import { wordsIn } from "../web/src/i18n.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { namedCategories, roundStep, scaleNumber, scaleOf, TILED, valuesWanted } from "../web/src/visuals/plot.ts";
import { drawings, random } from "./support/board-cases.ts";
import { plotCase } from "./support/plot-cases.ts";

const visuals = new URL("../../../contracts/visuals/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, visuals), "utf8"));
const LANGUAGES = ["es", "en"];
const fail = (what, input) => assert.fail(`${what}\n  input: ${JSON.stringify(input)}`);
const near = (a, b, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const unescape = (value) => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name]);
const attributes = (raw) => Object.fromEntries([...raw.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
const tags = (svg, tag) => [...svg.matchAll(new RegExp(`<${tag} ([^>]*?)/?>`, "g"))].map(([, raw]) => attributes(raw));
const texts = (svg) => [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, value]) => {
  const a = attributes(raw);
  return { x: +a.x, y: +a.y, size: +a["font-size"], anchor: a["text-anchor"], weight: a["font-weight"], value: unescape(value) };
});
const ariaLabel = (svg) => unescape(svg.match(/^<svg [^>]*?aria-label="([^"]*)"/)[1]);

/** A number as a board writes it, read back: grouping dropped, decimal comma or point. */
function number(written, language) {
  const plain = written.replace(/^≈/, "").replace(/[\s  ]/g, "");
  return Number(language === "en" ? plain.replace(/,/g, "") : plain.replace(/\./g, "").replace(",", "."));
}

/** What a plot's drawing shows, measured: its axis, its scale's lines and each mark. */
function measured(svg) {
  const body = svg.slice(svg.indexOf('<g class="plot"'));
  const lines = tags(body, "line").map((a) => ({ ...a, x1: +a.x1, y1: +a.y1, x2: +a.x2, y2: +a.y2 }));
  const axis = lines.find((l) => l["stroke-width"] === "3" && l.y1 === l.y2);
  const base = axis.y1;
  const grid = lines.filter((l) => l.stroke === GREY).map((l) => l.y1);
  const ticks = lines.filter((l) => l["stroke-width"] === "2" && l.x1 === l.x2 && l.y1 === base && l.y2 > base).map((l) => l.x1);
  return {
    base, left: axis.x1, right: axis.x2, grid, ticks,
    upright: lines.find((l) => l["stroke-width"] === "3" && l.x1 === l.x2),
    bars: tags(body, "rect").map((a) => ({ x: +a.x, y: +a.y, width: +a.width, height: +a.height, edged: a.stroke === "#fff" })),
    dots: tags(body, "circle").map((a) => ({ cx: +a.cx, cy: +a.cy, r: +a.r })),
    pictures: [...body.matchAll(/<g transform="translate\(([^ ]+) ([^)]+)\) scale\(([^)]+)\)"/g)].map(([, x, y, k]) => ({ x: +x, y: +y, size: +k * 24 })),
    polyline: tags(body, "polyline")[0]?.points.split(" ").map((p) => p.split(",").map(Number)),
    texts: texts(body),
  };
}

test("the scale is the one the agent works out, case by case of the shared table", () => {
  const { cases } = read("plot-scales.json");
  assert.ok(cases.length >= 15);
  for (const { plot, step, lines } of cases) {
    const scale = scaleOf(plot);
    assert.equal(scale.step, Number(step), JSON.stringify(plot));
    assert.equal(scale.lines, lines, JSON.stringify(plot));
  }
});

test("a round scale is 1, 2 or 5 times a power of ten, reaches the top in ten lines, and counts are not halved", () => {
  const r = random(801);
  for (let i = 0; i < 5000; i++) {
    const top = r.int(0, 10 ** 6) / r.pick([1, 1, 4, 100, 10 ** 4]);
    const whole = Number.isInteger(top) && r.chance(0.5);
    const step = roundStep(top, whole);
    const mantissa = Number((step / 10 ** Math.floor(Math.log10(step) + 1e-9)).toPrecision(6));
    if (![1, 2, 5].includes(mantissa)) fail(`${step} is not a round step`, { top });
    if (step * 10 < top * (1 - 1e-12)) fail(`${step} needs more than ten lines`, { top });
    if (whole && !Number.isInteger(step)) fail(`${step} halves a count`, { top });
  }
});

test("the scale's numbers keep the step's decimals, and Perseus's two with ≈ past four", () => {
  assert.equal(scaleNumber(3 * 0.1, 0.1, "es"), "0,3");
  assert.equal(scaleNumber(3 * 0.1, 0.1, "en"), "0.3");
  assert.equal(scaleNumber(0.25 * 7, 0.25, "en"), "1.75");
  assert.equal(scaleNumber(1 / 3, 1 / 3, "en"), "≈0.33");
  assert.equal(scaleNumber(3 * (1 / 3), 1 / 3, "es"), "1");
  assert.equal(scaleNumber(0, 0.0001, "en"), "0");
  assert.equal(scaleNumber(20000, 2000, "en").replace(/\D/g, ""), "20000");
});

test("every n-th category is named and, as in Perseus, always the last", () => {
  assert.deepEqual(namedCategories(7, 3), [0, 3, 6]);
  assert.deepEqual(namedCategories(8, 3), [0, 3, 6, 7]);
  assert.deepEqual(namedCategories(5), [0, 1, 2, 3, 4]);
  assert.deepEqual(namedCategories(4, 20), [0, 3]);
  assert.deepEqual(namedCategories(1, 2), [0]);
});

test("every example of a plot draws in ink, grey and white only, with its words in the board's description", () => {
  const charts = new Set();
  for (const file of ["plot", "plot.line", "plot.pic", "plot.histogram", "plot.dotplot"]) {
    const visual = read(`examples/${file}.json`);
    charts.add(visual.chart);
    for (const language of LANGUAGES) {
      const svg = renderVisual(visual, undefined, language);
      assert.doesNotMatch(svg, /NaN|undefined|Infinity/, file);
      const colours = new Set(svg.match(/#[0-9a-f]{3,6}\b/gi));
      assert.deepEqual([...colours].filter((c) => ![INK, GREY, "#fff"].includes(c)), [], file);
      const label = ariaLabel(svg);
      assert.ok(label.startsWith(`${visual.title}. ${wordsIn(language, `session.board_plot_${visual.chart}`)}`), label);
      for (const category of visual.categories) assert.ok(label.includes(numericLabel(category, language)), `${file}: ${category}`);
    }
  }
  assert.deepEqual([...charts].sort(), ["bar", "dotplot", "histogram", "line", "pic"]);
});

function checkPlot(visual, language) {
  const svg = renderVisual(visual, undefined, language);
  if (/NaN|undefined|Infinity/.test(svg)) fail("a number in the drawing is not finite", visual);
  const m = measured(svg);
  const { step, lines, top } = scaleOf(visual);
  const n = visual.categories.length;
  const values = visual.values;
  const tiled = TILED.includes(visual.chart);
  if (values.length !== valuesWanted(visual)) fail("the generator broke the contract", visual);

  // A tick under every category, evenly spaced across the axis.
  if (m.ticks.length !== n) fail(`${m.ticks.length} ticks for ${n} categories`, visual);
  const slot = (m.right - m.left) / n;
  m.ticks.forEach((x, i) => near(x, m.left + (i + 0.5) * slot) || fail(`tick ${i + 1} is off its slot`, visual));

  // The scale: a grey line per step, and the numbers from 0 to the top, the top always.
  let plotTop;
  if (!tiled) {
    if (m.grid.length !== lines) fail(`${m.grid.length} lines on a scale of ${lines}`, visual);
    plotTop = Math.min(...m.grid);
    m.grid.forEach((y, k) => near(y, m.base - ((k + 1) / lines) * (m.base - plotTop)) || fail(`line ${k + 1} is off the scale`, visual));
    const numbers = m.texts.filter((t) => t.anchor === "end");
    const written = numbers.map((t) => t.value);
    if (written[0] !== scaleNumber(0, step, language) || written.at(-1) !== scaleNumber(top, step, language)) {
      fail(`the scale reads ${written.join(", ")}`, visual);
    }
    for (const t of numbers) {
      const k = Math.round(((m.base - (t.y - t.size * 0.35)) / (m.base - plotTop)) * lines);
      if (!near(t.y - t.size * 0.35, m.base - (k / lines) * (m.base - plotTop)) || t.value !== scaleNumber(k * step, step, language)) {
        fail(`"${t.value}" is not on its line`, visual);
      }
    }
  } else {
    if (m.grid.length) fail("a pictograph or a dot plot has no scale lines", visual);
    if (visual.chart === "pic") plotTop = m.upright.y1 + 4;
  }
  const height = (value) => (value / top) * (m.base - plotTop);

  if (visual.chart === "bar") {
    if (m.bars.length !== values.length) fail(`${m.bars.length} bars for ${values.length} values`, visual);
    m.bars.forEach((bar, i) => {
      if (!near(bar.x + bar.width / 2, m.ticks[i]) || !near(bar.width, slot * 0.7)) fail(`bar ${i + 1} is off its category`, visual);
      if (!near(bar.height, height(values[i])) || !near(bar.y + bar.height, m.base)) fail(`bar ${i + 1} is not ${values[i]} high`, visual);
    });
  } else if (visual.chart === "histogram") {
    if (m.bars.length !== values.length || m.bars.some((bar) => !bar.edged)) fail("a histogram has an edged bar per value", visual);
    m.bars.forEach((bar, i) => {
      if (!near(bar.x, m.ticks[i]) || !near(bar.x + bar.width, m.ticks[i + 1])) fail(`bar ${i + 1} does not span its edges`, visual);
      if (!near(bar.height, height(values[i]))) fail(`bar ${i + 1} is not ${values[i]} high`, visual);
    });
  } else if (visual.chart === "line") {
    if (m.dots.length !== values.length || m.polyline.length !== values.length) fail("a line has a point per value", visual);
    m.dots.forEach((dot, i) => {
      if (!near(dot.cx, m.ticks[i]) || !near(m.base - dot.cy, height(values[i]))) fail(`point ${i + 1} is not at ${values[i]}`, visual);
      if (!near(m.polyline[i][0], dot.cx) || !near(m.polyline[i][1], dot.cy)) fail(`the line misses point ${i + 1}`, visual);
    });
  } else {
    // A picture or a dot per scaleY, stacked from the axis up in equal tiles.
    const marks = visual.chart === "pic"
      // The key's picture stands over the plot, beside the scale's name.
      ? m.pictures.filter((p) => p.y + p.size / 2 > plotTop - 1).map((p) => ({ x: p.x + p.size / 2, y: p.y + p.size / 2 }))
      : m.dots.map((d) => ({ x: d.cx, y: d.cy }));
    const mark = marks;
    const columns = values.map((_, i) => mark.filter((p) => near(p.x, m.ticks[i], 1e-3)).map((p) => p.y).sort((a, b) => b - a));
    const placed = columns.reduce((sum, column) => sum + column.length, 0);
    if (placed !== mark.length) fail("a picture or dot stands off every category", visual);
    const tile = (m.base - (visual.chart === "pic" ? plotTop : NaN)) / lines;
    columns.forEach((column, i) => {
      if (column.length !== Math.round(values[i] / step)) fail(`column ${i + 1} has ${column.length}, not ${values[i] / step}`, visual);
      const each = column.length > 1 ? column[0] - column[1] : 2 * (m.base - column[0]);
      column.forEach((y, j) => {
        if (!near(m.base - y, (j + 0.5) * each, 1e-3)) fail(`column ${i + 1} is not stacked from the axis`, visual);
        if (visual.chart === "pic" && !near(each, tile, 1e-3)) fail(`column ${i + 1} is not on the plot's tiles`, visual);
      });
    });
  }

  // The categories' names: every labelInterval-th and the last, under their ticks.
  const named = namedCategories(n, visual.labelInterval);
  // Under the axis, centred: the scale's numbers stand right-aligned beside it, its 0 a little below.
  const names = m.texts.filter((t) => t.y > m.base && t.weight === "400" && t.anchor === "middle").sort((a, b) => a.x - b.x);
  if (names.length !== named.length) fail(`${names.length} names for ${named.length} named categories`, visual);
  names.forEach((t, k) => {
    if (!near(t.x, m.ticks[named[k]]) || t.value !== numericLabel(visual.categories[named[k]], language)) fail(`"${t.value}" is not under its tick`, visual);
  });

  // In words: the chart, and each category with its value.
  const label = ariaLabel(svg);
  if (!label.includes(wordsIn(language, `session.board_plot_${visual.chart}`))) fail("the description does not say the chart", visual);
  values.forEach((value, i) => {
    const said = numericLabel(Number(value.toFixed(Math.min(4, (String(value).split(".")[1] ?? "").length))), language);
    if (!label.includes(`: ${said}`)) fail(`the description does not say value ${i + 1}`, visual);
  });
  return m;
}

test("plots: marks measure their values on the scale, a tile per picture or dot, every n-th category named under its tick", () => {
  const r = random(803);
  let cases = 0;
  for (const chart of ["bar", "line", "pic", "histogram", "dotplot"]) {
    for (let i = 0; i < 800; i++, cases++) checkPlot(plotCase(r, chart), r.pick(LANGUAGES));
  }
  assert.equal(cases, 4000);
  // The edges of the contract: 21 dots of numbers, 8 long names, and a plot of zeros.
  for (const language of LANGUAGES) {
    checkPlot({ kind: "plot", chart: "dotplot", categories: Array.from({ length: 21 }, (_, i) => String(i)), values: Array(21).fill(10) }, language);
    checkPlot({ kind: "plot", chart: "bar", categories: Array.from({ length: 8 }, (_, i) => `categoría ${i + 1}a`), values: [1, 2, 3, 4, 5, 6, 7, 8], xLabel: "x".repeat(32), yLabel: "y".repeat(32) }, language);
    checkPlot({ kind: "plot", chart: "line", categories: ["a", "b"], values: [0, 0] }, language);
  }
});

test("numbers of a dot plot stay readable under 21 columns", () => {
  const visual = { kind: "plot", chart: "dotplot", categories: Array.from({ length: 21 }, (_, i) => String(i)), values: Array(21).fill(1) };
  const sizes = measured(renderVisual(visual, undefined, "es")).texts.map((t) => t.size);
  assert.ok(Math.min(...sizes) >= 14, String(sizes));
});

test("a bar plot and today's bar_chart show the same values for the same bars", () => {
  const r = random(805);
  for (let i = 0; i < 2000; i++) {
    const chart = drawings.bar_chart(r);
    delete chart.title;
    const language = r.pick(LANGUAGES);
    const plot = { kind: "plot", chart: "bar", categories: chart.bars.map((b) => b.label), values: chart.bars.map((b) => b.value) };

    // bar_chart writes each value over its bar and its label under it.
    const written = texts(renderVisual(chart, undefined, language));
    const shownByChart = written.filter((_, k) => k % 2 === 0).map((t) => number(t.value, language));
    const namesByChart = written.filter((_, k) => k % 2 === 1).map((t) => t.value);

    // The plot shows each value as its bar's height read against the scale.
    const m = measured(renderVisual(plot, undefined, language));
    const topLine = Math.min(...m.grid);
    const topWritten = m.texts.filter((t) => t.anchor === "end").at(-1).value;
    assert.ok(!topWritten.startsWith("≈"), topWritten);
    const scaleTop = number(topWritten, language);
    const shownByPlot = m.bars.map((bar) => (bar.height / (m.base - topLine)) * scaleTop);
    const namesByPlot = m.texts.filter((t) => t.y > m.base && t.anchor === "middle").sort((a, b) => a.x - b.x).map((t) => t.value);

    assert.deepEqual(namesByPlot, namesByChart, JSON.stringify(chart));
    shownByPlot.forEach((value, k) => {
      if (!near(value, shownByChart[k], scaleTop * 1e-9 + 1e-9)) fail(`bar ${k + 1}: the plot shows ${value}, bar_chart ${shownByChart[k]}`, chart);
    });
  }
});

test("a plot that is not drawable is refused by the screen too, never drawn wrong", () => {
  assert.throws(() => renderVisual({ kind: "plot", chart: "bar", categories: ["a", "b"], values: [1] }), /one value per category/);
  assert.throws(() => renderVisual({ kind: "plot", chart: "histogram", categories: ["0", "10"], values: [1, 2] }), /one value per category/);
  assert.throws(() => renderVisual({ kind: "plot", chart: "pic", categories: ["a"], values: [1], picture: "🐙" }), /picture/);
  assert.ok(W === 800 && H === 480);
});
