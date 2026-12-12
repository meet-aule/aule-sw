// The number line's answer widget (web/src/widgets/number-line-point.ts) in
// real browsers, by pointer and by key: a point, an inequality turned and
// opened by its buttons, and a line the student cuts into other parts. On a
// 360-pixel phone the band a finger takes is at least 44 CSS pixels high.
// The widget is bundled by Vite into a bare page (support/number-line-harness.ts),
// so what is measured is the widget and the drawing, not the rest of the page.
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

let harness = "";

test.beforeAll(async () => {
  const built = await build({
    configFile: false, logLevel: "silent",
    build: {
      write: false, minify: false,
      lib: { entry: fileURLToPath(new URL("./support/number-line-harness.ts", import.meta.url)), formats: ["iife"], name: "harness" },
    },
  });
  const [{ output }] = (Array.isArray(built) ? built : [built]) as { output: { code?: string }[] }[];
  harness = output[0].code ?? "";
});

async function open(page: Page, visual: object, language = "es") {
  await page.setContent(
    "<meta name=\"viewport\" content=\"width=device-width\"><style>body { margin: 0 } svg { display: block; width: 100%; height: auto } button { min-height: 56px }</style>" +
    `<div id="stage"></div><div id="panel"></div><script>${harness}</script>`,
  );
  await page.evaluate(([v, l]) => window.mountLine(v as never, l as string), [visual, language] as const);
}

/** Where the number n of a line from `from` to `to` is on the page, on the line. */
async function at(page: Page, n: number, { from, to, title }: { from: number; to: number; title?: string }) {
  const box = (await page.locator("#stage svg").boundingBox())!;
  const top = title ? 58 : 20;
  const x = 50 + ((n - from) / (to - from)) * 700, y = top + (480 - top) * 0.62;
  return { x: box.x + (x * box.width) / 800, y: box.y + (y * box.height) / 480 };
}

// Playwright's WebKit delivers a touchscreen tap as mousedown and click only
// (seen in its iPhone emulation), where an iPhone's Safari sends pointer
// events of a touch, as Chromium's emulation does: those are sent here.
async function tap(page: Page, isMobile: boolean, point: { x: number; y: number }) {
  if (!isMobile) return page.mouse.click(point.x, point.y);
  if (page.context().browser()?.browserType().name() !== "webkit") return page.touchscreen.tap(point.x, point.y);
  await page.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y);
    for (const type of ["pointerdown", "pointerup"]) {
      target?.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }
  }, point);
}

const state = (page: Page) => page.evaluate(() => window.line.widget.state());

test("a point goes where it is tapped, moves by key, and Enter sends it", async ({ page, isMobile }) => {
  const visual = { kind: "number_line", from: 0, to: 1, step: 0.25, respond: { mode: "point" } };
  await open(page, visual);
  await tap(page, isMobile, await at(page, 0.74, visual));
  expect(await state(page)).toEqual({ value: 0.75 });
  await page.keyboard.press("ArrowLeft");
  expect(await state(page)).toEqual({ value: 0.625 });
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.line.told.submitted)).toBe(1);
  if (!isMobile) {
    // Dragged, it follows the pointer from place to place.
    await page.mouse.move(...Object.values(await at(page, 0.1, visual)) as [number, number]);
    await page.mouse.down();
    await page.mouse.move(...Object.values(await at(page, 0.49, visual)) as [number, number], { steps: 5 });
    await page.mouse.up();
    expect(await state(page)).toEqual({ value: 0.5 });
  }
});

test("an inequality is put down, turned and opened by its buttons, and read aloud as drawn", async ({ page, isMobile }) => {
  const visual = { kind: "number_line", title: "x < 3", from: 0, to: 6, step: 1, respond: { mode: "inequality" } };
  await open(page, visual);
  await tap(page, isMobile, await at(page, 3, visual));
  expect(await state(page)).toEqual({ value: 3, rel: "ge" });
  await page.getByRole("button", { name: "Cambiar de lado" }).click();
  await page.getByRole("button", { name: "Punto vacío" }).click();
  expect(await state(page)).toEqual({ value: 3, rel: "lt" });
  await expect(page.getByRole("button", { name: "Punto vacío" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("slider")).toHaveAttribute("aria-valuetext", /^Punto vacío en la marca 4 desde la izquierda, con una flecha gruesa hacia la izquierda$/);
  // The open dot is drawn empty over the ray, at 3.
  const dot = page.locator('.board-answer-line circle[fill="#fff"]');
  await expect(dot).toHaveCount(1);
  expect(Number(await dot.getAttribute("cx"))).toBeCloseTo(50 + 700 * 3 / 6);
});

test("the tick controller cuts the line into the parts chosen and the point keeps to them", async ({ page, isMobile }) => {
  const visual = { kind: "number_line", from: 0, to: 1, step: 0.5, respond: { mode: "point", divisionRange: [1, 8], snapDivisions: 1 } };
  await open(page, visual, "en");
  const ticks = page.locator("#stage [data-ticks] line");
  await expect(ticks).toHaveCount(3);
  await page.getByRole("button", { name: "More parts" }).click();
  await page.getByRole("button", { name: "More parts" }).click();
  await expect(ticks).toHaveCount(5);
  await expect(page.locator("#panel output")).toHaveText("Parts: 4");
  await tap(page, isMobile, await at(page, 0.7, visual));
  expect(await state(page)).toEqual({ value: 0.75, divisions: 4 });
  await page.getByRole("button", { name: "Fewer parts" }).click();
  expect(await state(page)).toEqual({ value: 0.6666666667, divisions: 3 });
});

test("on a 360-pixel phone the band a finger takes is at least 44 pixels high", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || isMobile, "measured once, in Chromium");
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page, { kind: "number_line", from: 0, to: 1, step: 0.25, respond: { mode: "inequality", divisionRange: [1, 8] } });
  const band = (await page.locator(".board-answer-line .board-hit").boundingBox())!;
  expect(band.height).toBeGreaterThanOrEqual(44);
  expect(band.x).toBeGreaterThanOrEqual(0);
  expect(band.x + band.width).toBeLessThanOrEqual(360);
});
