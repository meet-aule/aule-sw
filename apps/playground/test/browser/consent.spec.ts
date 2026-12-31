// A synthetic family adds a child: the consent, then what is kept on a screen of its own (D61).
// Only the name screen may send the answers.
import { expect, test, type Page } from "@playwright/test";

async function openConsent(page: Page, language: "es" | "en") {
  const saved: { consent: boolean; consent_locale?: string; remembers: boolean; keeps_transcripts: boolean }[] = [];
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
  await page.getByRole("button", { name: language === "es" ? "Agregar un alumno" : "Add a student" }).click();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#p04-title")).toHaveText(
    language === "es" ? "Antes de empezar, necesitamos tu autorización" : "Before we start, we need your authorisation",
  );
  return saved;
}

for (const language of ["es", "en"] as const) {
  test(`${language}: learning statistics need a separate, deliberate choice even when the student has no memory`, async ({ page }) => {
    const saved = await openConsent(page, language);
    await page.locator("#consent").check();
    await page.locator("#consent-ok").click();
    // Intentionally answer by keyboard. A second tap in the same place is ignored (D61).
    await expect(page.locator("#keep-no")).toBeVisible();
    await page.locator("#keep-no").press("Enter");
    await page.locator("#child-name").fill("Luz");
    await page.locator("#child-grade").selectOption("P4");
    const field = page.locator("#child-name-form .learning-statistics");
    await expect(field).not.toHaveAttribute("open");
    await field.locator("summary").click();
    await expect(field.locator("input:checked")).toHaveCount(0);
    await field.locator('[value="female"]').check();
    const consent = field.getByRole("checkbox");
    await expect(consent).not.toBeChecked();
    await consent.check();
    await field.locator('[value="male"]').check();
    await expect(consent).not.toBeChecked();
    await expect(field.locator("a")).toHaveAttribute("href", "https://meetaule.com/legal/privacy");
    if (language === "es") await consent.check();
    expect(saved).toHaveLength(0);
    await page.locator("#child-later").click();
    await expect(page.locator("#home-title")).toBeVisible();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ remembers: false, keeps_transcripts: false });
    if (language === "es") {
      expect(saved[0]).toMatchObject({ statistics: { sex: "male", granted: true, policy_version: "playground-statistics-v1", locale: "es-PE" } });
    } else expect(saved[0]).not.toHaveProperty("statistics");
  });
}

for (const [language, keepOnSave] of [["es", false], ["en", true]] as const) {
  test(`in ${language}, the consent comes alone, then what is kept, and the name screen sends the guardian's last answer and the language they read`, async ({ page }) => {
    const saved = await openConsent(page, language);
    const permission = page.locator("#consent");
    const next = page.locator("#consent-ok");
    const yes = page.locator("#keep-yes");
    const no = page.locator("#keep-no");
    // One box on P04, and nothing of what is kept yet.
    await expect(page.locator("#consent-form").getByRole("checkbox")).toHaveCount(1);
    await expect(page.locator("#consent-form").getByText(language === "es" ? "Qué guardamos" : "What we keep", { exact: true })).toHaveCount(0);
    await expect(permission).not.toBeChecked();
    await expect(next).toBeDisabled();
    await expect(page.locator("#consent-providers")).toContainText(language === "es" ? "proveedores en Estados Unidos" : "providers in the United States");
    // Sending the form without the box authorizes nothing.
    await page.locator("#consent-form").evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(next).toBeVisible();
    await expect(next).toBeDisabled();
    await permission.press("Space");
    await next.click();
    // What is kept: a question and two answers, neither chosen for the parent.
    await expect(page.locator("#p04-keep-title")).toHaveText(
      language === "es"
        ? "¿Activamos la memoria de Aule?"
        : "Turn on Aule’s memory?",
    );
    await expect(yes).toHaveText(language === "es" ? "Sí, guardar" : "Yes, save");
    for (const answer of [yes, no]) {
      await expect(answer).toHaveAccessibleDescription(
        language === "es"
          ? /gustos.*aprende.*cada conversación por escrito.*sin audio ni video.*Opcional.*Configurar/
          : /interests and progress.*each conversation as text.*without audio or video.*Optional.*Settings/,
      );
    }
    await expect(no).toHaveText(language === "es" ? "Ahora no" : "Not now");
    for (const answer of [yes, no]) await expect(answer).not.toHaveAttribute("aria-pressed");
    await expect(page.locator('section[data-screen="p04-keep"]').getByRole("link")).toBeVisible();
    const improve = page.locator("#keep-improve");
    await expect(improve).not.toBeChecked();
    await improve.press("Space");
    await expect(improve).toBeChecked();
    // A first answer, then Back and the other one: the last answer is the one saved. Given once the
    // question has settled: a tap where «Autorizo» was is not taken for its first 0.6 s (D61), and a
    // phone's «Sí, guardar» or «Ahora no» sits there.
    await page.waitForTimeout(700);
    await (keepOnSave ? no : yes).click();
    await expect(page.locator("#child-name")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#p04-keep-title")).toBeVisible();
    await (keepOnSave ? yes : no).click();
    await expect(page.locator("#child-name")).toBeVisible();
    // Back to P04 keeps the consent given; Forward goes on again.
    await page.goBack();
    await page.goBack();
    await expect(permission).toBeChecked();
    await page.goForward();
    await page.goForward();
    await page.locator("#child-name").fill("Luz");
    // Postponing the session still creates a profile, so it needs a grade too.
    const grade = page.locator("#child-grade");
    await expect(grade).toHaveValue("");
    await page.locator("#child-later").click();
    await expect(grade).toBeFocused();
    await expect(grade).toHaveAccessibleDescription(language === "es" ? "El grado es obligatorio." : "Grade is required.");
    expect(saved).toEqual([]);
    await grade.selectOption("P4");
    await page.locator("#child-later").click();
    await expect(page.locator('section[data-screen="home"]')).toBeVisible();
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toHaveProperty("statistics");
    // The box was ticked, and «Ahora no», said first or last, is a no to it too.
    expect(saved[0]).not.toHaveProperty("improvement");
    // One request makes the child and records the consent, in the locale of the language P04 was read in.
    expect(saved[0]).toMatchObject({
      grade: "P4", consent: true, consent_locale: language === "es" ? "es-PE" : "en-GB", remembers: keepOnSave, keeps_transcripts: keepOnSave,
    });
    await expect(page.locator("#student-list [data-student]")).toHaveCount(1);
    await expect(page.locator(".student-add canvas")).toHaveCount(0);
    await page.locator("#add-student").click({ position: { x: 20, y: 20 } });
    await expect(permission).not.toBeChecked();
    await expect(next).toBeDisabled();
  });
}

test("the box on improving Aule is sent only when the parent ticks it and saves", async ({ page }) => {
  const saved = await openConsent(page, "es");
  await page.locator("#consent").check();
  await page.locator("#consent-ok").press("Enter");
  await page.locator("#keep-improve").press("Space");
  await page.locator("#keep-yes").press("Enter");
  await page.locator("#child-name").fill("Luz");
  await page.locator("#child-grade").selectOption("P4");
  await page.locator("#child-later").click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(saved[0]).toMatchObject({ remembers: true, improvement: { granted: true, policy_version: "playground-improvement-v1", locale: "es-PE" } });
  await page.locator("#add-student").click({ position: { x: 20, y: 20 } });
  await page.locator("#consent").check();
  await page.locator("#consent-ok").press("Enter");
  await expect(page.locator("#keep-improve")).not.toBeChecked();
});

// #622 gave both actions a solid fill. The hierarchy must not hide the way to decline.
test("only saving is filled, and either choice is easy to tap on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const saved = await openConsent(page, "es");
  await page.locator("#consent").check();
  await page.locator("#consent-ok").click();
  const yes = page.locator("#keep-yes");
  const no = page.locator("#keep-no");
  await expect(yes).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const solid = await yes.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(no).not.toHaveCSS("background-color", solid);
  await expect(no).toHaveCSS("border-top-style", "solid");
  await expect(no).toHaveCSS("font-weight", "500");
  const privacy = page.locator('section[data-screen="p04-keep"]').getByRole("link");
  const notice = page.locator("#cookies");
  for (const [width, height] of [[375, 667], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await expect(notice).toBeVisible();
    for (const control of [page.locator("label:has(#keep-improve)"), privacy, yes, no]) {
      await expect(control).not.toBeFocused();
      await expect(control).toBeInViewport({ ratio: 1 });
      // Intersection with the viewport alone misses the fixed cookie notice.
      await expect.poll(async () => {
        const box = await control.boundingBox();
        const cookies = await notice.boundingBox();
        return !!box && !!cookies && box.height >= 44 && box.y + box.height <= cookies.y;
      }).toBe(true);
    }
  }
  await no.press("Enter");
  await expect(page.locator("#child-name")).toBeVisible();
  expect(saved).toEqual([]);
});

test("revoking permission blocks Forward, and signed-in consent stays out of tab storage", async ({ page }) => {
  const saved = await openConsent(page, "es");
  const permission = page.locator("#consent");
  await permission.press("Space");
  await page.locator("#consent-ok").click();
  const screen = page.locator('section[data-screen="p04-keep"]');
  await expect(screen.getByRole("link", { name: "Política de privacidad" })).toBeVisible();
  await page.goBack();
  await expect(page.locator("#p04-title")).toBeVisible();
  await permission.press("Space");
  await expect(page.locator("#consent-ok")).toBeDisabled();
  // Ticking again without submitting leaves the next screens guarded.
  await permission.press("Space");
  await expect(page.locator("#consent-ok")).toBeEnabled();
  await page.goForward();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#consent-ok")).toBeDisabled();
  // A box only ticked is not the tab's: a reload starts it empty.
  await permission.press("Space");
  await page.reload();
  await page.locator("#add-first").click();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(permission).not.toBeChecked();
  // Signed in, even a submitted permission belongs only to this load.
  await permission.press("Space");
  await expect(page.locator("#consent-ok")).toBeEnabled();
  await page.locator("#consent-ok").press("Enter");
  await expect(page.locator("#p04-keep-title")).toBeVisible();
  await page.reload();
  await page.locator("#add-first").click();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(permission).not.toBeChecked();
  await expect(page.locator("#consent-ok")).toBeDisabled();
  expect(saved).toEqual([]);
});

test("a double click on «Autorizo» leaves the question of what is kept unanswered", async ({ page }) => {
  const saved = await openConsent(page, "es");
  await page.locator("#consent").press("Space");
  // The second click lands where «Sí, guardar» comes up, on the screens wide enough to put it there.
  await page.locator("#consent-ok").dblclick();
  await expect(page.locator("#p04-keep-title")).toBeVisible();
  await page.waitForTimeout(700);
  await expect(page.locator("#p04-keep-title")).toBeVisible();
  await expect(page.locator("#child-name")).toBeHidden();
  // Answered on purpose, it goes on (by the keyboard: a tap where «Autorizo» was is still a repeat, D20).
  await page.locator("#keep-no").press("Enter");
  await expect(page.locator("#child-name")).toBeVisible();
  expect(saved).toEqual([]);
});

test("two quick taps on «Autorizo», each counted as a click of its own, leave the question unanswered", async ({ page }) => {
  const saved = await openConsent(page, "es");
  await page.locator("#consent").press("Space");
  // What a touch screen may send for a double tap: two clicks, neither counted as a double click's second.
  const box = await page.locator("#consent-ok").boundingBox();
  if (!box) throw new Error("«Autorizo» has no box");
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  // The question comes up on the first: the second lands on it at once, as a finger's would.
  await page.mouse.click(x, y);
  await page.mouse.click(x, y);
  await page.waitForTimeout(700);
  await expect(page.locator("#p04-keep-title")).toBeVisible();
  await expect(page.locator("#child-name")).toBeHidden();
  expect(saved).toEqual([]);
});
