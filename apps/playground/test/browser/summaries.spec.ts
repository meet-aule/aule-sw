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

// #597: inserting a new summary must not move an open report to another session.
test("a new summary appears automatically and leaves an earlier report open", async ({ page }) => {
  await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Demo" }] } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
  const previous = { day: "2026-01-10", summary: "Comparó fracciones.", session_id: "earlier" };
  const newest = { day: "2026-01-11", summary: "Sumó medios y cuartos.", session_id: "latest" };
  const release = Promise.withResolvers<void>();
  let reads = 0;
  await page.route("**/api/student/known", async route => {
    expect(route.request().postDataJSON()).toEqual({ student_id: "synthetic", scope: "summaries" });
    const pending = ++reads === 1;
    if (!pending) await release.promise;
    await route.fulfill({ json: { pending, sessions: pending ? [previous] : [newest, previous] } });
  });
  await page.goto("./?lang=es");
  await page.locator(".student-summaries").click();
  await expect(page.locator("#summaries-status")).toContainText("preparando");
  const earlier = page.locator("#summary-list > li").filter({ hasText: previous.summary });
  await earlier.locator(".ai-report-open").click();
  await expect(earlier.locator(".ai-report-reasons")).toBeVisible();
  release.resolve();
  await expect(page.locator("#summary-list > li > p")).toHaveText([newest.summary, previous.summary], { timeout: 10000 });
  await expect(page.locator("#summaries-status")).toHaveText("Tu resumen está listo.");
  await expect(earlier.locator(".ai-report-reasons")).toBeVisible();
  await expect(page.locator("#summary-list > li").first().locator(".ai-report-open")).toHaveAttribute("aria-expanded", "false");
  expect(reads).toBe(2);
});
