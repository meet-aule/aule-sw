// Values set on a plot (web/src/widgets/plot-values.ts) in real browsers, on a
// board 360 CSS pixels wide, as on a phone: a finger or a mouse sets the bar
// under it and drags it along its own column, the keyboard moves a place at a
// time and sends with Enter, and every target is at least 44 pixels. The page
// is test/support/plot-harness.ts, bundled here by Vite as the page's own
// scripts are. The plot is invented.
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

const harness = fileURLToPath(new URL("../support/plot-harness.ts", import.meta.url));
let script = "";

test.beforeAll(async () => {
  const built = await build({
    configFile: false, logLevel: "silent",
    build: { write: false, minify: false, lib: { entry: harness, formats: ["iife"], name: "harness" } },
  });
  const [result] = Array.isArray(built) ? built : [built];
  script = "output" in result ? result.output[0].code : "";
  expect(script).toContain("mountPlotValues");
});

const ASKED = {
  kind: "plot", title: "Libros leídos", chart: "bar", categories: ["Lun", "Mar", "Mié"], values: [0, 0, 0],
  maxY: 8, scaleY: 2, xLabel: "Día", yLabel: "Libros", respond: { mode: "values" },
};

async function open(page: Page, visual: object = ASKED) {
  await page.setContent('<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><main style="width:360px"></main>');
  await page.addScriptTag({ content: script });
  await page.evaluate((v) => (window as unknown as { harness: { mount(v: unknown): void } }).harness.mount(v), visual);
}

const state = (page: Page) => page.evaluate(() => (window as unknown as { plot: { widget: { state(): unknown } } }).plot.widget.state());
const at = (page: Page, x: number, y: number) =>
  page.evaluate(([px, py]) => (window as unknown as { plot: { onPage(x: number, y: number): { x: number; y: number } } }).plot.onPage(px, py), [x, y]);

// Where the harness's plot is drawn (visuals/plot.ts, plotLayout): a title and
// a scale's name over it, 4 lines of 2 up to 8, and the categories' slots.
async function geometry(page: Page) {
  return page.evaluate(() => {
    const ticks = [...document.querySelectorAll("g.plot line")]
      .filter((l) => l.getAttribute("stroke-width") === "2" && l.getAttribute("x1") === l.getAttribute("x2"))
      .map((l) => Number(l.getAttribute("x1")));
    const grid = [...document.querySelectorAll('g.plot line[stroke="#8a8a8a"]')].map((l) => Number(l.getAttribute("y1")));
    const axis = [...document.querySelectorAll('g.plot line[stroke-width="3"]')].find((l) => l.getAttribute("y1") === l.getAttribute("y2"))!;
    return { ticks, top: Math.min(...grid), base: Number(axis.getAttribute("y1")) };
  });
}

test("a tap sets the bar under it and a drag keeps to that bar", async ({ page, isMobile }) => {
  await open(page);
  const { ticks, top, base } = await geometry(page);
  const level = (value: number) => base - (value / 8) * (base - top);
  const start = await at(page, ticks[1], level(4));
  if (isMobile) await page.touchscreen.tap(start.x, start.y);
  else await page.mouse.click(start.x, start.y);
  expect(await state(page)).toEqual({ values: [0, 4, 0] });
  // Dragged up and across, onto the next bar: the same bar rises, and stops at the top.
  const from = await at(page, ticks[1], level(4));
  const to = await at(page, ticks[2], level(9));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  expect(await state(page)).toEqual({ values: [0, 8, 0] });
});

test("the keyboard sets a place at a time, goes from bar to bar, and Enter sends", async ({ page }) => {
  await open(page);
  await page.locator('[role="slider"]').first().focus();
  for (const key of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowRight", "End", "PageDown", "ArrowRight", "ArrowUp"]) await page.keyboard.press(key);
  expect(await state(page)).toEqual({ values: [3, 6, 1] });
  await expect(page.locator('[role="slider"]').nth(2)).toBeFocused();
  await expect(page.locator('[role="slider"]').nth(2)).toHaveAttribute("aria-valuetext", "Mié: 1");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => (window as unknown as { plot: { seen: { submits: number } } }).plot.seen.submits)).toBe(1);
});

test("every target is at least 44 pixels on a 360-pixel board", async ({ page }) => {
  await open(page);
  const band = await page.locator(".board-hit").boundingBox();
  expect(band!.width).toBeGreaterThanOrEqual(44);
  expect(band!.height).toBeGreaterThanOrEqual(44);
  for (const button of await page.locator("button").all()) {
    const box = await button.boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole("button", { name: "Subir" }).click();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Subir" }).click();
  expect(await state(page)).toEqual({ values: [1, 1, 0] });
});

test("a pictograph grows to the tile tapped and empties under its axis", async ({ page, isMobile }) => {
  await open(page, { ...ASKED, chart: "pic", picture: "🍎" });
  const { ticks, base, top } = await page.evaluate(() => {
    const ticks = [...document.querySelectorAll("g.plot line")]
      .filter((l) => l.getAttribute("stroke-width") === "2" && l.getAttribute("x1") === l.getAttribute("x2"))
      .map((l) => Number(l.getAttribute("x1")));
    const axis = [...document.querySelectorAll('g.plot line[stroke-width="3"]')].find((l) => l.getAttribute("y1") === l.getAttribute("y2"))!;
    const upright = [...document.querySelectorAll('g.plot line[stroke-width="3"]')].find((l) => l.getAttribute("x1") === l.getAttribute("x2"))!;
    return { ticks, base: Number(axis.getAttribute("y1")), top: Number(upright.getAttribute("y1")) + 4 };
  });
  const tap = async (x: number, y: number) => {
    const p = await at(page, x, y);
    if (isMobile) await page.touchscreen.tap(p.x, p.y);
    else await page.mouse.click(p.x, p.y);
  };
  // Four tiles of 2 up to 8, from the axis to the top of its upright line.
  const tile = (base - top) / 4;
  await tap(ticks[0], base - 2.5 * tile);
  expect(await state(page)).toEqual({ values: [6, 0, 0] });
  await tap(ticks[0], base + 10);
  expect(await state(page)).toEqual({ values: [0, 0, 0] });
});
