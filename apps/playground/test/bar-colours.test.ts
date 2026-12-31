// The colour each bar is painted in, by its name: held, with the tutor's own
// (apps/agent/tests/test_colours.py), to contracts/visuals/bar-colours.json.
// Every chart and name here is invented.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { Visual } from "../web/src/board-types.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { barColours, PAGE, WORDS } from "../web/src/visuals/bar-colours.ts";

type Table = { page: string[]; words: Record<string, string[]>; cases: { names: string[]; beside?: string[]; colours: string[] }[] };
const table: Table = JSON.parse(readFileSync(new URL("../../../contracts/visuals/bar-colours.json", import.meta.url), "utf8"));

/** What each bar and each square of the legend is painted in, in the order drawn. */
const painted = (visual: Visual) => [...renderVisual(visual).matchAll(/<rect x=[^>]*?\/>/g)]
  .map(([rect]) => /data-tone="(\d)"/.exec(rect)?.[1])
  .map((tone) => (tone ? PAGE[Number(tone) - 1] : "none"));

test("each bar has the colour of the table both sides are held to", () => {
  assert.deepEqual([...PAGE], table.page);
  for (const [colour, words] of Object.entries(WORDS)) assert.deepEqual(words, table.words[colour], colour);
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
  // On the device, which has no colours, the first is still ink and the second grey.
  const inks = [...renderVisual(chart(["Equipo Azul", "Equipo Verde"], "Día")).matchAll(/<rect x=[^>]*?fill="(#\w+)" [^>]*data-tone/g)].map(([, fill]) => fill);
  assert.deepEqual(inks, Array(4).fill(["#111", "#8a8a8a"]).flat());
});

test("every drawing that tells named bars apart goes by their names", () => {
  const names = ["Rojo", "Azul", "Naranja", "Uva"], colours = ["green", "blue", "orange", "pink"];
  const values = [3, 5, 2, 4];
  const bars = names.map((label, i) => ({ label, value: values[i] }));
  assert.deepEqual(painted({ kind: "bar_chart", bars }), colours);
  assert.deepEqual(painted({ kind: "plot", chart: "bar", categories: names, values }), colours);
  assert.deepEqual(painted({ kind: "bar_model", model: "part_whole", bars, relationLabel: "14" }), colours);
  assert.deepEqual(painted({ kind: "bar_model", model: "comparison", bars: [{ label: "Cinta verde", value: 3 }, { label: "Cinta azul", value: 5 }], relationLabel: "?" }), ["green", "blue"]);
});

test("a bar no colour of the page is left for stays in the drawing's own ink, or its grey next to another", () => {
  const names = ["Rojo", "Amarillo", ...["Azul", "Verde", "Naranja", "Rosado"]];
  const svg = renderVisual({ kind: "bar_chart", bars: names.map((label, i) => ({ label, value: i + 1 })) });
  const looks = [...svg.matchAll(/<rect x=[^>]*?fill="([^"]+)" stroke="#111" stroke-width="2"( data-tone="\d")?\/>/g)].map(([, fill, tone]) => `${fill}${tone ?? ""}`);
  assert.deepEqual(looks, ["#111", "#8a8a8a", ...[2, 3, 1, 4].map((tone) => `#111 data-tone="${tone}"`)]);
});
