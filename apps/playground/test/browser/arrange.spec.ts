// Cards arranged on the board in real browsers (widgets/arrange.ts): dragged
// with a mouse, tapped on a phone, and their targets measured. The widget and
// the drawing are the page's own modules, served to the browser from
// web/src/ with their types stripped, on a board 360 CSS pixels wide.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

const ORIGIN = "https://board.test";
const src = new URL("../../web/src/", import.meta.url);

async function open(page: Page, visual: Record<string, unknown>) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}#board svg{display:block;width:360px;height:216px}</style>` +
          `<div id="board"></div><div id="panel"></div>` +
          `<script type="module">
            import { renderVisual } from "/src/visuals.ts";
            import { mountArrange } from "/src/widgets/arrange.ts";
            import { wordsIn } from "/src/i18n.ts";
            const visual = ${JSON.stringify(visual)};
            document.getElementById("board").innerHTML = renderVisual(visual, undefined, "es");
            window.sent = 0;
            const widget = mountArrange({ visual, svg: document.querySelector("svg"), panel: document.getElementById("panel"),
              state: null, language: "es", say: (k, v) => wordsIn("es", k, v), changed() {}, submit() { window.sent++; } });
            window.answer = () => widget.state();
            window.ready = true;
          </script>`,
      });
    }
    const file = new URL(path.replace(/^\/src\//, ""), src);
    return route.fulfill({ contentType: "text/javascript", body: stripTypeScriptTypes(await readFile(file, "utf8")) });
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
}

const answer = (page: Page) => page.evaluate(() => (window as unknown as { answer: () => unknown }).answer());
const centre = async (page: Page, id: string) => {
  const box = await page.locator(`[data-spot="${id}"]`).boundingBox();
  if (!box) throw new Error(`no spot ${id}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
async function drag(page: Page, from: string, to: string) {
  const a = await centre(page, from);
  const b = await centre(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

test.describe("with a mouse", () => {
  test.skip(({ isMobile }) => isMobile, "a desktop's pointer");

  test("a sorter's card dragged to the front takes the first place", async ({ page }) => {
    await open(page, { kind: "sorter", cards: ["3/4", "1/2", "5/8", "1/4"], legend: { startLabel: "menor", endLabel: "mayor" }, respond: { mode: "arrange" } });
    expect(await answer(page)).toBeNull();
    await drag(page, "p3", "p0");
    expect(await answer(page)).toEqual({ cards: ["1/4", "3/4", "1/2", "5/8"] });
    // A click is a tap: pick up, then put down.
    await page.locator('[data-spot="p0"]').click();
    await page.locator('[data-spot="p3"]').click();
    expect(await answer(page)).toEqual({ cards: ["3/4", "1/2", "5/8", "1/4"] });
  });

  test("an orderer's card is dragged into the row, and back up out of it", async ({ page }) => {
    await open(page, { kind: "orderer", cards: ["12", "×", "+", "3", "=", "4"], respond: { mode: "arrange" } });
    await drag(page, "b3", "r0");
    await drag(page, "b1", "r1");
    await drag(page, "b5", "r2");
    expect(await answer(page)).toEqual({ cards: ["3", "×", "4"] });
    await drag(page, "r1", "b0");
    expect(await answer(page)).toEqual({ cards: ["3", "4"] });
  });

  test("a categorizer's card is dragged into a box and a matcher's under its partner", async ({ page }) => {
    await open(page, { kind: "categorizer", cards: ["14", "7", "20"], bins: ["pares", "impares"], respond: { mode: "arrange" } });
    await drag(page, "c1", "x1");
    await drag(page, "c0", "x0");
    expect(await answer(page)).toEqual({ bins: [["14"], ["7"]] });
    await page.unrouteAll();
    await open(page, { kind: "matcher", left: ["1/2", "1/4"], right: ["0,25", "0,5"], respond: { mode: "arrange" } });
    await drag(page, "u1", "u0");
    expect(await answer(page)).toEqual({ right: ["0,5", "0,25"] });
  });

  test("the keyboard does it all: arrows, Space and Enter", async ({ page }) => {
    await open(page, { kind: "sorter", cards: ["b", "c", "a"], respond: { mode: "arrange" } });
    await page.locator('[data-spot="p0"]').focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press(" ");
    await page.keyboard.press("Home");
    await page.keyboard.press(" ");
    expect(await answer(page)).toEqual({ cards: ["a", "b", "c"] });
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as unknown as { sent: number }).sent)).toBe(1);
  });
});

test.describe("on a phone", () => {
  test.skip(({ isMobile }) => !isMobile, "a finger");

  test("a card is tapped and then its place, and every target is at least 44 CSS pixels", async ({ page }) => {
    await open(page, { kind: "categorizer", cards: ["1", "2", "3", "4", "5", "6"], bins: ["pares", "impares", "otros"], respond: { mode: "arrange" } });
    for (const box of await page.locator("[data-spot]").evaluateAll((spots) => spots.map((s) => s.getBoundingClientRect().toJSON()))) {
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    await page.locator('[data-spot="c1"]').tap();
    await page.locator('[data-spot="x0"]').tap();
    expect(await answer(page)).toEqual({ bins: [["2"], [], []] });
  });
});
