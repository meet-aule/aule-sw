import { expect, test } from "@playwright/test";

test("summaries show the family's review as plain text and forget it when the family leaves", async ({ page }) => {
  const sample = "<b>Example</b>";
  await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Demo" }] } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/known", route => route.fulfill({ json: {
    practice: { revisit: [sample] }, sessions: [{ day: "2026-01-10", summary: sample, next: "Example" }],
  } }));
  await page.goto("./");
  await page.locator(".student-summaries").click();
  await expect(page.locator("#summary-list p").first()).toHaveText(sample);
  await expect(page.locator("#practice-revisit-list li")).toHaveText(sample);
  await expect(page.locator("#practice-revisit-list b, #summary-list b")).toHaveCount(0);
  await page.locator("#summaries-back").click();
  await expect(page.locator("#home-title")).toBeVisible();
  await expect(page.locator("#summary-list li")).toHaveCount(0);
});
