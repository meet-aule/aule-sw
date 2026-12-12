// The measure-and-label drawings in a real browser, at a phone's width: a ruler
// dragged and turned over a polygon, a protractor's arm swung to an angle it
// then writes, its centre on the polygon's corner, a definition opened with a
// tap, and a picture labelled and a group answered, then sent with «Listo».
// The page's own modules are served to a bare page, their types stripped, as
// board-answers.spec.ts serves them. Once, in Chromium. The drawings are invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body { margin: 0 } #board-drawing { width: 360px } svg { display: block; width: 100%; height: auto }
[data-collapsed="true"] { display: none }</style>
<div id="board-drawing"></div>
<script type="module">
import { renderVisual } from "./visuals.ts";
import { mountControls } from "./visuals/tools.ts";
import { protractorPlace, rulerPlace } from "./visuals/measurer.ts";
import { polygonLayout } from "./visuals/polygon.ts";
import { boardTop } from "./visuals/index.ts";
import { BoardAnswers } from "./board-answer.ts";
import { wordsIn } from "./i18n.ts";
window.sent = [];
window.asked = [];
window.mount = (visual) => {
  const element = document.getElementById("board-drawing");
  const answers = new BoardAnswers({
    enabled: () => true, interactive: () => true, language: () => "es",
    say: (key, values) => wordsIn("es", key, values),
    revision: () => "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f",
    send: async (answer) => { window.sent.push(answer); return { accepted: true, open: true }; },
  });
  answers.drawn(visual);
  element.innerHTML = renderVisual(visual, undefined, "es");
  mountControls(element.querySelector("svg"), visual, { language: "es", ask: (question) => window.asked.push(question) });
  answers.shown(element, visual, true);
  window.answers = answers;
};
// A point of the drawing on the screen, through the SVG's own transform.
window.screenAt = (x, y) => {
  const m = document.querySelector("svg").getScreenCTM();
  return { x: m.a * x + m.e, y: m.d * y + m.f };
};
const frameOf = (visual) => ({ top: boardTop(visual, "es"), language: "es" });
window.place = (visual) => ({ ruler: rulerPlace(visual, frameOf(visual)), protractor: protractorPlace(visual, frameOf(visual)) });
window.corners = (visual) => polygonLayout(visual, frameOf(visual)).at;
window.mark = (i) => {
  const line = document.querySelector('[data-tool="ruler"] line[data-mark="' + i + '"]');
  return { x: +line.getAttribute("x1"), y: +line.getAttribute("y1") };
};
window.ready = true;
</script>`;

const TRIANGLE = { kind: "polygon", points: [[0, 0], [6, 0], [2, 4]], unit: "cm", labels: ["?", "", ""], ruler: { length: 7, unit: "cm" }, protractor: { corner: 2 } };
const CLOCK = { kind: "clock", hour: 2, protractor: {} };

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

type Point = { x: number; y: number };
type Harness = {
  mount(visual: object): void;
  answers: { response(): { state: unknown } | null };
  sent: { state: unknown }[];
  asked: string[];
  screenAt(x: number, y: number): Point;
  place(visual: object): { ruler: Point & { angle: number; unit: number }; protractor: Point & { angle: number; side: number; radius: number } };
  corners(visual: object): Point[];
  mark(i: number): Point;
};
const on = (page: Page) => ({
  mount: (visual: object) => page.evaluate((v) => (window as unknown as Harness).mount(v), visual),
  screenAt: (p: Point) => page.evaluate((q) => (window as unknown as Harness).screenAt(q.x, q.y), p),
  mark: (i: number) => page.evaluate((n) => (window as unknown as Harness).mark(n), i),
  place: (visual: object) => page.evaluate((v) => (window as unknown as Harness).place(v), visual),
  corners: (visual: object) => page.evaluate((v) => (window as unknown as Harness).corners(v), visual),
  state: () => page.evaluate(() => (window as unknown as Harness).answers.response()?.state ?? null),
  sent: () => page.evaluate(() => (window as unknown as Harness).sent),
  asked: () => page.evaluate(() => (window as unknown as Harness).asked),
});

async function drag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

test("a ruler lies on the polygon's side, 0 on its corner, and is dragged and turned by a finger's grips", async ({ page }) => {
  const h = on(page);
  await h.mount(TRIANGLE);
  const [a, b] = await h.corners(TRIANGLE);
  const zero = await h.mark(0);
  expect(zero.x).toBeCloseTo(a.x, 1);
  expect(zero.y).toBeCloseTo(a.y, 1);
  // The base is 6 cm: the 6 cm mark is on its far corner.
  const six = await h.mark(60);
  expect(six.x).toBeCloseTo(b.x, 1);
  expect(six.y).toBeCloseTo(b.y, 1);

  // A finger's band: at least 44 CSS pixels across, on a 360-pixel board.
  for (const grip of await page.locator('[data-tool="ruler"] [data-grip="turn"]').all()) {
    expect((await grip.boundingBox())?.width).toBeGreaterThanOrEqual(44);
  }
  // Dragged by its body: its 0 moves as far as the finger, in the drawing's units.
  const place = (await h.place(TRIANGLE)).ruler;
  const body = await h.screenAt({ x: place.x + 3 * place.unit, y: place.y - 28 });
  await drag(page, body, { x: body.x - 40, y: body.y - 30 });
  const moved = await h.mark(0);
  const scale = 800 / 360;
  expect(moved.x - zero.x).toBeCloseTo(-40 * scale, 0);
  expect(moved.y - zero.y).toBeCloseTo(-30 * scale, 0);

  // Turned by the grip at its far end, about its 0: a quarter of the way round a right angle.
  const end = await page.evaluate(() => {
    const grip = document.querySelector('[data-tool="ruler"] [data-grip="turn"]');
    return { x: Number(grip?.getAttribute("cx")), y: Number(grip?.getAttribute("cy")) };
  });
  const pivot = await h.mark(0);
  const turn = -Math.PI / 6;
  const to = {
    x: pivot.x + (end.x - pivot.x) * Math.cos(turn) - (end.y - pivot.y) * Math.sin(turn),
    y: pivot.y + (end.x - pivot.x) * Math.sin(turn) + (end.y - pivot.y) * Math.cos(turn),
  };
  await drag(page, await h.screenAt(end), await h.screenAt(to));
  const one = await h.mark(10), still = await h.mark(0);
  expect(still.x).toBeCloseTo(pivot.x, 0);
  expect((Math.atan2(one.y - still.y, one.x - still.x) * 180) / Math.PI).toBeCloseTo(-30, 0);
  await expect(page.locator('[data-tool="ruler"]')).toHaveAttribute("aria-label", /girada 30°$/);
});

test("a protractor sits on the polygon's corner, and its arm swung to a side writes the angle", async ({ page }) => {
  const h = on(page);
  await h.mount(TRIANGLE);
  const corners = await h.corners(TRIANGLE);
  const place = (await h.place(TRIANGLE)).protractor;
  expect(place.x).toBeCloseTo(corners[1].x, 6);
  expect(place.y).toBeCloseTo(corners[1].y, 6);

  await h.mount(CLOCK);
  const clock = (await h.place(CLOCK)).protractor;
  const arm = page.getByRole("slider", { name: /Brazo del transportador/ });
  await expect(arm).toHaveAttribute("aria-valuenow", "0");
  const tip = await h.screenAt({ x: clock.x + clock.radius + 16, y: clock.y });
  expect((await page.locator('.board-arm [data-grip="arm"]').boundingBox())?.width).toBeGreaterThanOrEqual(44);
  // Swung up and round to 60°, anticlockwise from its 0 on the clock.
  const sixty = { x: clock.x + Math.cos(-Math.PI / 3) * clock.radius, y: clock.y + Math.sin(-Math.PI / 3) * clock.radius };
  await drag(page, tip, await h.screenAt(sixty));
  await expect(arm).toHaveAttribute("aria-valuenow", "60");
  await expect(page.locator(".board-arm [data-readout]")).toHaveText("60°");
  await arm.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".board-arm [data-readout]")).toHaveText("61°");
});

test("a definition's meaning opens with a tap and asks Aule to read it", async ({ page }) => {
  const h = on(page);
  await h.mount({ kind: "definition", prompt: "vértice", lines: ["Donde se juntan dos lados."] });
  const meaning = page.locator("[data-reveal]");
  await expect(meaning).toBeHidden();
  await page.getByRole("button", { name: "vértice" }).click();
  await expect(meaning).toBeVisible();
  expect(await h.asked()).toEqual(["¿Qué significa «vértice»?"]);
});

test("a picture's marker is tapped, named and sent; a group's questions are answered and sent together", async ({ page }) => {
  const picture = {
    kind: "label_image",
    shapes: [{ shape: "ellipse", points: [[15, 15], [85, 85]] }, { shape: "line", points: [[50, 50], [85, 50]] }],
    markers: [{ x: 50, y: 50, label: "el centro" }, { x: 70, y: 50, label: "la línea al borde" }],
    choices: ["centro", "radio", "diámetro"],
    respond: { mode: "label" },
  };
  const h = on(page);
  await h.mount(picture);
  await page.locator('[data-marker-target="1"]').click();
  await page.getByRole("button", { name: "radio" }).click();
  await page.locator('[data-marker-target="0"]').focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  expect(await h.state()).toEqual({ labels: [[0], [1]] });
  await page.getByRole("button", { name: "Listo" }).click();
  expect((await h.sent())[0]).toMatchObject({ kind: "label_image", mode: "label", state: { labels: [[0], [1]] }, submitted: true });

  await h.mount({
    kind: "graded_group",
    questions: [{ text: "¿2 + 2?", options: ["3", "4"] }, { text: "¿3 × 3?", options: ["6", "9"] }],
    respond: { mode: "choice" },
  });
  await page.getByRole("radio", { name: "B. 4" }).click();
  await page.getByRole("radio", { name: "B. 9" }).click();
  await page.getByRole("button", { name: "Listo" }).click();
  expect((await h.sent())[1]).toMatchObject({ kind: "graded_group", mode: "choice", state: { picks: [1, 1] }, submitted: true });
});
