// Drawing a graph on a coordinate plane in a real browser: every graph type
// of Perseus's interactive graph put down by tapping the grid and sent with
// «Listo», a point dragged, the keyboard alone, an exponential's asymptote,
// and the places the graph does not let a point go. The page's own modules
// are served to a bare page, their types stripped, as board-answers.spec.ts
// does. Once, in Chromium, as wide as the board is on a 360 px phone (326 CSS
// px, PHONE_SCALE in visuals/design.ts). The drawings are invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const REVISION = "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f";
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body { margin: 0 } #board-drawing { width: 326px } svg { display: block; width: 100%; height: auto }</style>
<div id="board-drawing"></div>
<script type="module">
import { renderVisual } from "./visuals.ts";
import { BoardAnswers } from "./board-answer.ts";
import { planeGeometry, REACH } from "./widgets/coordinate-plane-graph.ts";
import { wordsIn } from "./i18n.ts";
window.sent = [];
window.mount = (visual) => {
  const element = document.getElementById("board-drawing");
  const answers = new BoardAnswers({
    enabled: () => true, interactive: () => true, language: () => "es",
    say: (key, values) => wordsIn("es", key, values),
    revision: () => "${REVISION}",
    send: async (answer) => { window.sent.push(answer); return { accepted: true, open: true }; },
  });
  answers.drawn(visual);
  element.innerHTML = renderVisual(visual, undefined, "es");
  answers.shown(element, visual, true);
  window.answers = answers;
};
// Where a place of the plane is on the screen, through the SVG's own transform.
window.screenAt = (visual, [x, y]) => {
  const svg = document.querySelector("#board-drawing svg");
  const g = planeGeometry(visual, svg, "es");
  const m = svg.getScreenCTM();
  return { x: m.a * g.x(x) + m.e, y: m.d * g.y(y) + m.f };
};
window.reach = () => REACH * document.querySelector("#board-drawing svg").getScreenCTM().a;
window.ready = true;
</script>`;

type Point = [number, number];
type Harness = {
  mount(visual: object): void;
  answers: { response(): { state: unknown } | null };
  sent: { kind: string; mode: string; state: unknown; submitted: boolean }[];
  screenAt(visual: object, p: Point): { x: number; y: number };
  reach(): number;
};
const harness = (page: Page) => page.evaluate.bind(page);
const mount = (page: Page, visual: object) => harness(page)((v) => (window as unknown as Harness).mount(v), visual);
const state = (page: Page) => harness(page)(() => (window as unknown as Harness).answers.response()?.state ?? null);
const sent = (page: Page) => harness(page)(() => (window as unknown as Harness).sent);
const at = (page: Page, visual: object, p: Point) =>
  harness(page)(([v, q]) => (window as unknown as Harness).screenAt(v, q as Point), [visual, p] as const);
async function tap(page: Page, visual: object, p: Point) {
  const { x, y } = await at(page, visual, p);
  await page.mouse.click(x, y);
}

const FOUR = { range: [[-5, 5], [-5, 5]] };
const plane = (mode: string, more: object = {}, settings: object = FOUR) =>
  ({ kind: "coordinate_plane", plane: settings, figures: [], respond: { mode, ...more } });

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");

test.beforeEach(async ({ page }) => {
  await page.route(`${HOST}**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "index.html") return route.fulfill({ contentType: "text/html", body: HARNESS });
    if (!/^[\w/-]+\.ts$/.test(path)) return route.fulfill({ status: 404, body: "" });
    const code = stripTypeScriptTypes(await readFile(new URL(path, src), "utf8"));
    return route.fulfill({ contentType: "text/javascript", body: code });
  });
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto(`${HOST}index.html`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
});

// Each graph: the points tapped, in its order, and the state they make.
const GRAPHS: [string, object, Point[], object][] = [
  ["point", { count: 2 }, [[2, 3], [-1, 4]], { coords: [[2, 3], [-1, 4]] }],
  ["segment", { count: 2 }, [[0, 0], [2, 2], [-3, 1], [-1, -4]], { coords: [[0, 0], [2, 2], [-3, 1], [-1, -4]] }],
  ["linear", {}, [[0, 1], [2, 3]], { coords: [[0, 1], [2, 3]] }],
  ["linear_system", {}, [[0, 0], [1, 1], [0, 2], [2, 0]], { coords: [[0, 0], [1, 1], [0, 2], [2, 0]] }],
  ["ray", {}, [[1, 1], [3, 3]], { coords: [[1, 1], [3, 3]] }],
  ["vector", {}, [[0, 0], [3, 4]], { coords: [[0, 0], [3, 4]] }],
  ["circle", {}, [[1, 1], [4, 1]], { coords: [[1, 1], [4, 1]] }],
  ["polygon", { count: 4, showSides: true, showAngles: true }, [[-2, -1], [2, -1], [2, 1], [-2, 1]], { coords: [[-2, -1], [2, -1], [2, 1], [-2, 1]] }],
  ["angle", { showAngles: true }, [[4, 0], [0, 0], [0, 4]], { coords: [[4, 0], [0, 0], [0, 4]] }],
  ["quadratic", {}, [[-1, -2], [0, -3], [1, -2]], { coords: [[-1, -2], [0, -3], [1, -2]] }],
  ["sinusoid", {}, [[0, 0], [1, 2]], { coords: [[0, 0], [1, 2]] }],
  ["tangent", {}, [[0, 0], [1, 1]], { coords: [[0, 0], [1, 1]] }],
  ["exponential", {}, [[0, 1], [1, 2]], { coords: [[0, 1], [1, 2]], asymptote: 0 }],
  ["logarithm", {}, [[1, 0], [2, 1]], { coords: [[1, 0], [2, 1]], asymptote: 0 }],
  ["absolute_value", {}, [[1, 1], [3, 3]], { coords: [[1, 1], [3, 3]] }],
];

test("every graph is put down by tapping the grid and sent with «Listo»", async ({ page }) => {
  for (const [mode, more, taps, expected] of GRAPHS) {
    const visual = plane(mode, more);
    await mount(page, visual);
    expect(await state(page), mode).toBeNull();
    for (const p of taps) await tap(page, visual, p);
    expect(await state(page), mode).toEqual(expected);
    // The graph is drawn, and each point is a ring the student can reach.
    const layer = page.locator(".board-answer-plane");
    expect(await layer.locator("g[transform^=translate]").count(), mode).toBe(taps.length);
    if (mode !== "point") expect(await layer.locator("line, path").count(), mode).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Listo" }).click();
    expect((await sent(page)).at(-1), mode).toEqual({ revision: REVISION, kind: "coordinate_plane", mode, state: expected, submitted: true });
  }
});

test("a point is dragged on, never onto the other point of its line", async ({ page }) => {
  const visual = plane("linear");
  await mount(page, visual);
  await tap(page, visual, [0, 0]);
  await tap(page, visual, [2, 2]);
  const from = await at(page, visual, [2, 2]), to = await at(page, visual, [4, -3]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Off the grid the drag goes on, and the point stops at the grid's edge.
  await page.mouse.move(to.x, to.y + 300, { steps: 10 });
  await page.mouse.up();
  expect(await state(page)).toEqual({ coords: [[0, 0], [4, -5]] });
  const onto = await at(page, visual, [0, 0]), back = await at(page, visual, [4, -5]);
  await page.mouse.move(back.x, back.y);
  await page.mouse.down();
  await page.mouse.move(onto.x, onto.y, { steps: 6 });
  await page.mouse.up();
  const [first, second] = ((await state(page)) as { coords: Point[] }).coords;
  expect(first).toEqual([0, 0]);
  expect(second).not.toEqual([0, 0]);
  // A finger reaches a point from 22 CSS pixels round it: a 44-pixel target on the smallest phone.
  // Regression: #603, the reach was sized for a board 360 px wide, and was 20 px there.
  expect(await harness(page)(() => (window as unknown as Harness).reach())).toBeGreaterThanOrEqual(22);
  const band = await page.locator(".board-answer-plane .board-hit").boundingBox();
  expect(band?.height).toBeGreaterThanOrEqual(44);
});

test("the keyboard alone puts points down, moves one, takes one away and sends", async ({ page }) => {
  const visual = plane("polygon", {}, { range: [[0, 10], [0, 10]] });
  await mount(page, visual);
  const graph = page.getByRole("application");
  await graph.focus();
  // The cursor starts in the middle, at (5, 5).
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  expect(await state(page)).toEqual({ coords: [[5, 5], [7, 5], [7, 7]] });
  await expect(page.locator(".board-answer .sr-only")).toContainText("Sobre el punto 3");
  // Pick the last point up, carry it left, put it back.
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");
  expect(await state(page)).toEqual({ coords: [[5, 5], [7, 5], [6, 7]] });
  await page.keyboard.press("Delete");
  expect(await state(page)).toEqual({ coords: [[5, 5], [7, 5]] });
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  expect((await sent(page)).at(-1)).toMatchObject({ mode: "polygon", state: { coords: [[5, 5], [7, 5], [6, 8]] }, submitted: true });
  // «Quitar el último punto» does what Delete does, by touch.
  await mount(page, visual);
  await tap(page, visual, [1, 1]);
  await tap(page, visual, [3, 1]);
  await page.getByRole("button", { name: "Quitar el último punto" }).click();
  expect(await state(page)).toEqual({ coords: [[1, 1]] });
});

test("an exponential's asymptote is dragged by its handle and never crosses its points", async ({ page }) => {
  const visual = plane("exponential", {}, { range: [[-5, 5], [-5, 10]] });
  await mount(page, visual);
  await tap(page, visual, [0, 3]);
  await tap(page, visual, [1, 5]);
  expect(await state(page)).toEqual({ coords: [[0, 3], [1, 5]], asymptote: 0 });
  const handle = await at(page, visual, [5, 0]), lower = await at(page, visual, [5, 1]);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(lower.x, lower.y, { steps: 4 });
  await page.mouse.up();
  expect(await state(page)).toEqual({ coords: [[0, 3], [1, 5]], asymptote: 1 });
  // Page Up moves it on until the next step would put a point on it.
  await page.getByRole("application").focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("PageUp");
  expect(await state(page)).toEqual({ coords: [[0, 3], [1, 5]], asymptote: 2 });
});

test("a parabola's points keep apart in x, and a single point jumps to where it is tapped", async ({ page }) => {
  const visual = plane("quadratic");
  await mount(page, visual);
  await tap(page, visual, [1, 1]);
  await tap(page, visual, [1, 3]);
  expect(await state(page)).toEqual({ coords: [[1, 1]] });
  const single = plane("point");
  await mount(page, single);
  await tap(page, single, [3, 2]);
  await tap(page, single, [-2, -4]);
  expect(await state(page)).toEqual({ coords: [[-2, -4]] });
});
