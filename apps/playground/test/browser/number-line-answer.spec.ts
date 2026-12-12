// A number line answered on the board in a real browser, beyond the point of
// board-answers.spec.ts: an inequality put down, turned and opened by its
// buttons, and a line the student cuts into other parts, each sent with
// «Listo» through the page's own controller (board-answer.ts), whose call to
// the tutor stands in here; and a point that starts at initialX with its
// number written beside it. As there, the page's modules are served to a bare
// page with their types stripped. Once, in Chromium, at a phone's width:
// test/number-line-answer.test.mjs covers the rest. The drawings are invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const REVISION = "3d2e1f0a-9b8c-4d7e-a6f5-4e3d2c1b0a99";
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body { margin: 0 } #board-drawing { width: 360px } svg { display: block; width: 100%; height: auto }</style>
<div id="board-drawing"></div>
<script type="module">
import { renderVisual } from "./visuals.ts";
import { BoardAnswers } from "./board-answer.ts";
import { lineGeometry } from "./widgets/number-line-point.ts";
import { wordsIn } from "./i18n.ts";
window.sent = [];
window.reply = { accepted: true, open: true };
window.mount = (visual, language) => {
  const element = document.getElementById("board-drawing");
  const answers = new BoardAnswers({
    enabled: () => true, interactive: () => true, language: () => language,
    say: (key, values) => wordsIn(language, key, values),
    revision: () => "${REVISION}",
    send: async (answer) => { window.sent.push(answer); return window.reply; },
  });
  answers.drawn(visual);
  element.innerHTML = renderVisual(visual, undefined, language);
  answers.shown(element, visual, true);
  window.answers = answers;
};
window.screenAt = (visual, value) => {
  const { x, y } = lineGeometry(visual);
  const m = document.querySelector("svg").getScreenCTM();
  return { x: m.a * x(value) + m.e, y: m.d * y + m.f };
};
window.ready = true;
</script>`;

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

type Harness = {
  mount(visual: object, language: string): void;
  answers: { response(): { state: unknown } | null };
  sent: { state: unknown }[];
  reply: { accepted: boolean; open: boolean };
  screenAt(visual: object, value: number): { x: number; y: number };
};
const mount = (page: Page, visual: object, language = "es") =>
  page.evaluate(([v, l]) => (window as unknown as Harness).mount(v, l as string), [visual, language] as const);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).answers.response()?.state ?? null);
const sent = (page: Page) => page.evaluate(() => (window as unknown as Harness).sent);
async function tap(page: Page, visual: object, value: number) {
  const point = await page.evaluate(([v, n]) => (window as unknown as Harness).screenAt(v, n as number), [visual, value] as const);
  await page.mouse.click(point.x, point.y);
}

test("an inequality is put down, turned and opened by its buttons, read as drawn and sent", async ({ page }) => {
  const visual = { kind: "number_line", title: "x < 3", from: 0, to: 6, step: 1, respond: { mode: "inequality" } };
  await mount(page, visual);
  const band = await page.locator(".board-answer-line .board-hit").boundingBox();
  expect(band?.height).toBeGreaterThanOrEqual(44);
  await tap(page, visual, 3.1);
  // As in Perseus, it is put down filled, its ray to the right.
  expect(await state(page)).toEqual({ value: 3, rel: "ge" });
  await page.getByRole("button", { name: "Cambiar de lado" }).click();
  await page.getByRole("button", { name: "Punto vacío" }).click();
  expect(await state(page)).toEqual({ value: 3, rel: "lt" });
  await expect(page.getByRole("button", { name: "Punto vacío" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("slider")).toHaveAttribute("aria-valuetext", "Punto vacío en la marca 4 desde la izquierda, con una flecha gruesa hacia la izquierda");
  // The open dot is empty over the ray, at 3, and the ray runs left past the line's start.
  const dot = page.locator('.board-answer-line circle[fill="#fff"]');
  await expect(dot).toHaveAttribute("cx", String(50 + 700 * 3 / 6));
  await expect(page.locator('.board-answer-line path[stroke-width="8"]')).toHaveAttribute("d", /^M 388 \S+ L 36 /);

  await page.getByRole("button", { name: "Listo" }).click();
  expect(await sent(page)).toEqual([
    { revision: REVISION, kind: "number_line", mode: "inequality", state: { value: 3, rel: "lt" }, submitted: true },
  ]);
  // Turned again, it is another answer, sent with the keys; answered right, nothing moves.
  await page.evaluate(() => { (window as unknown as Harness).reply = { accepted: true, open: false }; });
  await page.getByRole("button", { name: "Punto vacío" }).click();
  await page.getByRole("slider").focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  expect((await sent(page)).at(-1)?.state).toEqual({ value: 2.5, rel: "le" });
  await expect(page.getByRole("button", { name: "Cambiar de lado" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Punto vacío" })).toBeDisabled();
});

test("the tick controller cuts the line into the parts chosen, and the point keeps to them", async ({ page }) => {
  const visual = { kind: "number_line", from: 0, to: 1, step: 0.5, respond: { mode: "point", divisionRange: [1, 8], snapDivisions: 1 } };
  await mount(page, visual, "en");
  const ticks = page.locator("#board-drawing [data-ticks] line");
  await expect(ticks).toHaveCount(3);
  await expect(page.locator(".board-answer output")).toHaveText("Parts: 2");
  await page.getByRole("button", { name: "More parts" }).click();
  await page.getByRole("button", { name: "More parts" }).click();
  await expect(ticks).toHaveCount(5);
  await expect(page.locator(".board-answer output")).toHaveText("Parts: 4");
  // Dragged along the line, the point stops on the ticks of four parts.
  const from = await page.evaluate(([v]) => (window as unknown as Harness).screenAt(v, 0.1), [visual] as const);
  const to = await page.evaluate(([v]) => (window as unknown as Harness).screenAt(v, 0.7), [visual] as const);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  expect(await state(page)).toEqual({ value: 0.75, divisions: 4 });
  // Three parts: the point goes to the nearest third, as Perseus moves it.
  await page.getByRole("button", { name: "Fewer parts" }).click();
  expect(await state(page)).toEqual({ value: 0.6666666667, divisions: 3 });
  await expect(ticks).toHaveCount(4);
  await page.getByRole("button", { name: "Done" }).click();
  expect(await sent(page)).toEqual([
    { revision: REVISION, kind: "number_line", mode: "point", state: { value: 0.6666666667, divisions: 3 }, submitted: true },
  ]);
});

test("a point that starts at initialX can be sent as it is, and its number is written beside it", async ({ page }) => {
  const visual = { kind: "number_line", from: 0, to: 2, step: 1, respond: { mode: "point", initialX: 1, showTooltips: true } };
  await mount(page, visual);
  expect(await state(page)).toEqual({ value: 1 });
  await expect(page.getByRole("button", { name: "Listo" })).toBeEnabled();
  await page.getByRole("slider").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".board-answer-line text")).toHaveText("1,5");
  await expect(page.getByRole("slider")).toHaveAttribute("aria-valuetext", /^1,5, entre la marca 2 y la 3/);
});
