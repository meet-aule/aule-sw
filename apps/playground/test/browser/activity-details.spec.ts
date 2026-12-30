import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { toTheStart } from "./lobby.ts";

const { words } = createRequire(import.meta.url)("../../web/src/first-steps.ts") as { words(key: string, language: string): string };

for (const language of ["es", "en"]) {
  test(`activity details keep the topic across subject changes and back navigation in ${language}`, async ({ page }) => {
    const subjects = ["matematica", "comunicacion", "ciencia", "personal_social", "ingles"];
    await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, subjects,
      students: [{ id: "synthetic", name: "Demo", subjects: ["ciencia"], language }] } }));
    await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [{ day: "2026-01-01" }] } }));
    await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
    await page.goto("./");
    await page.locator(".student-go").click();
    // The ink screens ignore taps for their first 300 ms after a navigation.
    await expect(page.locator("#a04-title")).toBeVisible();
    await page.waitForTimeout(350);
    await page.locator('[data-kind="explore"]').press("Enter");
    await expect(page.locator("#subject")).toHaveValue("ciencia");
    await page.locator("#topic").fill("Example");
    for (const subject of [...subjects, "other"]) {
      await page.locator("#subject").selectOption(subject);
      await expect(page.locator("#topic")).toHaveAttribute("placeholder", words(`topic_example_${subject}`, language));
      await expect(page.locator("#topic")).toHaveValue("Example");
    }
    await page.waitForTimeout(350);
    await page.locator("#details-next").click();
    await expect(page.locator("#a05-title")).toBeVisible();
    await page.locator("#lobby-back").press("Enter");
    await expect(page.locator("#topic")).toHaveValue("Example");
    await expect(page.locator("#subject")).toHaveValue("other");
  });
}

for (const edit of [false, true]) {
  test(`a linked practice sheet ${edit ? "loses its guided activity when edited" : "carries its guided activity into the session"}`, async ({ page }) => {
    const student = { id: "synthetic", name: "Demo", language: "es" };
    const sheet = "add-fractions";
    await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, subjects: ["matematica"], students: [student] } }));
    await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [] } }));
    await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
    await page.route("**/api/student/mascot", route => route.fulfill({ json: {} }));
    await page.route("**/api/session", route => route.fulfill({ status: 402, json: { error: "plan_limit", reason: "day_used" } }));
    await page.goto(`./?practice=${sheet}`);
    await page.locator(".student-go").click();
    const practice = page.locator("#kind-practice");
    await expect(practice).toBeVisible();
    await page.waitForTimeout(350);
    await practice.press("Enter");
    await expect(page.locator("#subject")).toHaveValue("matematica");
    const topic = page.locator("#topic");
    await expect(topic).not.toHaveValue("");
    if (edit) await topic.fill("An invented question");
    const requestedTopic = await topic.inputValue();
    await page.waitForTimeout(350);
    await page.locator("#details-next").press("Enter");
    await toTheStart(page, "text");
    await expect(page.locator("#join")).toBeVisible();
    await page.waitForTimeout(350);
    const posted = page.waitForRequest(request => request.url().endsWith("/api/session") && request.method() === "POST");
    await page.locator("#join").press("Enter");
    const body = (await posted).postDataJSON();
    expect(body.objective).toMatchObject({ kind: "explore", subject: "matematica", topic: requestedTopic });
    if (edit) expect(body).not.toHaveProperty("practice");
    else expect(body.practice).toBe(sheet);
  });
}
