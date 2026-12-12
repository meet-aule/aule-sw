// Answering on the board in a real browser: a point dragged along a number
// line and moved with the keys, and an exercise's options tapped, then sent
// with «Listo». The page's own modules (board-answer.ts and its widgets, and
// the renderer) are served to a bare page, their types stripped as the unit
// tests strip them; test/board-answer.test.mjs covers the rest. Once, in
// Chromium, at a phone's width. The drawings are invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body { margin: 0 } #board-drawing { width: 360px } svg { display: block; width: 100%; height: auto }</style>
<div id="board-drawing"></div>
<script type="module">
import { renderVisual } from "./visuals.ts";
import { BoardAnswers } from "./board-answer.ts";
import { lineGeometry } from "./widgets/number-line-point.ts";
import { wordsIn } from "./i18n.ts";
window.sent = [];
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
  answers.shown(element, visual, true);
  window.answers = answers;
};
// Where a number of the line is on the screen, through the SVG's own transform.
window.screenAt = (visual, value) => {
  const { x, y } = lineGeometry(visual);
  const m = document.querySelector("svg").getScreenCTM();
  return { x: m.a * x(value) + m.e, y: m.d * y + m.f };
};
window.ready = true;
</script>`;

const LINE = { kind: "number_line", from: 0, to: 2, step: 0.5, respond: { mode: "point", snapDivisions: 2 } };
const OPTIONS = { kind: "exercise", lines: ["¿Cuáles son iguales a 1/2?"], options: ["2/4", "3/5", "4/8", "5/9"] };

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

// What the harness puts on the page's window.
type Harness = {
  mount(visual: object): void;
  answers: { response(): { state: unknown } | null };
  sent: { state: unknown }[];
  screenAt(visual: object, value: number): { x: number; y: number };
};
const mount = (page: Page, visual: object) => page.evaluate((v) => (window as unknown as Harness).mount(v), visual);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).answers.response()?.state ?? null);
const sent = (page: Page) => page.evaluate(() => (window as unknown as Harness).sent);
const at = (page: Page, value: number) =>
  page.evaluate(([v, n]) => (window as unknown as Harness).screenAt(v, n), [LINE, value] as const);

test("a point is dragged to its place, moved with the keys and sent", async ({ page }) => {
  await mount(page, LINE);
  // A finger's band, on a 360-pixel board.
  const band = await page.locator(".board-answer-line .board-hit").boundingBox();
  expect(band?.height).toBeGreaterThanOrEqual(44);
  expect(await state(page)).toBeNull();

  const start = await at(page, 0.3), end = await at(page, 1.1);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  expect(await state(page)).toEqual({ value: 0.25 });
  // Off the band, the drag goes on.
  await page.mouse.move(end.x, end.y - 120, { steps: 8 });
  await page.mouse.up();
  expect(await state(page)).toEqual({ value: 1 });

  const done = page.getByRole("button", { name: "Listo" });
  await done.click();
  expect(await sent(page)).toEqual([
    { revision: "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f", kind: "number_line", mode: "point", state: { value: 1 }, submitted: true },
  ]);
  await expect(done).toBeDisabled();

  const slider = page.getByRole("slider");
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("PageDown");
  expect(await state(page)).toEqual({ value: 1 });
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  expect((await sent(page)).map((answer) => answer.state)).toEqual([{ value: 1 }, { value: 2 }]);
});

test("an exercise's options are tapped, marked with the keys and sent", async ({ page }) => {
  await mount(page, { ...OPTIONS, respond: { mode: "choices" } });
  await page.getByRole("button", { name: "2/4" }).click();
  await page.getByRole("button", { name: "3/5" }).click();
  await page.getByRole("button", { name: "4/8" }).click();
  await page.getByRole("button", { name: "3/5" }).click();
  expect(await state(page)).toEqual({ chosen: [0, 2] });
  await page.getByRole("button", { name: "Listo" }).click();
  expect((await sent(page))[0]).toMatchObject({ kind: "exercise", mode: "choices", state: { chosen: [0, 2] }, submitted: true });

  await mount(page, { ...OPTIONS, respond: { mode: "choice" } });
  const first = page.getByRole("button", { name: "2/4" });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  expect(await state(page)).toEqual({ chosen: [2] });
  await page.keyboard.press("Enter");
  expect((await sent(page))[1]).toMatchObject({ mode: "choice", state: { chosen: [2] }, submitted: true });
});
