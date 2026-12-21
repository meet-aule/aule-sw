// One-off captures of a02 for PR 709, not part of the suite: a synthetic family at five widths in two languages.
import { expect, test } from "@playwright/test";

const SIZES: [number, number][] = [[375, 812], [768, 1024], [1024, 768], [1280, 800], [1440, 900]];

for (const lang of ["es", "en"]) {
  for (const [width, height] of SIZES) {
    test(`a02 ${lang} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const family = { signed_in: true, name: "Synthetic family", students: [{ id: "synthetic", name: "Alex", language: lang }] };
      await page.route("**/api/account", (route) => route.fulfill({ json: family }));
      await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
      await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
      await page.route("**/api/student/rapport", (route) => route.fulfill({ json: { ready: true } }));
      await page.addInitScript(() => {
        localStorage.setItem("aule.cookies", "read");
        // Hold the hand-off on screen for the capture: its 3 s wait does not end.
        const wait = window.setTimeout.bind(window);
        window.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) => wait(handler, ms === 3000 ? 600_000 : ms, ...rest)) as typeof window.setTimeout;
      });
      await page.goto(`./?lang=${lang}`);
      await page.locator(".student-settings").first().click();
      await page.locator("#restart-rapport").click();
      await expect(page.locator("#a02-title")).toHaveText(lang === "es" ? "Pásale el dispositivo a Alex" : "Hand the device to Alex");
      await expect(page.locator('section[data-screen="a02"] button')).toHaveCount(1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await page.waitForTimeout(1_200);
      await page.screenshot({ path: `captures/a02-${lang}-${width}.png`, fullPage: true });
    });
  }
}
