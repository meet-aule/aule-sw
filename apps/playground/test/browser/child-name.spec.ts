// The synthetic family's profile form, including the native input, keyboard and two submit buttons.
import { expect, test, type Page } from "@playwright/test";

async function openName(page: Page, plan: string | object = "free", onSave?: (attempt: number) => Promise<string | void>) {
  const writes: { name: string; grade: string | null }[] = [];
  let student: { id: string; name: string; grade: string | null; interests: string[] } | undefined;
  await page.route("**/api/account", (route) => route.fulfill({
    json: { signed_in: true, students: student ? [student] : [], plan: typeof plan === "string" ? { plan } : plan },
  }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student", async (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    const error = await onSave?.(writes.length);
    if (error) return route.fulfill({ status: error === "not_signed_in" ? 401 : 422, json: { error } });
    student = { id: "demo", name: body.name, grade: body.grade, interests: [] };
    return route.fulfill({ json: student });
  });
  await page.goto("./?lang=en");
  await page.locator("#add-first").click();
  await authorize(page);
  await expect(page.locator("#child-name")).toBeVisible();
  return writes;
}

/**
 * P04's box and «Autorizo», then «Ahora no» on what is kept (D61): the way to the name. As a keyboard goes: on a
 * phone «Ahora no» sits where «Autorizo» was, and a tap there in the next screen's first moments is taken for a
 * repeat of the last (D20), as it should be.
 */
async function authorize(page: Page) {
  await expect(page.locator("#p04-title")).toBeVisible();
  await page.locator("#consent").press("Space");
  await expect(page.locator("#consent-ok")).toBeEnabled();
  await page.locator("#consent-ok").press("Enter");
  await expect(page.locator("#p04-keep-title")).toBeVisible();
  await page.locator("#keep-no").press("Enter");
}

test("name feedback, the required grade and Enter start the same single profile", async ({ page }) => {
  // Older Safari delivers a submit event without the button that sent it.
  await page.addInitScript(() => {
    Object.defineProperty(SubmitEvent.prototype, "submitter", { configurable: true, get: () => null });
  });
  const pending = Promise.withResolvers<void>();
  const writes = await openName(page, "free", () => pending.promise);
  const name = page.locator("#child-name");
  const note = page.locator("#child-name-typed");
  const grade = page.locator("#child-grade");
  await expect(grade).toHaveValue("");
  await expect(grade.locator("option")).toHaveCount(12);
  await name.press("Enter");
  await expect(page.locator("#child-name-error")).toBeVisible();
  await expect(name).toBeFocused();
  await name.fill("M");
  await expect(note).toBeHidden();
  await name.press("Enter");
  await expect(note).toHaveText("Write a name of 2 to 40 characters.");
  await name.fill("Mati2");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(note).toContainText("Use only letters");
  await page.locator("#child-start").click();
  await expect(name).toBeFocused();
  expect(writes).toEqual([]);
  await name.fill("Mati_Luz");
  await expect(note).toHaveText("Will be saved as: Mati Luz");
  await name.press("Enter");
  await expect(grade).toBeFocused();
  await expect(grade).toHaveAttribute("aria-invalid", "true");
  await expect(grade).toHaveAccessibleDescription("Grade is required.");
  expect(writes).toEqual([]);
  await grade.selectOption("P3");
  await expect(grade).not.toHaveAttribute("aria-invalid", "true");
  await expect(grade).not.toHaveAttribute("aria-describedby");
  await name.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  expect(writes).toEqual([]);
  try {
    await name.press("Enter");
    await expect(page.locator("#child-start")).toBeDisabled();
    await expect(page.locator("#child-later")).toBeDisabled();
    await page.locator("#child-name-form").evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toEqual({
      consent: true, consent_locale: "en-GB", name: "Mati Luz", grade: "P3", language: "en", interests: [], tone: "calido", note: "",
      remembers: false, keeps_transcripts: false,
    });
  } finally {
    pending.resolve();
  }
  // The guardian gets the optional questions, and then the student's first session comes straight: the web hands
  // nothing over, with no screen and no wait between (D72).
  await expect(page.locator("#family-about-title")).toHaveText("Tell us about Mati Luz");
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.locator("#a05-title")).toBeVisible();
  await expect(page.locator('section[data-screen="a02"]')).toHaveCount(0);
  expect(writes).toHaveLength(1);
});

test("«Done» on a new student's questions goes straight to their first session, even before the account has them", async ({ page }) => {
  await openName(page);
  // The account read right after making the student does not have them yet, as a slow platform may answer.
  let behind = false;
  await page.route("**/api/student", (route) => {
    behind = true;
    return route.fallback();
  });
  await page.route("**/api/account", (route) => {
    if (!behind) return route.fallback();
    behind = false;
    return route.fulfill({ json: { signed_in: true, students: [], plan: { plan: "free" } } });
  });
  const saves: unknown[] = [];
  await page.route("**/api/student/words", (route) => {
    const body = route.request().postDataJSON();
    if (body.about !== undefined) saves.push(body);
    return route.fulfill({ json: { about: "", hopes: "", care: "", voice: false } });
  });
  await page.locator("#child-name").fill("Renata");
  await page.locator("#child-grade").selectOption("P3");
  await page.locator("#child-start").click();
  const step = page.locator('section[data-screen^="family-"]:visible');
  await expect(page.locator("#family-about-title")).toHaveText("Tell us about Renata");
  await step.locator("textarea").fill("She asks why about everything");
  await step.locator("button.primary").click();
  await step.locator("button.primary").click();
  await expect(step.locator("button.primary")).toHaveText("Done");
  await step.locator("button.primary").click();
  await expect(page.locator("#a05-title")).toBeVisible();
  expect(saves).toHaveLength(1);
});

test("a plan with no sessions saves a cleaned paste, and a failed save can be retried", async ({ page }) => {
  const writes = await openName(page, "waitlist", async (attempt) => attempt === 1 ? "name_refused" : undefined);
  const save = page.locator("#child-start");
  await expect(save).toHaveText("Save");
  await expect(page.locator("#child-plan")).toBeVisible();
  await expect(page.locator("#child-later")).toBeHidden();
  await page.locator("#child-name").evaluate((input: HTMLInputElement) => {
    const value = "Ma\u200Bti\u202E";
    const paste = new Event("paste", { bubbles: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: () => value } });
    input.dispatchEvent(paste);
    input.value = value;
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
  });
  await expect(page.locator("#child-name-typed")).toContainText("invisible characters");
  await save.click();
  await expect(page.locator("#child-grade")).toBeFocused();
  expect(writes).toEqual([]);
  await page.locator("#child-grade").selectOption("S5");
  await save.click();
  await expect(page.locator("#message")).toContainText("Aule can't use that name");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator('section[data-screen="home"]')).toBeVisible();
  expect(writes).toHaveLength(2);
  for (const body of writes) expect(body).toMatchObject({ name: "Mati", grade: "S5" });
});

test("a new child can start their free diagnosis when the family's plan allows nothing else", async ({ page }) => {
  await openName(page, { plan: "none", allowed: 0, left: 0, free_diagnosis: true, card_trial_days: null });
  await expect(page.locator("#child-start")).toHaveText("Continue");
  await expect(page.locator("#child-later")).toBeVisible();
  await expect(page.locator("#child-plan")).toBeHidden();
  await page.locator("#child-name").fill("Mati");
  await page.locator("#child-grade").selectOption("P3");
  await page.locator("#child-start").click();
  await expect(page.locator("#family-about-title")).toHaveText("Tell us about Mati");
});

test("Back keeps an unfinished name and grade until the family returns home", async ({ page }) => {
  const writes = await openName(page);
  const name = page.locator("#child-name");
  const grade = page.locator("#child-grade");
  await name.fill("Mati_Luz");
  await grade.selectOption("P3");
  await page.goBack();
  await page.goBack();
  // Even a programmatic submit of the hidden name form requires submitted permission.
  await page.locator("#consent").press("Space");
  await page.locator("#child-name-form").evaluate((form: HTMLFormElement) => form.requestSubmit());
  await page.locator("#consent").press("Space");
  await page.locator("#child-name-form").evaluate((form: HTMLFormElement) => form.requestSubmit());
  // By the keyboard: on a phone «Ahora no» sits where «Autorizo» was (D20).
  await page.locator("#consent-ok").press("Enter");
  await expect(page.locator("#p04-keep-title")).toBeVisible();
  await page.locator("#keep-no").press("Enter");
  await expect(name).toHaveValue("Mati_Luz");
  await expect(grade).toHaveValue("P3");
  await page.goBack();
  await page.goBack();
  await page.locator("#consent-form [data-back]").click();
  await page.locator("#add-first").click();
  await authorize(page);
  await expect(name).toHaveValue("");
  await expect(grade).toHaveValue("");
  await expect(page.locator("#child-name-typed")).toBeHidden();
  expect(writes).toEqual([]);
});

test("a signed-in family's permission, name and grade cannot follow another account into this tab", async ({ page }) => {
  const writes = await openName(page);
  const name = page.locator("#child-name");
  const grade = page.locator("#child-grade");
  await name.fill("Mati_Luz");
  await grade.selectOption("P3");
  expect(await page.evaluate(() => sessionStorage.getItem("aule.new-child"))).toBeNull();
  // Another tab can replace the session before this one ever sees a signed-out response.
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, name: "Other", students: [] } }));
  await page.reload();
  await page.locator("#add-first").click();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#consent")).not.toBeChecked();
  await authorize(page);
  await expect(name).toHaveValue("");
  await expect(grade).toHaveValue("");
  expect(writes).toEqual([]);
});

async function resumeRegistration(page: Page) {
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: false, providers: ["email"] } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.goto("./?lang=en");
  await expect(page.locator('section[data-screen="p01"]')).toBeVisible();
  // The campaign entry that starts a signed-out registration is a separate change.
  const registration = { accepted: true, begunSignedOut: true, locale: "en-GB", name: "Luz", grade: "P3" };
  await page.evaluate((draft) => sessionStorage.setItem("aule.new-child", JSON.stringify({ ...draft, keep: true })), registration);
  await page.reload();
  await expect(page.locator('section[data-screen="p01"]')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("aule.new-child") ?? "null"))).toEqual(registration);
}

test("a signed-out registration survives a reload but a signed-in load discards it", async ({ page }) => {
  await resumeRegistration(page);
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students: [], plan: { plan: "free" } } }));
  await page.reload();
  await page.locator("#add-first").click();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#consent")).not.toBeChecked();
  expect(await page.evaluate(() => sessionStorage.getItem("aule.new-child"))).toBeNull();
  await authorize(page);
  await expect(page.locator("#child-name")).toHaveValue("");
  await expect(page.locator("#child-grade")).toHaveValue("");
});

test("signing in on the page moves a registration to memory and asks what to keep", async ({ page }) => {
  await resumeRegistration(page);
  const account = { signed_in: true, students: [], plan: { plan: "free" } };
  await page.route("**/api/account", (route) => route.fulfill({ json: account }));
  await page.route("**/api/signin/email/start", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/signin/email/verify", (route) => route.fulfill({ json: account }));
  await page.locator("#email-address").fill("family@example.test");
  await page.locator("#email-address").press("Enter");
  await page.locator("#email-code").fill("123456");
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#consent")).toBeChecked();
  expect(await page.evaluate(() => sessionStorage.getItem("aule.new-child"))).toBeNull();
  await page.locator("#consent-ok").press("Enter");
  await expect(page.locator("#p04-keep-title")).toBeVisible();
  await page.locator("#keep-no").press("Enter");
  await expect(page.locator("#child-name")).toHaveValue("Luz");
  await expect(page.locator("#child-grade")).toHaveValue("P3");
  await page.locator("#child-name").fill("Luz Ana");
  expect(await page.evaluate(() => sessionStorage.getItem("aule.new-child"))).toBeNull();
});

test("a late save cannot clear a fresh draft or hand the new visit to the child", async ({ page }) => {
  const first = Promise.withResolvers<void>();
  const writes = await openName(page, "free", async (attempt) => { if (attempt === 1) await first.promise; });
  const name = page.locator("#child-name");
  try {
    await name.fill("Luz");
    await page.locator("#child-grade").selectOption("P2");
    await page.locator("#child-start").click();
    await expect.poll(() => writes.length).toBe(1);
    await page.goBack();
    await page.goBack();
    await page.locator("#consent-form [data-back]").click();
    await page.locator("#add-first").click();
    await authorize(page);
    await name.fill("Ana");
    const returned = page.waitForResponse((response) => response.url().endsWith("/api/student"));
    first.resolve();
    await returned;
    await expect(name).toHaveValue("Ana");
    await expect(page.locator("#child-grade")).toHaveValue("");
    await page.locator("#child-grade").selectOption("S1");
    await page.locator("#child-later").click();
    await expect(page.locator('section[data-screen="home"]')).toBeVisible();
    expect(writes.map((body) => body.name)).toEqual(["Luz", "Ana"]);
  } finally {
    first.resolve();
  }
});

test("an expired sign-in clears the profile draft, in the tab too, and returns the guardian to sign-in", async ({ page }) => {
  const writes = await openName(page, "free", async () => "not_signed_in");
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: false, providers: ["email"] } }));
  await page.locator("#child-name").fill("Luz");
  await page.locator("#child-grade").selectOption("P1");
  await page.locator("#child-later").click();
  await expect(page.locator('section[data-screen="p01"]')).toBeVisible();
  await expect(page.locator("#child-name")).toHaveValue("");
  await expect(page.locator("#consent")).not.toBeChecked();
  expect(writes).toHaveLength(1);
  // Signed in again, a reload finds nothing of it kept.
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students: [], plan: { plan: "free" } } }));
  await page.reload();
  await page.locator("#add-first").click();
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#consent")).not.toBeChecked();
});
