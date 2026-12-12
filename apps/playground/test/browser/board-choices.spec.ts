// Choices on the board in a real browser: an exercise's gaps filled in its
// sentence on the page's card (a drop-down's choice tapped, a number typed, a
// tile tapped and a tile dragged), and its options with «None of the above»,
// «choose N» and a choice taken back, each sent with «Listo». As
// board-answers.spec.ts does, the page's own modules are served to a bare page
// with their types stripped; here with the page's stylesheets too, so the
// controls are measured as a phone shows them. Once, in Chromium, at a
// phone's width. The exercises are invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Locator, Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const STYLES = ["Theme.module.css", "screens/LiveSession/LiveSession.module.css", "screens/LiveSession/Notebook.module.css"];
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
${STYLES.map((path) => `<link rel="stylesheet" href="./${path}">`).join("")}
<style>body { margin: 0 } .phone { width: 360px; height: 640px }</style>
<div class="phone board"><div id="board-drawing"></div></div>
<script type="module">
import { renderVisual } from "./visuals.ts";
import { BoardAnswers } from "./board-answer.ts";
import { wordsIn } from "./i18n.ts";
window.sent = [];
window.mount = (visual, language = "es") => {
  const element = document.getElementById("board-drawing");
  const answers = new BoardAnswers({
    enabled: () => true, interactive: () => true, language: () => language,
    say: (key, values) => wordsIn(language, key, values),
    revision: () => "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f",
    send: async (answer) => { window.sent.push(answer); return { accepted: true, open: true }; },
  });
  answers.drawn(visual);
  element.innerHTML = renderVisual(visual, undefined, language);
  answers.shown(element, visual, true);
  window.answers = answers;
};
window.ready = true;
</script>`;

const GAPS = {
  kind: "exercise", title: "Completa",
  lines: ["3/4 [[1]] 2/3", "El doble de 6 es [[2]].", "Un triángulo tiene [[3]] lados y un cuadrado [[4]]."],
  blanks: [{ choices: ["<", ">", "="] }, { typed: "number" }, {}, {}],
  tiles: ["dos", "tres", "cuatro"],
  respond: { mode: "blanks" },
};
const QUESTION = { kind: "exercise", lines: ["¿Cuáles son iguales a 1/2?"], options: ["2/4", "3/5", "4/8"], noneOfTheAbove: true };

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");

test.beforeEach(async ({ page }) => {
  await page.route(`${HOST}**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "index.html") return route.fulfill({ contentType: "text/html", body: HARNESS });
    if (STYLES.includes(path)) return route.fulfill({ contentType: "text/css", body: await readFile(new URL(path, src), "utf8") });
    if (!/^[\w/-]+\.ts$/.test(path)) return route.fulfill({ status: 404, body: "" });
    const code = stripTypeScriptTypes(await readFile(new URL(path, src), "utf8"));
    return route.fulfill({ contentType: "text/javascript", body: code });
  });
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`${HOST}index.html`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
});

type Harness = {
  mount(visual: object, language?: string): void;
  answers: { response(): { state: unknown } | null };
  sent: { state: unknown }[];
};
const mount = (page: Page, visual: object, language = "es") =>
  page.evaluate(([v, l]) => (window as unknown as Harness).mount(v, l), [visual, language] as const);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).answers.response()?.state ?? null);
const sent = (page: Page) => page.evaluate(() => (window as unknown as Harness).sent);

async function atLeast44(control: Locator) {
  const box = await control.boundingBox();
  expect(box?.width, await control.getAttribute("aria-label") ?? await control.textContent() ?? "").toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

test("an exercise's gaps are filled in the sentence by tap, by keyboard and by drag, and sent", async ({ page }) => {
  await mount(page, GAPS);
  const card = page.locator(".board-question");
  // Every control of the gaps and the bank is a finger's size on a 360-pixel board.
  const controls = card.locator(".board-answer-pick button, .board-answer-slot, .board-answer-input, .board-answer-tile");
  expect(await controls.count()).toBe(9);
  for (const control of await controls.all()) await atLeast44(control);

  await page.getByRole("group", { name: "Espacio 1" }).getByRole("button", { name: ">" }).click();
  const typed = page.getByRole("textbox", { name: "Espacio 2" });
  await typed.fill("12");
  // The next gap for a tile is marked; a tap puts the tile there and marks the one after.
  await page.getByRole("button", { name: "tres", exact: true }).click();
  expect(await state(page)).toEqual({ filled: [">", "12", "tres", ""] });

  // A tile dragged onto a gap's place in the sentence.
  const tile = page.getByRole("button", { name: "cuatro", exact: true });
  const gap = page.getByRole("button", { name: /^Espacio 4: / });
  const from = await tile.boundingBox(), to = await gap.boundingBox();
  if (!from || !to) throw new Error("no box");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  expect(await state(page)).toEqual({ filled: [">", "12", "tres", "cuatro"] });
  await expect(gap).toHaveText("cuatro");
  await expect(tile).toBeDisabled();

  // The keys: the arrows along a drop-down's choices, Space chooses, Enter sends.
  await page.getByRole("button", { name: ">" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  expect(await state(page)).toEqual({ filled: ["=", "12", "tres", "cuatro"] });
  await typed.focus();
  await page.keyboard.press("Enter");
  expect(await sent(page)).toEqual([{
    revision: "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f", kind: "exercise", mode: "blanks",
    state: { filled: ["=", "12", "tres", "cuatro"] }, submitted: true,
  }]);
  await expect(page.getByRole("button", { name: "Listo" })).toBeDisabled();
});

test("a statement's markup is shown as the tutor wrote it, and the gaps are named in English", async ({ page }) => {
  await mount(page, { ...GAPS, lines: ["<b>x</b> & [[1]] [[9]]", "[[2]]", "[[3]] [[4]]"] }, "en");
  await expect(page.locator(".board-question b")).toHaveCount(0);
  await expect(page.locator(".board-question p").first()).toContainText("<b>x</b> & ");
  await expect(page.locator(".board-question p").first()).toContainText("[[9]]");
  await expect(page.getByRole("group", { name: "Gap 1" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Gap 2" })).toBeVisible();
});

test("none of the above comes last and never with another; a single choice is taken back; choose N is told", async ({ page }) => {
  await mount(page, { ...QUESTION, respond: { mode: "choices" } });
  const none = page.getByRole("button", { name: "Ninguna de las anteriores" });
  for (const control of await page.locator(".board-answer-options button").all()) await atLeast44(control);
  await page.getByRole("button", { name: "2/4" }).click();
  await page.getByRole("button", { name: "4/8" }).click();
  await none.click();
  expect(await state(page)).toEqual({ chosen: [3] });
  await page.getByRole("button", { name: "2/4" }).click();
  expect(await state(page)).toEqual({ chosen: [0] });

  await mount(page, { ...QUESTION, respond: { mode: "choice" } });
  const half = page.getByRole("button", { name: "2/4" });
  await half.click();
  await half.click();
  expect(await state(page)).toBeNull();
  await expect(page.getByRole("button", { name: "Listo" })).toBeDisabled();

  await mount(page, { ...QUESTION, noneOfTheAbove: false, respond: { mode: "choices", choose: 2 } });
  await expect(page.getByRole("group", { name: "Elige 2 respuestas" })).toBeVisible();
  await expect(page.getByText("Toca 2 y luego «Listo».")).toBeVisible();
});
