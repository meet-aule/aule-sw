// One-off captures for the PR, not part of the suite: a synthetic family at five widths in two languages, on the two
// ways to a student's first screen, with nothing in between: a student just made (name, the family's questions,
// «Listo»), and the home's «Empezar».
import { expect, test, type Page } from "@playwright/test";

const SIZES: [number, number][] = [[375, 812], [768, 1024], [1024, 768], [1280, 800], [1440, 900]];

async function family(page: Page, lang: string, students: object[]) {
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, name: "Synthetic family", students, plan: { plan: "free" } } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.addInitScript(() => localStorage.setItem("aule.cookies", "read"));
  await page.goto(`./?lang=${lang}`);
}

/** Waits out the screen's arrival and the pictures it loads, so the capture is the screen at rest. */
async function settled(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1_200);
}

async function overflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

for (const lang of ["es", "en"]) {
  for (const [width, height] of SIZES) {
    test(`new student ${lang} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const students: object[] = [];
      await page.route("**/api/student", async (route) => {
        const body = route.request().postDataJSON();
        students.push({ id: "synthetic", name: body.name, grade: body.grade, language: lang, interests: [] });
        return route.fulfill({ json: students[0] });
      });
      await page.route("**/api/student/save", (route) => {
        const body = route.request().postDataJSON();
        return route.fulfill({ json: { id: "synthetic", name: "Alex", grade: "P3", language: lang, interests: body.interests, tone: body.tone, note: body.note } });
      });
      await family(page, lang, students);
      await page.locator("#add-first").click();
      await page.locator("#consent").press("Space");
      await page.locator("#consent-ok").press("Enter");
      await page.locator("#keep-no").press("Enter");
      await page.locator("#child-name").fill("Alex");
      await page.locator("#child-grade").selectOption("P3");
      await page.locator("#child-start").click();
      const step = page.locator('section[data-screen^="family-"]:visible');
      await expect(page.locator("#family-likes-title")).toBeVisible();
      await step.locator("label.chip").first().click();
      await step.locator("button.primary").click();
      await step.locator("label.pick").first().click();
      await step.locator("button.primary").click();
      await expect(page.locator("#family-tone-title")).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `captures/new-1-questions-${lang}-${width}.png`, fullPage: true });
      await step.locator("button.primary").click();
      await expect(page.locator("#a05-title")).toBeVisible();
      await expect(page.locator('section[data-screen="a02"]')).toHaveCount(0);
      await overflow(page);
      await settled(page);
      await page.screenshot({ path: `captures/new-2-lobby-${lang}-${width}.png`, fullPage: true });
    });

    test(`home start ${lang} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await family(page, lang, [{ id: "synthetic", name: "Alex", grade: "P3", language: lang, interests: ["fútbol"], tone: "calido", note: "" }]);
      await expect(page.locator(".student-go")).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `captures/home-1-start-${lang}-${width}.png`, fullPage: true });
      await page.locator(".student-go").click();
      await expect(page.locator("#a05-title")).toBeVisible();
      await overflow(page);
      await settled(page);
      await page.screenshot({ path: `captures/home-2-lobby-${lang}-${width}.png`, fullPage: true });
    });
  }
}
