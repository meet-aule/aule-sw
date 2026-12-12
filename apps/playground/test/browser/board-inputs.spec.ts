// Answers written on the board in a real browser: a number tapped on the
// keypad and typed on a keyboard, an expression, a matrix and a table filled
// box by box, each sent with «Listo» or Enter. As board-answers.spec.ts does,
// the page's own modules are served to a bare page, their types stripped, with
// the session's style sheets so keys are as large as a child sees them. Once,
// in Chromium, at a phone's width. The drawings are invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const REVISION = "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f";
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="Theme.module.css"><link rel="stylesheet" href="screens/LiveSession/Notebook.module.css">
<style>body { margin: 0 } #board-drawing { display: block; width: 360px } svg { display: block; width: 100%; height: auto }</style>
<div id="board-drawing"></div>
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
    revision: () => "${REVISION}",
    send: async (answer) => { window.sent.push(answer); return { accepted: true, open: true }; },
  });
  answers.drawn(visual);
  element.innerHTML = renderVisual(visual, undefined, language);
  answers.shown(element, visual, true);
  window.answers = answers;
};
window.ready = true;
</script>`;

const NUMBER = {
  kind: "numeric_input", lines: ["1/2 + 1/4"], prefix: "=", labelText: "la suma", size: "small", respond: { mode: "typed" },
};
const EXPRESSION = { kind: "expression", lines: ["(x + 1)(x + 2)"], prefix: "=", extraKeys: ["x"], respond: { mode: "typed" } };
const MATRIX = { kind: "matrix", lines: ["[1 2; 0 1] + [3 0; 1 2]"], prefix: "=", matrixBoardSize: [2, 2], respond: { mode: "cells" } };
const TABLE = {
  kind: "table", headers: ["Kilos", "Precio (S/)"], cells: [["1", "4"], ["2", "?"], ["3", "?"]], respond: { mode: "cells" },
};

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");

test.beforeEach(async ({ page }) => {
  await page.route(`${HOST}**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "index.html") return route.fulfill({ contentType: "text/html", body: HARNESS });
    if (/^[\w/.-]+\.module\.css$/.test(path)) {
      return route.fulfill({ contentType: "text/css", body: await readFile(new URL(path, src), "utf8") });
    }
    if (!/^[\w/-]+\.ts$/.test(path)) return route.fulfill({ status: 404, body: "" });
    const code = stripTypeScriptTypes(await readFile(new URL(path, src), "utf8"));
    return route.fulfill({ contentType: "text/javascript", body: code });
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`${HOST}index.html`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
});

type Harness = {
  mount(visual: object, language?: string): void;
  answers: { response(): { state: unknown } | null };
  sent: { kind: string; mode: string; state: unknown; submitted: boolean }[];
};
const mount = (page: Page, visual: object, language = "es") =>
  page.evaluate(([v, l]) => (window as unknown as Harness).mount(v, l), [visual, language] as const);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).answers.response()?.state ?? null);
const sent = (page: Page) => page.evaluate(() => (window as unknown as Harness).sent);
const key = (page: Page, id: string) => page.locator(`.keypad-key[data-key="${id}"]`);
const mirrored = (page: Page) => page.locator(".board-answer-layer text").allTextContents();

test("a number is tapped on keys a finger can hit, shown in the box and sent", async ({ page }) => {
  await mount(page, NUMBER);
  // Every key is at least 44 CSS pixels each way on a 360-pixel phone, and nothing runs off it.
  for (const box of await page.locator(".keypad-key").evaluateAll((keys) => keys.map((k) => k.getBoundingClientRect().toJSON()))) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.right).toBeLessThanOrEqual(360);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // The field asks the phone for no keyboard of its own.
  await expect(page.getByRole("textbox", { name: "la suma" })).toHaveAttribute("inputmode", "none");

  for (const id of ["0", "mark", "7", "5"]) await key(page, id).click();
  expect(await state(page)).toEqual({ text: "0,75" });
  expect(await mirrored(page)).toEqual(["0,75"]);
  await page.getByRole("button", { name: "Listo" }).click();
  expect(await sent(page)).toEqual([
    { revision: REVISION, kind: "numeric_input", mode: "typed", state: { text: "0,75" }, submitted: true },
  ]);

  // A keyboard writes the session's decimal mark for either mark, and Enter sends.
  const field = page.getByRole("textbox", { name: "la suma" });
  await field.fill("");
  await field.pressSequentially("1.5");
  expect(await state(page)).toEqual({ text: "1,5" });
  await field.press("Enter");
  expect((await sent(page)).map((answer) => answer.state)).toEqual([{ text: "0,75" }, { text: "1,5" }]);
});

test("an expression is written with the keyboard and the keypad's keys, reached with Tab and the arrows", async ({ page }) => {
  await mount(page, EXPRESSION, "en");
  const field = page.getByRole("textbox", { name: "Your answer" });
  await field.click();
  await page.keyboard.type("x^2+3*x");
  expect(await state(page)).toEqual({ text: "x^2+3·x" });
  // From the field, Tab reaches the keys as one stop; the arrows move through them.
  await page.keyboard.press("Tab");
  await expect(key(page, "7")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(key(page, "2")).toBeFocused();
  // The plus sign, then the 2, pressed from the keys.
  await key(page, "plus").focus();
  await page.keyboard.press("Space");
  await key(page, "2").focus();
  await page.keyboard.press("Enter");
  expect(await state(page)).toEqual({ text: "x^2+3·x+2" });
  await page.getByRole("button", { name: "Done" }).click();
  expect((await sent(page))[0]).toMatchObject({ kind: "expression", mode: "typed", state: { text: "x^2+3·x+2" } });
});

test("a matrix and a table are filled box by box with one keypad", async ({ page }) => {
  await mount(page, MATRIX);
  const boxes = page.locator(".answer-cell");
  await expect(boxes).toHaveCount(4);
  for (const [i, digit] of ["4", "2", "1", "3"].entries()) {
    await boxes.nth(i).click();
    await key(page, digit).click();
  }
  expect(await state(page)).toEqual({ cells: [["4", "2"], ["1", "3"]] });
  expect(await mirrored(page)).toEqual(["4", "2", "1", "3"]);
  for (const box of await boxes.evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().toJSON()))) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press("Enter");
  expect((await sent(page))[0]).toMatchObject({ kind: "matrix", mode: "cells", submitted: true });

  await mount(page, TABLE);
  await page.getByRole("textbox", { name: "Fila 2, columna Precio (S/)" }).click();
  await key(page, "8").click();
  await page.keyboard.press("Tab");
  await page.keyboard.type("12");
  expect(await state(page)).toEqual({ blanks: ["8", "12"] });
  expect(await mirrored(page)).toEqual(["8", "12"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
