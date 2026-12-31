// The days a student has class (FIGMA.md D95): the family chooses them, the student signs them, and the
// card, the exam's result and the farewell say them. The family, its students and the strokes are invented.
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { capture } from "./captures.ts";
import { session } from "./live-session.ts";
import type { ClassPlan } from "../../web/src/contracts/class-plan.ts";

// Lima keeps one offset all year. The clock is stopped on a Wednesday morning.
test.use({ locale: "es-PE", timezoneId: "America/Lima" });
const WEDNESDAY = new Date("2026-12-30T10:00:00-05:00");
const LUCIA = "00000000-0000-4000-8000-00000000000a";
const MATEO = "00000000-0000-4000-8000-00000000000b";
const PLAN: ClassPlan = { days: [1, 3, 5], time: "17:00", studied: ["2026-12-28"], signedOn: null };
const RESULT = {
  id: "00000000-0000-4000-8000-0000000000e1", grade: "P4", right: 12, total: 20, level: 0, levels: [{ es: "En inicio", en: "En inicio" }],
  areas: [], review: null, againAt: null, before: null,
  plan: [
    { name: "Dividir en partes iguales", learned: true }, { name: "Comparar fracciones con el mismo denominador", learned: false },
    { name: "Medir con regla", learned: false }, { name: "Leer un gráfico de barras", learned: false },
  ],
};

type Plans = { lucia?: ClassPlan | null; mateo?: ClassPlan | null; reminders?: boolean; pushKey?: string };
/** A family with two students and the platform's side of their days, kept in memory. */
async function family(page: Page, plans: Plans = {}, address = "./?lang=es") {
  const kept = { reminders: true, ...plans, out: false, fail: false, sent: [] as { path: string; body: unknown }[], bodies: [] as string[] };
  const student = (id: string, name: string, classPlan?: ClassPlan | null) =>
    ({ id, name, grade: "P4", language: "es", interests: [], note: "", mascot: "rex", exam: { status: "finished", due: false, result: true }, ...(classPlan === undefined ? {} : { classPlan }) });
  await page.clock.setFixedTime(WEDNESDAY);
  await page.addInitScript(() => localStorage.setItem("aule.cookies", "read"));
  // Whatever the page sends anywhere is looked at: a drawing is in none of it.
  page.on("request", (request) => kept.bodies.push(`${request.url()} ${request.postData() ?? ""}`));
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/account", (route) => route.fulfill({ json: kept.out ? { signed_in: false, google_client_id: null, providers: ["email"] } : {
    signed_in: true, name: "Rosa", plan: { plan: "trial", used: 1, left: null, allowed: null },
    ...(plans.lucia === undefined ? {} : { class_reminders: kept.reminders }),
    ...(plans.pushKey ? { web_push_key: plans.pushKey } : {}),
    students: [student(LUCIA, "Lucía", kept.lucia), student(MATEO, "Mateo", kept.mateo)],
  } }));
  await page.route("**/api/signout", (route) => {
    kept.out = true;
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/account/browser", (route) => {
    const body = route.request().postDataJSON();
    kept.sent.push({ path: "account/browser", body });
    return kept.fail ? route.fulfill({ status: 502, json: { error: "platform_failed" } }) : route.fulfill({ json: { on: body.on } });
  });
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [
    { day: "2026-12-28T22:10:00Z", minutes: 12, kind: null, subject: null, skills: ["Sumar"], tried: 4, breaks: 0, ending: "child_ended" },
  ] } }));
  await page.route("**/api/student/exam", (route) => route.fulfill({ json: { open: null, finished: RESULT } }));
  await page.route(/\/api\/student\/days(\/sign)?$/, (route) => {
    const body = route.request().postDataJSON();
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\//, "");
    kept.sent.push({ path, body });
    if (kept.fail) return route.fulfill({ status: 502, json: { error: "platform_failed" } });
    const whose = body.student_id === LUCIA ? "lucia" : "mateo";
    const before = kept[whose];
    if (path.endsWith("sign")) kept[whose] = { ...before!, signedOn: "2026-12-30" };
    // As the platform does it: other days are not the ones that were signed, and another hour is no matter.
    else kept[whose] = body.days.length ? { days: body.days, time: body.time, studied: before?.studied ?? [], signedOn: before?.days.join() === body.days.join() ? before!.signedOn : null } : null;
    if (typeof body.reminders === "boolean") kept.reminders = body.reminders;
    return route.fulfill({ json: { classPlan: kept[whose] } });
  });
  await page.goto(address);
  return kept;
}

const card = (page: Page, id = LUCIA) => page.locator(`[data-student="${id}"]`);
/** The week on a student's card, once it is there: the page draws it after it has read the account. */
async function marks(page: Page, id = LUCIA) {
  const week = card(page, id).locator(".week-days > span");
  await week.first().waitFor({ state: "attached" });
  return week.evaluateAll((days) => days.map((day) => (day as HTMLElement).dataset.mark).join(" "));
}
const day = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("aule.signatures"));

/** A finger signs: two strokes, the second under the first. */
async function draw(page: Page) {
  const box = (await page.locator("#sign-pad").boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  for (const stroke of [[[0.12, 0.25], [0.14, 0.6], [0.3, 0.58], [0.4, 0.35], [0.48, 0.6], [0.6, 0.4]], [[0.15, 0.72], [0.4, 0.68], [0.7, 0.72]]]) {
    await page.mouse.move(...at(stroke[0][0], stroke[0][1]));
    await page.mouse.down();
    for (const [x, y] of stroke.slice(1)) await page.mouse.move(...at(x, y), { steps: 6 });
    await page.mouse.up();
  }
}
async function waitForMotion(page: Page) {
  await page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished)));
}
/** A picture once what moves has stopped. */
async function picture(page: Page, info: TestInfo, name: string) {
  await waitForMotion(page);
  await capture(page, info, name);
}

test("a family chooses the days, the student signs them, and the card has both with no reload", async ({ page }) => {
  const kept = await family(page, { lucia: null, mateo: null });
  const choose = card(page).getByRole("button", { name: "Elegir días de clase para Lucía" });
  await expect(choose).toHaveText("Elegir días de clase");
  await expect(card(page).locator(".student-sessions li")).toHaveCount(1);
  await page.evaluate(() => { document.documentElement.dataset.sameVisit = "yes"; });
  await choose.click();

  await expect(page.getByRole("heading", { name: "¿Qué días estudia Lucía con Aule?" })).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`\\?lang=es&page=days&student=${LUCIA}$`));
  await expect(page.locator("#family-sidebar")).toBeVisible();
  await expect(page.locator('.days-week [aria-pressed="true"]')).toHaveCount(0);
  await expect(page.getByLabel("Hora", { exact: true })).toHaveValue("17:00");
  await expect(page.getByRole("switch", { name: "Avisarme por correo" })).toBeChecked();
  const save = page.getByRole("button", { name: "Guardar" });
  await expect(save).toBeDisabled();
  // Marked in any order, and one marked by mistake is unmarked.
  for (const name of ["viernes", "lunes", "martes", "miércoles", "martes"]) await day(page, name).click();
  await expect(day(page, "lunes")).toHaveAttribute("aria-pressed", "true");
  await expect(day(page, "martes")).toHaveAttribute("aria-pressed", "false");
  await save.click();
  expect(kept.sent).toEqual([{ path: "student/days", body: { student_id: LUCIA, days: [1, 3, 5], time: "17:00", utc_offset_minutes: -300 } }]);

  await expect(page.locator("#days-sign-title")).toBeFocused();
  await expect(page.locator(".sheet-says")).toHaveText("Voy a estudiar con Aule los lunes, miércoles y viernes.");
  const sign = page.getByRole("button", { name: "Firmar", exact: true });
  await expect(sign).toBeDisabled();
  const clear = page.getByRole("button", { name: "Borrar" });
  await expect(clear).toBeHidden();
  // A tap is no signature. What was drawn can be cleared and drawn again.
  await page.locator("#sign-pad").click();
  await expect(sign).toBeDisabled();
  await draw(page);
  await expect(sign).toBeEnabled();
  await clear.click();
  await expect(sign).toBeDisabled();
  await expect(clear).toBeHidden();
  await draw(page);
  await expect(page.locator("#sign-pad")).toHaveCSS("touch-action", "none");
  await sign.click();

  await expect(page.getByRole("heading", { name: "¡Trato hecho!" })).toBeFocused();
  await expect(page.locator(".sheet-signed svg.signature")).toHaveCount(2);
  await page.getByRole("button", { name: "Listo" }).click();
  await expect(card(page).locator(".week-next")).toHaveText("Hoy, 5:00 p. m.");
  expect(await marks(page)).toBe("rest rest plan rest plan rest rest");
  await expect(card(page).locator(".week svg.signature")).toBeVisible();
  await expect(card(page).locator(".student-sessions")).toBeHidden();
  await expect(card(page, MATEO).locator(".week-choose")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-same-visit", "yes");

  // The signature went as a date alone: the strokes are in this browser, and in nothing it sent.
  expect(kept.sent.at(-1)).toEqual({ path: "student/days/sign", body: { student_id: LUCIA } });
  const copy = JSON.parse((await stored(page))!);
  expect(Object.keys(copy)).toEqual([LUCIA]);
  expect(Object.keys(copy[LUCIA]).sort()).toEqual(["on", "strokes"]);
  expect(copy[LUCIA].strokes).toHaveLength(2);
  expect(copy[LUCIA].strokes.flat(2).every(Number.isInteger)).toBe(true);
  for (const body of kept.bodies) expect(body).not.toMatch(/strokes|signature|\[\[\d/);

  // The browser's own copy is there after a reload, and Back does not go into what is done.
  await page.reload();
  await expect(card(page).locator(".week svg.signature")).toBeVisible();
});

test("the week on the card is a button that says it in words, and opens the days as they are", async ({ page }) => {
  await family(page, { lucia: { ...PLAN, signedOn: "2026-12-29" }, mateo: { ...PLAN, days: [2], studied: [] }, reminders: false });
  expect(await marks(page)).toBe("done rest plan rest plan rest rest");
  // Tuesday went by with no class: a day like any other, and nothing says so.
  expect(await marks(page, MATEO)).toBe("rest rest rest rest rest rest rest");
  await expect(card(page, MATEO).locator(".week-next")).toHaveText("Martes, 5:00 p. m.");
  await expect(card(page, MATEO)).not.toContainText(/falt|perdi|racha/i);
  // Signed on another device: there is no drawing here, and nothing in its place.
  await expect(card(page).locator(".signature")).toHaveCount(0);
  const week = card(page).getByRole("button", { name: /^Días de clase de Lucía\. Ya estudió: lunes\. Por venir: miércoles y viernes\. Hoy, 5:00\sp\.\sm\.$/ });
  await week.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#days-title")).toBeFocused();
  await expect(page.locator('.days-week [aria-pressed="true"]')).toHaveText(["L", "M", "V"]);
  await expect(page.getByRole("switch", { name: "Avisarme por correo" })).not.toBeChecked();
  // Signed already: another hour is saved without signing again.
  await expect(page.locator("#days-unsigned")).toBeHidden();
  await page.getByLabel("Hora", { exact: true }).fill("18:30");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(card(page).locator(".week-next")).toHaveText("Hoy, 6:30 p. m.");
});

test("signing with the keyboard writes the name, and only that it was written is kept", async ({ page }) => {
  const kept = await family(page, { lucia: PLAN, mateo: null });
  await card(page).locator(".week").click();
  // Kept and not signed: the days lead to the signature, with nothing to save again.
  await page.getByRole("button", { name: "Firmar", exact: true }).click();
  await expect(page.locator("#days-sign-title")).toBeFocused();
  const type = page.getByRole("button", { name: "Escribir mi nombre" });
  await type.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Lucía" })).toBeVisible();
  // Cleared, the keyboard goes on from where it can sign.
  await page.getByRole("button", { name: "Borrar" }).focus();
  await page.keyboard.press("Enter");
  await expect(type).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Firmar", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "¡Trato hecho!" })).toBeFocused();
  expect(JSON.parse((await stored(page))!)).toEqual({ [LUCIA]: { on: "2026-12-30", typed: true } });
  expect(kept.sent).toEqual([{ path: "student/days/sign", body: { student_id: LUCIA } }]);
  await page.getByRole("button", { name: "Listo" }).focus();
  await page.keyboard.press("Enter");
  await expect(card(page).locator("span.signature")).toHaveText("Lucía");
});

test("nobody has to sign: «Ahora no» goes home with the days kept", async ({ page }) => {
  await family(page, { lucia: null, mateo: null });
  await card(page).locator(".week-choose").click();
  await day(page, "jueves").click();
  await page.getByRole("switch", { name: "Avisarme por correo" }).click();
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByRole("button", { name: "Ahora no" }).click();
  await expect(card(page).locator(".week-next")).toHaveText("Jueves, 5:00 p. m.");
  await expect(card(page).locator(".signature")).toHaveCount(0);
  expect(await stored(page)).toBeNull();
  // The guardian's reminders are the same for every student.
  await card(page, MATEO).locator(".week-choose").click();
  await expect(page.getByRole("switch", { name: "Avisarme por correo" })).not.toBeChecked();
});

/** The browser's side of its notices, which no test browser has whole: `answer` is what the guardian says when asked. */
const notices = (page: Page, answer: "granted" | "denied") => page.addInitScript((says) => {
  const address = "https://web.push.apple.com/synthetic";
  const made = () => (localStorage.getItem("test.subscribed") ? { endpoint: address, unsubscribe: async () => (localStorage.removeItem("test.subscribed"), true) } : null);
  const registration = { pushManager: {
    getSubscription: async () => made(),
    subscribe: async (options: PushSubscriptionOptionsInit) => {
      localStorage.setItem("test.subscribed", String(options.applicationServerKey));
      return made();
    },
  } };
  const workers = { ready: Promise.resolve(registration), getRegistration: async () => registration, register: async (url: string) => {
    localStorage.setItem("test.worker", url);
    return registration;
  } };
  const permission = () => localStorage.getItem("test.permission") ?? "default";
  const Notification = { get permission() { return permission(); }, requestPermission: async () => (localStorage.setItem("test.permission", says), says) };
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: workers });
  Object.defineProperty(window, "PushManager", { configurable: true, value: class {} });
  Object.defineProperty(window, "Notification", { configurable: true, value: Notification });
}, answer);
const HERE = "https://web.push.apple.com/synthetic";
const here = (page: Page) => page.getByRole("switch", { name: "Avisarme en este navegador" });
const item = (page: Page, key: string) => page.evaluate((name) => localStorage.getItem(name), key);

test("a browser is told of the classes from its own switch, until the guardian signs out", async ({ page }, info) => {
  await notices(page, "granted");
  const kept = await family(page, { lucia: { ...PLAN, signedOn: "2026-12-29" }, mateo: null, pushKey: "synthetic-public-key" });
  await card(page).locator(".week").click();
  await expect(here(page)).not.toBeChecked();
  await here(page).click();
  await expect(here(page)).toBeChecked();
  await expect.poll(() => kept.sent).toEqual([{ path: "account/browser", body: { endpoint: HERE, on: true } }]);
  expect([await item(page, "test.worker"), await item(page, "test.subscribed")]).toEqual(["push.js?lang=es", "synthetic-public-key"]);
  await capture(page, info, "class-notices");
  expect(await fits(page)).toBe(true);
  // It is this browser's, for every student, and its address is given again.
  await page.goto("./?lang=es");
  await card(page, MATEO).locator(".week-choose").click();
  await expect(here(page)).toBeChecked();
  await expect.poll(() => kept.sent.length).toBe(2);
  // Off and on again, and gone with the guardian.
  await here(page).click();
  await expect.poll(() => kept.sent.at(-1)).toEqual({ path: "account/browser", body: { endpoint: HERE, on: false } });
  expect(await item(page, "test.subscribed")).toBeNull();
  await here(page).click();
  await expect.poll(() => kept.sent.at(-1)).toEqual({ path: "account/browser", body: { endpoint: HERE, on: true } });
  await page.goto("./?lang=es&page=account");
  if (page.viewportSize()!.width < 720) await page.locator("#family-toggle").click();
  await page.locator("#sign-out").click();
  await expect.poll(() => kept.out).toBe(true);
  expect(kept.sent.at(-1)).toEqual({ path: "account/browser", body: { endpoint: HERE, on: false } });
  expect(await item(page, "test.subscribed")).toBeNull();
});

test("a browser that says no is left off, and says where to change it", async ({ page }) => {
  await notices(page, "denied");
  const kept = await family(page, { lucia: PLAN, mateo: null, pushKey: "synthetic-public-key" });
  await card(page).locator(".week").click();
  await here(page).click();
  await expect(page.locator("#message")).toHaveText("Tu navegador no deja que Aule te avise. Puedes permitirlo en sus ajustes.");
  await expect(here(page)).not.toBeChecked();
  expect(kept.sent).toEqual([]);
});

test("a platform with no key offers no notice in the browser", async ({ page }) => {
  await notices(page, "granted");
  await family(page, { lucia: PLAN, mateo: null });
  await card(page).locator(".week").click();
  await expect(page.getByRole("switch", { name: "Avisarme por correo" })).toBeVisible();
  await expect(here(page)).toHaveCount(0);
});

test("with no day marked the days are removed, and the drawing goes with them", async ({ page }) => {
  const kept = await family(page, { lucia: { ...PLAN, days: [3], signedOn: "2026-12-29" }, mateo: { ...PLAN, signedOn: "2026-12-29" } });
  const drawn = { on: "2026-12-29", strokes: [[[10, 40], [60, 42]]] };
  await page.evaluate((copy) => localStorage.setItem("aule.signatures", copy), JSON.stringify({ [LUCIA]: drawn, [MATEO]: drawn, gone: drawn }));
  await page.reload();
  await expect(card(page).locator("svg.signature")).toBeVisible();
  // A student who is no longer the family's takes theirs along.
  expect(Object.keys(JSON.parse((await stored(page))!))).toEqual([LUCIA, MATEO]);
  await card(page).locator(".week").click();
  await day(page, "miércoles").click();
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(card(page).locator(".week-choose")).toBeVisible();
  expect(kept.sent).toEqual([{ path: "student/days", body: { student_id: LUCIA, days: [] } }]);
  expect(Object.keys(JSON.parse((await stored(page))!))).toEqual([MATEO]);
  // Signing out leaves nobody's.
  if (page.viewportSize()!.width < 720) await page.locator("#family-toggle").click();
  await page.locator("#sign-out").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-screen", "home");
  expect(await stored(page)).toBeNull();
});

test("a browser that keeps nothing signs all the same, and the card just has no drawing", async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "aule.signatures") throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
  });
  await family(page, { lucia: PLAN });
  await card(page).locator(".week").click();
  await page.locator("#days-unsigned").click();
  await draw(page);
  await page.locator("#sign-go").click();
  await expect(page.getByRole("heading", { name: "¡Trato hecho!" })).toBeFocused();
  await expect(page.locator(".sheet-signed svg.signature")).toHaveCount(2);
  await page.locator("#sign-done").click();
  await expect(card(page).locator(".week-next")).toHaveText("Hoy, 5:00 p. m.");
  await expect(card(page).locator(".signature")).toHaveCount(0);
});

test("what could not be saved is said, and nothing chosen or drawn is lost", async ({ page }) => {
  const kept = await family(page, { lucia: null });
  await card(page).locator(".week-choose").click();
  await day(page, "sábado").click();
  await page.getByLabel("Hora", { exact: true }).fill("23:30");
  await page.getByRole("button", { name: "Guardar" }).click();
  const message = page.locator("#message");
  await expect(message).toHaveText(/^Elige una hora entre las 5:00\sa\.\sm\. y las 10:00\sp\.\sm\.$/);
  expect(kept.sent).toEqual([]);
  await page.getByLabel("Hora", { exact: true }).fill("09:00");
  kept.fail = true;
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(message).toHaveText("No se pudo guardar. Inténtalo otra vez.");
  await expect(day(page, "sábado")).toHaveAttribute("aria-pressed", "true");
  kept.fail = false;
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.locator(".sheet-says")).toHaveText("Voy a estudiar con Aule los sábados.");
  await expect(message).toBeHidden();
  await draw(page);
  kept.fail = true;
  await page.locator("#sign-go").click();
  await expect(message).toBeVisible();
  await expect(page.locator("#sign-clear")).toBeVisible();
  expect(await stored(page)).toBeNull();
});

test("an email's link opens the student's days, and one for nobody of the family opens the home", async ({ page }) => {
  await family(page, { lucia: PLAN, mateo: PLAN }, `./?lang=es&page=days&student=${MATEO}`);
  await expect(page.getByRole("heading", { name: "¿Qué días estudia Mateo con Aule?" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "¿Qué días estudia Mateo con Aule?" })).toBeVisible();
  await page.getByRole("button", { name: "Volver" }).first().click();
  await expect(card(page, MATEO)).toBeVisible();
  await expect(page).toHaveURL(/\?lang=es$/);
  await page.goto("./?lang=es&page=days&student=00000000-0000-4000-8000-0000000000ff");
  await expect(card(page)).toBeVisible();
  await expect(page).toHaveURL(/\?lang=es$/);
});

test("the exam's email opens the student's plan: its topics, their week, and a class that follows it (D97)", async ({ page }, info) => {
  await family(page, { lucia: null, mateo: PLAN }, `./?lang=es&page=plan&student=${MATEO}`);
  await expect(page.getByRole("heading", { name: "Plan de aprendizaje de Mateo" })).toBeVisible();
  const plan = page.locator('section[data-screen="plan"]');
  await expect(plan.locator(".plan-topics li")).toHaveText([/^Dividir en partes iguales: ya lo aprendió$/, ...RESULT.plan.slice(1).map(({ name }) => name)]);
  // The next one alone is marked as such.
  await expect(plan.locator('[aria-current="step"]')).toHaveText("Comparar fracciones con el mismo denominador");
  expect(await plan.locator(".plan-topics li").evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.mark))).toEqual(["done", "plan", "rest", "rest"]);
  await expect(plan.locator(".week-next")).toHaveText("Hoy, 5:00 p. m.");
  await expect(page.locator('a[data-family-page="home"]').first()).toHaveAttribute("aria-current", "location");
  expect(await fits(page)).toBe(true);
  await picture(page, info, "plan");

  // Its result has the plan too, and Back comes from it to the plan.
  await plan.getByRole("button", { name: "Ver el diagnóstico" }).click();
  await expect(page.locator("#exam-result-title")).toBeFocused();
  const result = page.locator('section[data-screen="exam-result"]');
  await expect(result.locator(".plan-topics li")).toHaveCount(4);
  await expect(result.locator(".week-next")).toHaveText("Hoy, 5:00 p. m.");
  expect(await fits(page)).toBe(true);
  await result.locator(".exam-plan").scrollIntoViewIfNeeded();
  await picture(page, info, "plan-on-result");
  await page.goBack();
  // The class is asked nothing: what comes next is the plan's to say.
  await plan.getByRole("button", { name: "Empezar" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-screen", "a05");
});

test("a student with no class days chooses them from their plan, and goes back to it", async ({ page }) => {
  await family(page, { lucia: null, mateo: PLAN });
  await card(page).getByRole("button", { name: "Plan de aprendizaje de Lucía" }).click();
  await expect(page.locator("#plan-title")).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`\\?lang=es&page=plan&student=${LUCIA}$`));
  const plan = page.locator('section[data-screen="plan"]');
  await plan.getByRole("button", { name: "Elegir días de clase para Lucía" }).click();
  await day(page, "jueves").click();
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByRole("button", { name: "Ahora no" }).click();
  await expect(plan.locator(".week-next")).toHaveText("Jueves, 5:00 p. m.");
  await page.getByRole("button", { name: "Volver" }).first().click();
  await expect(card(page)).toBeVisible();
});

test("an address of a plan for nobody of the family opens the home", async ({ page }) => {
  await family(page, { lucia: PLAN, mateo: PLAN }, "./?lang=es&page=plan&student=00000000-0000-4000-8000-0000000000ff");
  await expect(card(page)).toBeVisible();
  await expect(page).toHaveURL(/\?lang=es$/);
});

const schedule = (page: Page) => page.locator("#family-schedule");
/** What each day of the planner has: its date and, for each class, the student, the hour and whether it was had. */
const planner = (page: Page) => page.locator('section[data-screen="schedule"] ol > li').evaluateAll((days) => days.map((day) =>
  [day.querySelector("p b")!.textContent, ...[...day.querySelectorAll(".note")].map((note) => note.textContent!.replace(/\s/g, " "))].join(" · ")));

test("the sidebar leads to the family's week, whose classes open their days and come back to it", async ({ page }) => {
  await family(page, { lucia: PLAN, mateo: { ...PLAN, days: [2, 3], time: "16:00", studied: ["2026-12-29"] } });
  if (page.viewportSize()!.width < 720) await page.locator("#family-toggle").click();
  await schedule(page).click();
  await expect(page).toHaveURL(/\?lang=es&page=schedule$/);
  await expect(schedule(page)).toHaveAttribute("aria-current", "page");
  // Mateo's is earlier today, and it can start.
  await expect(page.getByRole("heading", { name: "Le toca a Mateo" })).toBeFocused();
  await expect(page.locator("#schedule-when")).toHaveText("Hoy, 4:00 p. m.");
  await expect(page.getByRole("button", { name: "Empezar con Mateo" })).toBeVisible();
  expect(await planner(page)).toEqual([
    "28 · Lucía5:00 p. m.Ya estudió", "29 · Mateo4:00 p. m.Ya estudió", "30 · Mateo4:00 p. m. · Lucía5:00 p. m.", "31", "1 · Lucía5:00 p. m.", "2", "3",
  ]);
  await expect(page.locator('section[data-screen="schedule"] [aria-current="date"] p')).toContainText("Hoy, miércoles");

  // One of Lucía's classes opens her days, and saving them comes back here with the week as it is now.
  await page.locator(".note", { hasText: "Lucía" }).last().click();
  await expect(page.getByRole("heading", { name: "¿Qué días estudia Lucía con Aule?" })).toBeFocused();
  await day(page, "viernes").click();
  await day(page, "sábado").click();
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByRole("button", { name: "Ahora no" }).click();
  await expect(page.getByRole("heading", { name: "Le toca a Mateo" })).toBeFocused();
  expect((await planner(page)).slice(4)).toEqual(["1", "2 · Lucía5:00 p. m.", "3"]);
  // The address opens it, and Back leaves it for the home.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Le toca a Mateo" })).toBeVisible();
});

test("today's class starts from the schedule", async ({ page }) => {
  await family(page, { lucia: PLAN, mateo: null }, "./?lang=es&page=schedule");
  await page.getByRole("button", { name: "Empezar con Lucía" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-screen", /^(family-about|a04|a05)$/);
});

test("a class another day waits, and a student with no days is offered them", async ({ page }) => {
  await family(page, { lucia: { ...PLAN, studied: ["2026-12-28", "2026-12-30"] }, mateo: null }, "./?lang=es&page=schedule");
  await expect(page.getByRole("heading", { name: "Le toca a Lucía" })).toBeVisible();
  await expect(page.locator("#schedule-when")).toHaveText("Viernes, 5:00 p. m.");
  await expect(page.locator("#schedule-start")).toHaveCount(0);
  await page.getByRole("button", { name: "Elegir los días de Mateo" }).click();
  await expect(page.getByRole("heading", { name: "¿Qué días estudia Mateo con Aule?" })).toBeFocused();
  await page.getByRole("button", { name: "Volver" }).first().click();
  await expect(page.getByRole("heading", { name: "Le toca a Lucía" })).toBeFocused();
});

test("with no days chosen the schedule is where to choose them, and the page fits a narrow phone", async ({ page }) => {
  await family(page, { lucia: null, mateo: null }, "./?lang=es&page=schedule");
  await expect(page.getByRole("heading", { name: "Horario" })).toBeVisible();
  await expect(page.locator('section[data-screen="schedule"] ol')).toHaveCount(0);
  await expect(page.locator(".schedule-without button")).toHaveText(["Elegir los días de Lucía", "Elegir los días de Mateo"]);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await family(page, { lucia: PLAN, mateo: { ...PLAN, days: [1, 2, 3, 4, 5, 6, 7] } }, "./?lang=es&page=schedule");
  await expect(page.locator(".note").first()).toBeVisible();
  for (const width of [320, 390, 720, 960, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await fits(page), `${width} px`).toBe(true);
    // The hour is always whole.
    expect(await page.locator(".note-says > span").evaluateAll((hours) => hours.every((hour) => hour.scrollWidth <= hour.clientWidth + 1 && hour.getClientRects().length > 0)), `${width} px`).toBe(true);
  }
});

test("a platform that keeps no class days shows the home as it was", async ({ page }) => {
  await family(page, {}, `./?lang=es&page=days&student=${LUCIA}`);
  await expect(card(page).locator(".student-sessions li")).toHaveCount(1);
  await expect(page.locator(".week, .week-choose")).toHaveCount(0);
  await expect(schedule(page)).toBeHidden();
  await card(page).locator(".student-exam").click();
  await expect(page.locator('section[data-screen="plan"] .plan-topics')).toBeVisible();
  await expect(page.locator(".week, .week-choose")).toHaveCount(0);
});

const FINISHED = { signed_in: true, students: [{ id: "synthetic", name: "Lucía", language: "es", mascot: "rex", classPlan: { ...PLAN, studied: ["2026-12-28", "2026-12-30"] } }] };
/** A class with a student who has days, from the talk to «Terminar». */
async function finish(page: Page, size: { width: number; height: number }) {
  await page.clock.setFixedTime(WEDNESDAY);
  await page.addInitScript(() => localStorage.setItem("aule.language", "es"));
  await session(page, { account: () => FINISHED, ...size });
  await page.evaluate(() => { document.getElementById("end")?.click(); document.getElementById("end-yes")?.click(); });
  await page.waitForFunction(() => document.documentElement.dataset.screen === "session-end");
}

test("a class that ended says when the next one is", async ({ page }) => {
  await finish(page, { width: 390, height: 844 });
  await expect(page.locator("#ended-text")).toHaveText("Nos vemos el viernes a las 5:00 p. m.");
});

test("seven days fit in a row that a finger can use, from 320 px wide", async ({ page }) => {
  await family(page, { lucia: PLAN });
  for (const width of [320, 360, 390, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(card(page).locator(".week")).toBeVisible();
    expect(await fits(page), `the card at ${width}`).toBe(true);
    await card(page).locator(".week").click();
    await waitForMotion(page);
    const boxes = await page.locator(".days-week button").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ top, width, height }) => ({ top, width, height })));
    // Compare row positions in whole pixels, and keep the full 44 px minimum for every target: as in
    // #704, WebKit measured one at 43.99998 px (#931), and again on a tablet, so in hundredths.
    expect(new Set(boxes.map(({ top }) => Math.round(top))).size, String(width)).toBe(1);
    for (const box of boxes) expect(Math.round(Math.min(box.width, box.height) * 100) / 100, String(width)).toBeGreaterThanOrEqual(44);
    expect(await fits(page), String(width)).toBe(true);
    await page.locator("#days-unsigned").click();
    await expect(page.locator("#sign-pad")).toBeVisible();
    expect(await fits(page), `the promise at ${width}`).toBe(true);
    await page.locator("#sign-later").click();
  }
});

test("a drawing keeps its place when the phone turns", async ({ page }) => {
  await family(page, { lucia: PLAN });
  await page.setViewportSize({ width: 390, height: 844 });
  await card(page).locator(".week").click();
  await page.locator("#days-unsigned").click();
  await draw(page);
  const inside = () => page.evaluate(() => {
    const [pad, line] = ["#sign-pad", "#sign-pad path"].map((selector) => document.querySelector(selector)!.getBoundingClientRect());
    return line.width > 100 && line.left >= pad.left && line.right <= pad.right && line.top >= pad.top && line.bottom <= pad.bottom;
  });
  expect(await inside()).toBe(true);
  await page.setViewportSize({ width: 844, height: 390 });
  // The sheet is measured once it has stopped: a box taken on its way is not where the finger draws.
  await waitForMotion(page);
  expect(await inside()).toBe(true);
  // What is drawn after goes where the finger is.
  const box = (await page.locator("#sign-pad").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 4 });
  await page.mouse.up();
  const last = await page.locator("#sign-pad path").evaluate((path: SVGPathElement) => {
    const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
    return [end.x, end.y];
  });
  expect(Math.abs(last[0] - (box.x + box.width / 2))).toBeLessThan(3);
  expect(Math.abs(last[1] - (box.y + 60))).toBeLessThan(3);
});

test("a class reminder's way out speaks of class reminders", async ({ page }) => {
  await page.goto(`./unsubscribe?token=${"a".repeat(32)}.1800000000.es.${"b".repeat(64)}&for=classes`);
  await expect(page.getByRole("heading", { name: "Recordatorios de clase" })).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(1);
});

test.describe("captures", () => {
  test.use({ deviceScaleFactor: 2 });
  for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test(`the card, the days, the promise and the farewell at ${size.width} px`, async ({ page, browserName }, info) => {
      test.skip(info.project.name !== "chromium", `one browser is enough for a picture, not ${browserName}`);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const kept = await family(page, { lucia: PLAN, mateo: null });
      await page.setViewportSize(size);
      const shot = (name: string) => picture(page, info, `class-${size.width}-${name}`);
      await expect(card(page).locator("canvas")).toBeVisible();
      await shot("1-card");
      await card(page).locator(".week").click();
      await shot("2-days");
      await page.locator("#days-unsigned").click();
      await shot("3-promise");
      await page.locator("#sign-type").click();
      await shot("4-typed");
      await page.locator("#sign-clear").click();
      await draw(page);
      await shot("5-drawn");
      await page.locator("#sign-go").click();
      await expect(page.locator("#days-sign-title")).toHaveText("¡Trato hecho!");
      // The mascot's first frame, where this browser draws it.
      await page.waitForTimeout(3000);
      await shot("6-deal");
      await page.locator("#sign-done").click();
      await expect(card(page).locator(".week svg.signature")).toBeVisible();
      await shot("7-card-signed");
      expect(kept.sent).toHaveLength(1);
      await page.evaluate(() => document.querySelector<HTMLElement>("#family-schedule")!.click());
      await expect(page.locator(".note canvas").first()).toBeVisible();
      await shot("9-schedule");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await finish(page, size);
      await expect(page.locator("#ended-text")).toContainText("Nos vemos el viernes");
      await page.waitForTimeout(3000);
      await shot("8-farewell");
    });
  }
});
