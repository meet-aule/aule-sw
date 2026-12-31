// Setting a plot's values on the board in a real browser, on a board 360 CSS
// pixels wide as on a phone: a bar tapped and dragged along its own column,
// bars moved with the keys and the buttons under the board, a pictograph's
// column tapped and emptied, each sent with «Listo». The page's own modules
// (board-answer.ts, its widgets and the renderer) are served to a bare page,
// their types stripped, as test/browser/board-answers.spec.ts serves them;
// test/plot-values.test.ts covers the rest. Once, in Chromium. The plots are
// invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const REVISION = "3c9e5b1a-7d2f-4e8a-b6c0-1f2e3d4c5b6a";
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body { margin: 0 } #board-drawing { width: 360px } svg { display: block; width: 100%; height: auto }
.choices-options { display: flex; flex-wrap: wrap; gap: 10px } .choice-option { min-height: 56px; padding: 10px 20px; font: 600 20px/1.25 sans-serif }
.ink-button { min-height: 56px }</style>
<div id="board-drawing"></div>
<script type="module">
import { renderVisual } from "./visuals.ts";
import { BoardAnswers } from "./board-answer.ts";
import { plotLayout } from "./visuals/plot.ts";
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
  window.visual = visual;
};
// Where a point of the plot (category i, at value, or at the tile from the axis) is on the screen.
window.screenAt = (i, value, tile) => {
  const visual = window.visual;
  const layout = plotLayout(visual, { top: visual.title ? 58 : 20, language: "es" });
  const x = layout.at(i) + (visual.chart === "histogram" ? layout.slot / 2 : 0);
  const y = tile === undefined ? layout.y(value) : layout.base - (tile + 0.5) * layout.tile;
  const m = document.querySelector("svg").getScreenCTM();
  return { x: m.a * x + m.e, y: m.d * y + m.f };
};
window.ready = true;
</script>`;

const BARS = {
  kind: "plot", title: "Libros leídos", chart: "bar", categories: ["Lun", "Mar", "Mié"], values: [0, 0, 0],
  maxY: 8, scaleY: 2, xLabel: "Día", yLabel: "Libros", respond: { mode: "values" },
};

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");

test.beforeEach(async ({ page }) => {
  await page.route(`${HOST}**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "index.html") return route.fulfill({ contentType: "text/html", body: HARNESS });
    if (!/^[\w/-]+\.ts$/.test(path)) return route.fulfill({ status: 404, body: "" });
    const code = stripTypeScriptTypes(await readFile(new URL(path, src), "utf8"));
    return route.fulfill({ contentType: "text/javascript", body: code });
  });
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`${HOST}index.html`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
});

// What the harness puts on the page's window.
type Harness = {
  mount(visual: object): void;
  answers: { response(): { state: unknown } | null };
  sent: { state: unknown }[];
  screenAt(i: number, value: number, tile?: number): { x: number; y: number };
};
const mount = (page: Page, visual: object) => page.evaluate((v) => (window as unknown as Harness).mount(v), visual);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).answers.response()?.state ?? null);
const sent = (page: Page) => page.evaluate(() => (window as unknown as Harness).sent);
const at = (page: Page, i: number, value: number, tile?: number) =>
  page.evaluate(([i, v, t]) => (window as unknown as Harness).screenAt(i, v, t ?? undefined), [i, value, tile ?? null] as const);

test("a bar is tapped to a height, dragged along its own column and sent", async ({ page }) => {
  await mount(page, BARS);
  // The plot is one band for a finger, and every button under it is one too.
  const band = await page.locator(".board-answer-plot .board-hit").boundingBox();
  expect(Math.min(band!.width, band!.height)).toBeGreaterThanOrEqual(44);
  for (const button of await page.locator("#board-drawing button").all()) {
    const box = await button.boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  }
  expect(await state(page)).toBeNull();

  const start = await at(page, 1, 4);
  await page.mouse.click(start.x, start.y);
  expect(await state(page)).toEqual({ values: [0, 4, 0] });
  // Up and across onto the next bar, and off the top: the same bar, at the top.
  const from = await at(page, 1, 4), over = await at(page, 2, 9);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(over.x, over.y - 60, { steps: 8 });
  await page.mouse.up();
  expect(await state(page)).toEqual({ values: [0, 8, 0] });

  const done = page.getByRole("button", { name: "Listo" });
  await done.click();
  expect(await sent(page)).toEqual([{ revision: REVISION, kind: "plot", mode: "values", state: { values: [0, 8, 0] }, submitted: true }]);
  await expect(done).toBeDisabled();
});

test("the keys and the buttons under the board set the bars, and Enter sends", async ({ page }) => {
  await mount(page, BARS);
  await page.getByRole("slider").first().focus();
  for (const key of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowRight", "End", "PageDown", "ArrowRight", "ArrowUp"]) await page.keyboard.press(key);
  expect(await state(page)).toEqual({ values: [3, 6, 1] });
  await expect(page.getByRole("slider").nth(2)).toBeFocused();
  await expect(page.getByRole("slider").nth(2)).toHaveAttribute("aria-valuetext", "Mié: 1");
  await page.getByRole("button", { name: "Subir" }).click();
  await page.getByRole("button", { name: "Anterior" }).click();
  await page.getByRole("button", { name: "Bajar" }).click();
  expect(await state(page)).toEqual({ values: [3, 5, 2] });
  await page.getByRole("slider").nth(1).focus();
  await page.keyboard.press("Enter");
  expect((await sent(page)).map((answer) => answer.state)).toEqual([{ values: [3, 5, 2] }]);
});

test.describe("by touch", () => {
  test.use({ hasTouch: true });

  test("a pictograph's column grows to the picture tapped and empties under its axis", async ({ page }) => {
    await mount(page, { ...BARS, chart: "pic", picture: "🍎" });
    const third = await at(page, 0, 0, 2);
    await page.touchscreen.tap(third.x, third.y);
    expect(await state(page)).toEqual({ values: [6, 0, 0] });
    // Just under the axis: a tenth of a tile below it.
    const under = await at(page, 0, 0, -0.6);
    await page.touchscreen.tap(under.x, under.y);
    expect(await state(page)).toEqual({ values: [0, 0, 0] });
    await page.touchscreen.tap(third.x, third.y);
    await page.getByRole("button", { name: "Listo" }).tap();
    // The columns take the touch itself; a button takes the click the browser makes of it, which can come after.
    await expect.poll(async () => (await sent(page)).length, "answers after «Listo»").toBeGreaterThan(0);
    expect((await sent(page)).map((answer) => answer.state)).toEqual([{ values: [6, 0, 0] }]);
  });
});
