// A graph drawn on a coordinate plane (visuals/plane-graph.ts): each curve goes
// through the points that make it, a point stops only on the plane's snap
// grid, the screen never lets a point make a state the tutor refuses, and the
// student's graph is drawn finite and in the panel's greys. Seeded cases.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fail } from "./support/board-svg.ts";

import { geometry, type Coordinates } from "../web/src/visuals/plane.ts";
import { allowed, angleAt, counts, curveOf, drawGraph, graphRespond, type GraphRespond, MODES, snapped, snapStep } from "../web/src/visuals/plane-graph.ts";
import { random } from "./support/board-cases.ts";

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

test("each graph takes the points Perseus's does", () => {
  const take = (respond: GraphRespond) => counts(graphRespond(respond)!);
  assert.deepEqual(take({ mode: "point" }), { least: 1, most: 1 });
  assert.deepEqual(take({ mode: "point", count: 3 }), { least: 3, most: 3 });
  assert.deepEqual(take({ mode: "point", unlimited: true }), { least: 1, most: 12 });
  assert.deepEqual(take({ mode: "segment", count: 2 }), { least: 4, most: 4 });
  assert.deepEqual(take({ mode: "polygon" }), { least: 3, most: 3 });
  assert.deepEqual(take({ mode: "polygon", unlimited: true }), { least: 3, most: 12 });
  for (const [mode, n] of [["linear", 2], ["linear_system", 4], ["circle", 2], ["angle", 3], ["quadratic", 3], ["exponential", 2]] as const) {
    assert.deepEqual(take({ mode }), { least: n, most: n }, mode);
  }
  assert.equal(graphRespond({ mode: "linear-system" }), null);
  assert.equal(graphRespond({ mode: "choice" }), null);
});

test("a point stops on a multiple of the snap step inside the range, without a float's noise", () => {
  assert.equal(snapped(0.29, 0.1, [0, 1]), 0.3);
  assert.equal(snapped(2.6, 0.5, [0, 10]), 2.5);
  assert.equal(snapped(12, 1, [0, 10]), 10);
  assert.equal(snapped(-3, 2, [-1, 9]), 0);
  assert.equal(snapped(0.74, 0.25, [0.3, 1]), 0.75);
  assert.deepEqual(snapStep({ step: [2, 2] }), [2, 2]);
  assert.deepEqual(snapStep({ step: [2, 2], gridStep: [1, 1] }), [1, 1]);
  assert.deepEqual(snapStep({ gridStep: [1, 1], snapStep: [0.5, 0.5] }), [0.5, 0.5]);
});

test("the screen never lets a point make a graph the tutor would refuse", () => {
  assert.equal(allowed("linear", [[1, 1], [1, 1]], null), false);
  assert.equal(allowed("linear_system", [[0, 0], [1, 1], [2, 2], [2, 2]], null), false);
  assert.equal(allowed("polygon", [[0, 0], [1, 1], [0, 0]], null), false);
  assert.equal(allowed("quadratic", [[1, 1], [2, 2], [1, 3]], null), false);
  assert.equal(allowed("angle", [[1, 1], [1, 1], [3, 0]], null), false);
  assert.equal(allowed("exponential", [[0, 1], [1, 2]], 1), false, "a point on the asymptote");
  assert.equal(allowed("exponential", [[0, 2], [1, -2]], 0), false, "either side of it");
  assert.equal(allowed("logarithm", [[1, 1], [2, 1]], 0), false, "a logarithm's two points at one y");
  assert.equal(allowed("exponential", [[0, 2], [1, 3]], 0), true);
  assert.equal(allowed("point", [[0, 0], [1, 1]], null), true);
});

test("each curve passes through the points that draw it, as kmath's coefficients do", () => {
  const r = random(17);
  let checked = 0;
  while (checked < 3000) {
    const mode = r.pick(["quadratic", "sinusoid", "tangent", "absolute_value", "exponential", "logarithm"] as const);
    const n = mode === "quadratic" ? 3 : 2;
    const points: Coordinates[] = Array.from({ length: n }, () => [r.int(-8, 8), r.int(-8, 8)]);
    const asymptote = mode === "exponential" || mode === "logarithm" ? r.int(-8, 8) : null;
    if (!allowed(mode, points, asymptote)) continue;
    const f = curveOf(mode, points, asymptote);
    if (!f) fail("no curve", { mode, points, asymptote });
    for (const [x, y] of points) {
      // A tangent's second point is a quarter period on, where tan is 1: exactly up to rounding.
      const value = f(x);
      if (!near(value, y) && !(Math.abs(value - y) < 1e-6)) fail(`misses (${x}, ${y}): ${value}`, { mode, points, asymptote });
    }
    checked++;
  }
});

test("an angle is measured between its sides, and up to 360 only when reflex angles are allowed", () => {
  assert.equal(angleAt([1, 0], [0, 0], [0, 1], false), 90);
  assert.equal(angleAt([0, 1], [0, 0], [1, 0], false), 90);
  assert.equal(angleAt([0, 1], [0, 0], [1, 0], true), 270);
  assert.ok(Math.abs(angleAt([1, 0], [0, 0], [1, 1], false) - 45) < 1e-9);
});

test("the student's graph is finite and drawn in the panel's greys, whatever its points", () => {
  const r = random(23);
  const g = geometry({ range: [[-10, 10], [-10, 10]] }, 20);
  for (let i = 0; i < 2000; i++) {
    const mode = r.pick(MODES);
    const respond = graphRespond({ mode, ...(mode === "polygon" ? { showSides: true, showAngles: true } : {}), ...(mode === "angle" ? { showAngles: true } : {}) });
    assert.ok(respond);
    const { most } = counts(respond);
    const points: Coordinates[] = Array.from({ length: r.int(0, most) }, () => [r.int(-10, 10), r.int(-10, 10)]);
    const asymptote = mode === "exponential" || mode === "logarithm" ? r.int(-10, 10) : null;
    if (!allowed(mode, points, asymptote)) continue;
    const svg = drawGraph(g, respond, points, asymptote, "clip", "es");
    if (/NaN|undefined|Infinity/.test(svg)) fail("a number is not finite", { mode, points, asymptote });
    for (const colour of svg.match(/#[0-9a-f]{3,6}\b/gi) ?? []) {
      if (!["#111", "#fff", "#8a8a8a"].includes(colour)) fail(`colour ${colour}`, { mode, points });
    }
  }
});
