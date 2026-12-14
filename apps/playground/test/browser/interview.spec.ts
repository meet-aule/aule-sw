import { expect, test, type Page } from "@playwright/test";

const student = { id: "synthetic", name: "Demo", grade: "P5", language: "es", tone: "calido", remembers: true, keepsTranscripts: false, relationship: "madre" };

async function openInterview(page: Page) {
  await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students: [student] } }));
  await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [] } }));
  await page.goto("./");
  await page.locator("[data-interview]").click();
  await expect(page.locator("#p05-title")).toBeVisible();
}

test("the family can postpone the interview and start it again from home", async ({ page }) => {
  await openInterview(page);
  await expect(page.locator("#interview-voice")).toHaveCount(0);
  await page.locator("#interview-later").click();
  await expect(page.locator("#home-title")).toBeVisible();
  await page.locator("[data-interview]").click();
  await page.locator("#interview-start").click();
  await expect(page.locator("#p06-grade-title")).toBeVisible();
});

test("the current grade is selected and the family can skip it or choose a new one", async ({ page }) => {
  await openInterview(page);
  await page.locator("#interview-start").click();
  await expect(page.locator('[data-grade="P5"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator("#grade-skip").click();
  await page.locator('section[data-screen="p06"] [data-back]').click();
  await expect(page.locator('[data-grade="P5"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-grade="P6"]').click();
  await expect(page.locator("#p06-title")).toBeVisible();
});

test("skipping the expectation discards the edit and submitting normalizes the note", async ({ page }) => {
  await openInterview(page);
  await page.locator("#interview-start").click();
  await page.locator("#grade-skip").click();
  await page.locator("#expect").fill("discard");
  await page.locator("#expect-skip").click();
  await page.locator('section[data-screen="p07"] [data-back]').click();
  await expect(page.locator("#expect")).toHaveValue("");
  await page.locator("#expect").fill("  más lectura  ");
  await page.locator('#expect-form button[type="submit"]').click();
  await page.locator('section[data-screen="p07"] [data-back]').click();
  await expect(page.locator("#expect")).toHaveValue("más lectura");
});

test("finishing the interview reads the current consents before saving the grade, note and interests", async ({ page }) => {
  const calls: string[] = [];
  await page.route("**/api/student/read", route => {
    calls.push("read");
    return route.fulfill({ json: student });
  });
  await page.route("**/api/student/save", route => {
    calls.push("save");
    expect(route.request().postDataJSON()).toEqual({
      student_id: student.id, name: student.name, language: student.language, tone: student.tone,
      grade: "P6", interests: ["deportes", "ajedrez"], note: "más lectura",
      remembers: true, keeps_transcripts: false, relationship: student.relationship,
    });
    return route.fulfill({ json: {} });
  });
  await openInterview(page);
  await page.locator("#interview-start").click();
  await page.locator('[data-grade="P6"]').click();
  await page.locator("#expect").fill("  más lectura  ");
  await page.locator('#expect-form button[type="submit"]').click();
  await page.locator('#likes label').first().click();
  await page.locator("#likes-more").fill("Ajedrez");
  await page.locator('#likes-form button[type="submit"]').click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(calls).toEqual(["read", "save"]);
});
