// For the visual review only, taken out before this is merged (AGENTS.md, «Browser UI changes»):
// A05 with its five tiles at five widths, in one browser, with an invented student. The picture
// is taken once the chosen tile moves and the other four are stills.
import { expect, test, type Page } from "@playwright/test";

const MASCOTS = ["cuy", "rex", "miso", "hop", "bao"];
type Face = HTMLElement & { mascot?: { ready: boolean; active: boolean } | null };

const tiles = (page: Page) =>
  page.evaluate(
    (ids) =>
      ids.map((id) => {
        const mascot = (document.getElementById(`pet-${id}`) as Face | null)?.mascot;
        return !mascot?.ready ? "waits" : mascot.active ? "moves" : "still";
      }),
    MASCOTS,
  );

test.skip(({ browserName }) => browserName !== "chromium", "one browser's pictures are looked at");

for (const width of [375, 768, 1024, 1280, 1440]) {
  test(`A05 at ${width} pixels, a mascot chosen`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/api/account", (route) =>
      route.fulfill({
        json: { signed_in: true, students: [{ id: "synthetic", name: "Lucía", language: "es", mascot: "cuy", interests: ["dinosaurios"] }] },
      }),
    );
    await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
    await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
    await page.goto("./");
    await page.locator(".student-go").first().click();
    await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
    await page.waitForTimeout(1300);
    await expect.poll(() => tiles(page), { timeout: 20_000 }).toEqual(["moves", "still", "still", "still", "still"]);
    await page.screenshot({ path: testInfo.outputPath(`a05-${width}-first.png`), fullPage: true });
    // Another is chosen: it moves, and the cuy rests again.
    await page.locator("#pet-name-miso").click();
    await expect.poll(() => tiles(page)).toEqual(["still", "still", "moves", "still", "still"]);
    await page.screenshot({ path: testInfo.outputPath(`a05-${width}-chosen.png`), fullPage: true });
  });
}
