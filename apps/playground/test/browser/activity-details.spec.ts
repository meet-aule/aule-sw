import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";

const { words } = createRequire(import.meta.url)("../../web/src/first-steps.js") as { words(key: string, language: string): string };

for (const language of ["es", "en"]) {
  test(`activity details keep the topic across subject changes and back navigation in ${language}`, async ({ page }) => {
    const subjects = ["matematica", "comunicacion", "ciencia", "personal_social", "ingles"];
    await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, subjects,
      students: [{ id: "synthetic", name: "Demo", subjects: ["ciencia"], language }] } }));
    await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [{ day: "2026-01-01" }] } }));
    await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
    await page.goto("./");
    await page.locator(".student-go").click();
    await page.locator('[data-kind="explore"]').click();
    await expect(page.locator("#subject")).toHaveValue("ciencia");
    await page.locator("#topic").fill("Example");
    for (const subject of [...subjects, "other"]) {
      await page.locator("#subject").selectOption(subject);
      await expect(page.locator("#topic")).toHaveAttribute("placeholder", words(`topic_example_${subject}`, language));
      await expect(page.locator("#topic")).toHaveValue("Example");
    }
    await page.locator("#details-next").click();
    await expect(page.locator("#a05-title")).toBeVisible();
    await page.locator("#lobby-back").click();
    await expect(page.locator("#topic")).toHaveValue("Example");
    await expect(page.locator("#subject")).toHaveValue("other");
  });
}
