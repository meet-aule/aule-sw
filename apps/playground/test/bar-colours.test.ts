// The colour each bar is painted in, by its name: held, with the tutor's own
// (apps/agent/tests/test_colours.py), to contracts/visuals/bar-colours.json.
// Every chart and name here is invented.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { Visual } from "../web/src/board-types.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { barColours, NAMED, PAGE, WORDS } from "../web/src/visuals/bar-colours.ts";

type Table = { page: string[]; named: string[]; words: Record<string, string[]>; cases: { names: string[]; beside?: string[]; colours: string[] }[] };
const table: Table = JSON.parse(readFileSync(new URL("../../../contracts/visuals/bar-colours.json", import.meta.url), "utf8"));

/** What each bar and each square of the legend is painted in, in the order drawn. */
const painted = (visual: Visual) => [...renderVisual(visual).matchAll(/<rect x=[^>]*?\/>/g)]
  .map(([rect]) => /data-tone="(\d+)"/.exec(rect)?.[1])
  .map((tone) => (tone ? [...PAGE, ...NAMED][Number(tone) - 1] : "none"));

test("each bar has the colour of the table both sides are held to", () => {
  assert.deepEqual([[...PAGE], [...NAMED]], [table.page, table.named]);
  assert.deepEqual(WORDS, table.words);
  for (const { names, beside, colours } of table.cases) assert.deepEqual(barColours(names, beside), colours, names.join(", "));
});

test("a group named after a colour is painted in it, in the legend and over every name, upright or lying down", () => {
  const chart = (series: [string, string], label: string): Visual => ({
    kind: "bar_chart", series, bars: [{ label, values: [6, 8] }, { label: `${label} 2`, values: [5, 9] }, { label: `${label} 3`, values: [7, 4] }],
  });
  for (const label of ["Día", "m".repeat(14)]) {
    assert.deepEqual(painted(chart(["Equipo Azul", "Equipo Verde"], label)), Array(4).fill(["blue", "green"]).flat(), label);
    assert.deepEqual(painted(chart(["Equipo Verde", "Equipo Azul"], label)), Array(4).fill(["green", "blue"]).flat(), label);
  }
  // On the device, which has no colours, the first is still ink and the second grey, but for a name that says which.
  for (const [first, second, inks] of [
    ["Azul", "Verde", ["#111", "#8a8a8a"]], ["Rojo", "Negro", ["#8a8a8a", "#111"]], ["Gris", "Rojo", ["#8a8a8a", "#111"]], ["Blanco", "Negro", ["none", "#111"]], ["Rojo", "Blanco", ["#111", "none"]],
  ] as const) {
    const fills = [...renderVisual(chart([`Equipo ${first}`, `Equipo ${second}`], "Día")).matchAll(/<rect x=[^>]*?fill="([^"]+)" [^>]*data-tone/g)].map(([, fill]) => fill);
    assert.deepEqual(fills, Array(4).fill(inks).flat(), `${first}, ${second}`);
  }
});

test("every drawing that tells named bars apart goes by their names", () => {
  const names = ["Rojo", "Azul", "Naranja", "Uva"], colours = ["red", "blue", "orange", "green"];
  const values = [3, 5, 2, 4];
  const bars = names.map((label, i) => ({ label, value: values[i] }));
  assert.deepEqual(painted({ kind: "bar_chart", bars }), colours);
  assert.deepEqual(painted({ kind: "plot", chart: "bar", categories: names, values }), colours);
  assert.deepEqual(painted({ kind: "bar_model", model: "part_whole", bars, relationLabel: "14" }), colours);
  assert.deepEqual(painted({ kind: "bar_model", model: "comparison", bars: [{ label: "Cinta verde", value: 3 }, { label: "Cinta azul", value: 5 }], relationLabel: "?" }), ["green", "blue"]);
});

test("a bar none of the page's colours is left for is grey, and the next stays in the drawing's own ink", () => {
  const names = ["Ninguno", "Otro", ...["Azul", "Verde", "Naranja", "Rosado"]];
  const svg = renderVisual({ kind: "bar_chart", bars: names.map((label, i) => ({ label, value: i + 1 })) });
  const looks = [...svg.matchAll(/<rect x=[^>]*?fill="([^"]+)" stroke="#111" stroke-width="2"( data-tone="\d+")?\/>/g)].map(([, fill, tone]) => `${fill}${tone ?? ""}`);
  assert.deepEqual(looks, ['#8a8a8a data-tone="11"', "#111", ...[2, 3, 1, 4].map((tone) => `#111 data-tone="${tone}"`)]);
});

test("a white bar is an empty one with its line around it, in a plot too", () => {
  for (const visual of [
    { kind: "bar_chart", bars: [{ label: "Blanco", value: 3 }, { label: "Negro", value: 5 }] },
    { kind: "plot", chart: "bar", categories: ["Blanco", "Negro"], values: [3, 5] },
  ] satisfies Visual[]) {
    assert.deepEqual(painted(visual), ["white", "black"]);
    assert.match(renderVisual(visual), /<rect x=[^>]*fill="none" stroke="#111" stroke-width="2" data-tone="10"\/>/);
  }
});

test("the page has a fill, a tint and a dark line for every colour, and tells the red and the yellow from those near them (D93)", () => {
  const read = (path: string) => readFileSync(new URL(`../web/src/${path}`, import.meta.url), "utf8");
  const theme = read("Theme.module.css"), rules = read("screens/LiveSession/Notebook.module.css");
  const value = (token: string) => new RegExp(`--tone-${token}: (#[0-9a-f]{6});`).exec(theme)?.[1] ?? assert.fail(token);
  [...PAGE, ...NAMED].forEach((colour, i) => {
    assert.ok(rules.includes(`[data-tone="${i + 1}"] { --mark: var(--tone-${colour}); --mark-tint: var(--tone-${colour}-tint); --mark-outline: var(--tone-${colour}-outline); }`), colour);
    value(colour); value(`${colour}-tint`);
    assert.ok(1.05 / (luminance(value(`${colour}-outline`)) + 0.05) >= 4, `${colour}: its line on white`);
  });
  for (const part of ["", "-outline"]) for (const [one, other] of [["red", "orange"], ["red", "pink"], ["yellow", "orange"]]) {
    const [a, b] = [value(one + part), value(other + part)];
    for (const seen of [EVERY, ...NO_RED_OR_GREEN]) assert.ok(apart(a, b, seen) >= 8, `${one} and ${other}${part}: ${apart(a, b, seen)}`);
  }
  // The copper of the drawing's ink (Notebook.module.css) and of its axis.
  assert.match(rules, /\[fill="#111"\] \{ fill: #a45237; \}/);
  for (const seen of [EVERY, ...NO_RED_OR_GREEN]) assert.ok(apart(value("red"), "#a45237", seen) >= 7, `red and copper: ${apart(value("red"), "#a45237", seen)}`);
});

// How far apart two colours are seen, in OKLab × 100, by everyone and by who has
// no red or no green cones (Machado and others, 2009, at their full severity).
type Seen = readonly (readonly [number, number, number])[];
const EVERY: Seen = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const NO_RED_OR_GREEN: readonly Seen[] = [
  [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
];
const linear = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const dot = (row: readonly number[], with_: readonly number[]) => row.reduce((sum, each, i) => sum + each * with_[i], 0);
const luminance = (hex: string) => dot([0.2126, 0.7152, 0.0722], linear(hex));

function apart(one: string, other: string, seen: Seen) {
  const lab = (hex: string) => {
    const light = seen.map((row) => Math.min(1, Math.max(0, dot(row, linear(hex)))));
    const cones = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]].map((row) => Math.cbrt(dot(row, light)));
    return [[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]].map((row) => dot(row, cones));
  };
  const [a, b] = [lab(one), lab(other)];
  return 100 * Math.hypot(...a.map((each, i) => each - b[i]));
}
