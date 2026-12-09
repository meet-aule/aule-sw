// A synthetic family adds a child. Only the name screen may send the answers.
import { expect, test, type Page } from "@playwright/test";

async function openConsent(page: Page, language: "es" | "en") {
  const saved: { consent: boolean; remembers: boolean; keeps_transcripts: boolean }[] = [];
  const student = { id: "synthetic", name: "Luz" };
  await page.route("**/api/account", (route) => route.fulfill({
    json: { signed_in: true, students: saved.length ? [student] : [] },
  }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student", (route) => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: student });
  });
  await page.goto(`./?lang=${language}`);
  await expect(page.locator("#p04-title")).toHaveText(
    language === "es" ? "Antes de empezar, tu autorización" : "Before we start, your authorisation",
  );
  return saved;
}

for (const [language, keepOnSave] of [["es", false], ["en", true]] as const) {
  test(`in ${language}, the name screen sends both retention choices as last chosen by the guardian`, async ({ page }) => {
    const saved = await openConsent(page, language);
    const permission = page.locator("#consent");
    const keep = page.locator("#keep");
    const next = page.locator("#consent-ok");
    await expect(permission).not.toBeChecked();
    await expect(keep).not.toBeChecked();
    await expect(next).toBeDisabled();
    // Opting in to retention alone cannot authorize creating the child.
    await keep.press("Space");
    await page.locator("#consent-form").evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(next).toBeVisible();
    await expect(next).toBeDisabled();
    await permission.press("Space");
    await next.click();
    await expect(page.locator("#child-name")).toBeVisible();
    await page.goBack();
    await expect(permission).toBeChecked();
    await expect(keep).toBeChecked();
    // A change after accepting must also apply when using the browser's Forward button.
    if (!keepOnSave) await keep.press("Space");
    await page.goForward();
    await page.locator("#child-name").fill("Luz");
    expect(saved).toEqual([]);
    await page.locator("#child-later").click();
    await expect(page.locator('section[data-screen="home"]')).toBeVisible();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ consent: true, remembers: keepOnSave, keeps_transcripts: keepOnSave });
    await page.locator("#add-student").click();
    await expect(permission).not.toBeChecked();
    await expect(keep).not.toBeChecked();
    await expect(next).toBeDisabled();
  });
}

test("revoking permission blocks Forward, and leaving an unfinished profile clears the draft", async ({ page }) => {
  const saved = await openConsent(page, "es");
  const permission = page.locator("#consent");
  const card = page.locator(".keep-card");
  const toggle = card.getByRole("button", { name: "Qué guardamos" });
  await expect(card.locator("#keep")).toBeVisible();
  await expect(card.getByRole("link", { name: "Política de privacidad" })).toBeVisible();
  await page.locator("#keep").press("Space");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#keep-panel")).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.press("Space");
  await expect(card.locator("#keep")).toBeChecked();
  await toggle.click();
  await permission.press("Space");
  await page.locator("#consent-ok").click();
  await expect(page.locator("#child-name")).toBeVisible();
  await page.goBack();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await permission.press("Space");
  await expect(page.locator("#consent-ok")).toBeDisabled();
  // Ticking again without submitting leaves the name screen guarded.
  await permission.press("Space");
  await expect(page.locator("#consent-ok")).toBeEnabled();
  await page.goForward();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#consent-ok")).toBeDisabled();
  await permission.press("Space");
  await page.reload();
  await expect(permission).not.toBeChecked();
  await expect(page.locator("#keep")).not.toBeChecked();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(saved).toEqual([]);
});
