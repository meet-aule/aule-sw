// Cards arranged on the board in a real browser, through the page's answer
// controller (board-answer.ts) as board-answers.spec.ts drives it: a sorter's
// card dragged to the front, an orderer's row built and taken apart, a
// categorizer's cards put in boxes by tapping, a matcher's pairs swapped with
// the keys, each sent with «Listo». The page's own modules are served to a
// bare page, their types stripped. Once, in Chromium, on a board drawn as small
// as on the smallest phone (PHONE_SCALE). The drawings are invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const src = new URL("../../web/src/", import.meta.url);
const HOST = "http://board.test/";
const REVISION = "4b8e2f6a-1c3d-4e5f-9a7b-2c4d6e8f0a1b";
const HARNESS = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body { margin: 0 } #board-drawing { width: 317px } svg { display: block; width: 100%; height: auto }</style>
<div id="board-drawing"></div>
<script type="module">
import { renderVisual } from "./visuals.ts";
import { BoardAnswers } from "./board-answer.ts";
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
window.ready = true;
</script>`;

const ARRANGE = { mode: "arrange" };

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
  mount(visual: object): void;
  answers: { response(): { state: unknown } | null };
  sent: { kind: string; mode: string; state: unknown; submitted: boolean }[];
};
const mount = (page: Page, visual: object) => page.evaluate((v) => (window as unknown as Harness).mount(v), visual);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).answers.response()?.state ?? null);
const sent = (page: Page) => page.evaluate(() => (window as unknown as Harness).sent);
const spot = (page: Page, id: string) => page.locator(`[data-spot="${id}"]`);

async function drag(page: Page, from: string, to: string) {
  const a = await spot(page, from).boundingBox();
  const b = await spot(page, to).boundingBox();
  if (!a || !b) throw new Error(`no ${from} or ${to}`);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
}

async function done(page: Page) {
  await page.getByRole("button", { name: "Listo" }).click();
  return (await sent(page)).at(-1);
}

test("a sorter's card dragged to the front takes the first place, and is sent", async ({ page }) => {
  await mount(page, { kind: "sorter", cards: ["3/4", "1/2", "5/8", "1/4"], legend: { startLabel: "menor", endLabel: "mayor" }, respond: ARRANGE });
  // Every card is a finger's target on the smallest phone's board.
  for (const box of await page.locator("[data-spot]").evaluateAll((all) => all.map((s) => s.getBoundingClientRect().toJSON()))) {
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  expect(await state(page)).toBeNull();
  await expect(page.getByRole("button", { name: "Listo" })).toBeDisabled();
  await drag(page, "p3", "p0");
  await drag(page, "p3", "p2");
  expect(await state(page)).toEqual({ cards: ["1/4", "3/4", "5/8", "1/2"] });
  expect(await done(page)).toEqual({ revision: REVISION, kind: "sorter", mode: "arrange", state: { cards: ["1/4", "3/4", "5/8", "1/2"] }, submitted: true });
});

test("an orderer's row is built by dragging from the bank and taken apart by dragging back", async ({ page }) => {
  await mount(page, { kind: "orderer", cards: ["12", "×", "+", "3", "=", "4"], respond: ARRANGE });
  await drag(page, "b3", "r0");
  await drag(page, "b1", "r1");
  await drag(page, "b2", "r2");
  await drag(page, "b5", "r3");
  await drag(page, "r2", "b0");
  expect(await state(page)).toEqual({ cards: ["3", "×", "4"] });
  expect((await done(page))?.state).toEqual({ cards: ["3", "×", "4"] });
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true });

  test("a categorizer's cards are tapped and then their boxes", async ({ page }) => {
    await mount(page, { kind: "categorizer", cards: ["14", "7", "20", "33"], bins: ["pares", "impares"], respond: ARRANGE });
    for (const [card, box] of [["c0", "x0"], ["c1", "x1"], ["c2", "x0"]]) {
      await spot(page, card).tap();
      await spot(page, box).tap();
    }
    // A card in no box is no answer yet, but it is sent as it is.
    expect((await done(page))?.state).toEqual({ bins: [["14", "20"], ["7"]] });
  });
});

test("a matcher's bottom row is swapped with the keys and sent with Enter", async ({ page }) => {
  await mount(page, { kind: "matcher", headings: ["Fracción", "Decimal"], left: ["1/2", "1/4", "3/4"], right: ["0,75", "0,5", "0,25"], respond: ARRANGE });
  // The first two change places, and then the second and the third.
  await spot(page, "u0").focus();
  for (const key of ["Space", "ArrowRight", "Space", "Space", "ArrowRight", "Space"]) await page.keyboard.press(key);
  expect(await state(page)).toEqual({ right: ["0,5", "0,25", "0,75"] });
  await page.keyboard.press("Enter");
  expect((await sent(page)).at(-1)).toMatchObject({ kind: "matcher", state: { right: ["0,5", "0,25", "0,75"] }, submitted: true });
});
