import { expect, type Locator, type Page, test } from "@playwright/test";

test.use({ locale: "es-PE" });

// The consent is ticked as a keyboard does, which needs no position, and seen
// ticked: it sat low in a menu that scrolled on its own, where WebKit's clicks
// (desktop and iPad) could land beside it, and the page keeps the same way in.
async function tick(box: Locator) {
  await box.focus();
  await box.page().keyboard.press("Space");
  await expect(box).toBeChecked();
}

test("the plan a family selects is the one it authorizes and sends to checkout", async ({ page }) => {
  await page.route("**/api/account", (route) => route.fulfill({
    json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es" }] },
  }));
  await page.route("**/api/billing", (route) => route.fulfill({ json: {
    available: true,
    tiers: [
      { id: "paid", name: "Plan mensual", price_cents: 5900, sessions_per_week: 3 },
      { id: "prueba-pago", name: "Prueba de pago", price_cents: 500, sessions_per_week: 3 },
    ],
  } }));
  await page.route("**/api/billing/subscribe", (route) => route.fulfill({ json: {} }));
  await page.goto("./");
  if (page.viewportSize()!.width < 720) await page.locator("#family-toggle").click();
  await page.getByRole("link", { name: "Pagos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mi plan y mis pagos" })).toBeFocused();
  const plans = page.getByRole("group", { name: "Planes disponibles" });
  const testPlan = plans.getByRole("radio", { name: /Prueba de pago.*S\/5/ });
  const monthly = plans.getByRole("radio", { name: /Plan mensual.*S\/59/ });
  const buy = page.getByRole("button", { name: "Continuar a Mercado Pago" });
  await expect(testPlan).not.toBeChecked();
  await expect(monthly).not.toBeChecked();
  await expect(buy).toBeDisabled();
  await monthly.check();
  await expect(page.getByRole("link", { name: "Términos y Condiciones" })).toHaveAttribute("href", "https://meetaule.com/legal/terms");
  await tick(page.getByRole("checkbox", { name: /renovación automática de S\/59/ }));
  await expect(buy).toBeEnabled();
  await monthly.focus();
  await page.keyboard.press("ArrowRight");
  await expect(testPlan).toBeChecked();
  const consent = page.getByRole("checkbox", { name: /renovación automática de S\/5 cada mes/ });
  await expect(consent).not.toBeChecked();
  await buy.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Marca esta casilla" })).toBeVisible();
  await expect(consent).toBeFocused();
  await tick(consent);
  const checkout = page.waitForRequest("**/api/billing/subscribe");
  await buy.focus();
  await page.keyboard.press("Enter");
  expect((await checkout).postDataJSON()).toEqual({ accept_recurring: true, tier_id: "prueba-pago", language: "es" });
});

test("a month paid at once is chosen, shown as paid once and sent to its checkout", async ({ page }) => {
  await page.route("**/api/account", (route) => route.fulfill({
    json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es" }] },
  }));
  await page.route("**/api/billing", (route) => route.fulfill({ json: {
    available: true,
    tiers: [{ id: "paid", name: "Plan mensual", price_cents: 5900, sessions_per_week: 3 }],
  } }));
  await page.route("**/api/billing/month", (route) => route.fulfill({ json: {} }));
  await page.goto("./");
  if (page.viewportSize()!.width < 720) await page.locator("#family-toggle").click();
  await page.getByRole("link", { name: "Pagos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mi plan y mis pagos" })).toBeFocused();
  const ways = page.getByRole("group", { name: "¿Cómo quieres pagar?" });
  await expect(ways.getByRole("radio", { name: /Suscripción mensual/ })).toBeChecked();
  await ways.getByRole("radio", { name: /Pagar un mes/ }).check();
  const buy = page.getByRole("button", { name: "Continuar a Mercado Pago" });
  await expect(page.locator("#billing-total")).toContainText("S/59, una sola vez");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  const checkout = page.waitForRequest("**/api/billing/month");
  await buy.focus();
  await page.keyboard.press("Enter");
  expect((await checkout).postDataJSON()).toEqual({ accept_month: true, tier_id: "paid", language: "es" });
});

// --- The free trial that asks for a card. Every account, date and amount is made up. ---

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const dayOf = (at: string, locale: string) => new Date(at).toLocaleDateString(locale, { day: "numeric", month: "long" });
const TIER = { id: "paid", name: "Plan mensual", price_cents: 6900, sessions_per_week: null, minutes_per_month: null };

/** «Pagos» opened from its address, as an email's link does, with what the platform answers: `plan` and `billing` as they are when each is read. */
async function openBilling(page: Page, plan: Record<string, unknown>, billing: Record<string, unknown>, address = "./?lang=es&page=billing") {
  await page.addInitScript(() => localStorage.setItem("aule.cookies", "read"));
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es" }], plan } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/billing{,/refresh}", (route) => route.fulfill({ json: billing }));
  await page.goto(address);
  await expect(page.locator("#billing-title")).toBeFocused();
}

for (const [lang, locale, words] of [
  ["es", "es-PE", {
    trial: (day: string) => `Hoy pagas S/ 0. El ${day} se cobran S/ 69, y luego S/ 69 cada mes. Si cancelas antes, no pagas nada.`,
    consent: (day: string) => `Autorizo que se cobren S/ 69 el ${day}, y luego S/ 69 cada mes. Si cancelo antes, no pago nada.`,
    start: "Empezar 7 días gratis", month: "Hoy pagas S/ 69, una sola vez. Si cancelas antes de 7 días, te devolvemos todo tu dinero.",
    way: /Pagar un mes/, card: /Suscripción mensual/, buy: "Continuar a Mercado Pago", changed: /^La oferta cambió/, alert: "Marca esta casilla",
  }],
  ["en", "en-GB", {
    trial: (day: string) => `Today you pay S/ 0. On ${day} S/ 69 is charged, and then S/ 69 every month. If you cancel before, you pay nothing.`,
    consent: (day: string) => `I authorize a charge of S/ 69 on ${day}, and then S/ 69 every month. If I cancel before, I pay nothing.`,
    start: "Start 7 free days", month: "Today you pay S/ 69, once. If you cancel before 7 days are up, we give all your money back.",
    way: /Pay for one month/, card: /Monthly subscription/, buy: "Continue to Mercado Pago", changed: /^The offer changed/, alert: "Tick this box",
  }],
] as const) {
  test(`the free days of a card are said and authorized before the button, in ${lang}, and an offer that changed is drawn again`, async ({ page }) => {
    const billing: Record<string, unknown> = { available: true, tiers: [TIER], subscription: null, payments: [], trial_days: 7, refund_until: null, refund_pending: false };
    await openBilling(page, { plan: "diagnosis", allowed: 0, left: 0, free_diagnosis: true, card_trial_days: 7, renews: false, tier: TIER }, billing, `./?lang=${lang}&page=billing`);
    const day = dayOf(inDays(7), locale);
    const trial = page.locator("#billing-trial");
    const start = page.getByRole("button", { name: words.start, exact: true });
    const consent = page.getByRole("checkbox", { name: words.consent(day), exact: true });
    await expect(trial).toHaveText(words.trial(day));
    await expect(start).toBeEnabled();
    await expect(consent).not.toBeChecked();
    await expect(page.locator("#billing-total")).toBeHidden();
    // Read before the box and the button, and nothing wider than the screen, from a small phone to a wide desk.
    for (const width of [320, 375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const [said, box, button] = await Promise.all([trial, page.locator("#billing-renewal"), start].map((part) => part.boundingBox()));
      expect(said!.y + said!.height, String(width)).toBeLessThanOrEqual(box!.y);
      expect(box!.y + box!.height, String(width)).toBeLessThanOrEqual(button!.y);
      expect(said!.x + said!.width, String(width)).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), String(width)).toBeLessThanOrEqual(width);
    }
    // The other way is paid today, needs no authorization and can be given back.
    await page.getByRole("radio", { name: words.way }).check();
    await expect(trial).toHaveText(words.month);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.locator("#billing-total")).toBeVisible();
    await expect(page.getByRole("button", { name: words.buy })).toBeEnabled();
    await page.getByRole("radio", { name: words.card }).check();

    await start.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: words.alert })).toBeVisible();
    await expect(consent).toBeFocused();
    await tick(consent);
    // The platform refuses other days than the ones it would give now.
    await page.route("**/api/billing/subscribe", (route) => {
      billing.trial_days = null;
      return route.fulfill({ status: 409, json: { error: "payment_unavailable" } });
    });
    const checkout = page.waitForRequest("**/api/billing/subscribe");
    await start.focus();
    await page.keyboard.press("Enter");
    expect((await checkout).postDataJSON()).toEqual({ accept_recurring: true, tier_id: "paid", trial_days: 7, language: lang });
    await expect(page.getByRole("status").filter({ hasText: words.changed })).toBeVisible();
    await expect(trial).toBeHidden();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    await expect(page.getByRole("button", { name: words.buy })).toBeEnabled();
    await expect(page.locator("#billing-total")).toBeVisible();
  });
}

test("a link from an email opens the free days' charge, and one press and its confirmation cancel it", async ({ page }) => {
  const ends_at = inDays(3);
  const day = dayOf(ends_at, "es-PE");
  const plan = { plan: "card_trial", used: 1, allowed: null, left: null, ends_at, renews: true, tier: TIER };
  const subscription = { status: "authorized", amount_cents: 6900, trial_days: 7, cancelled_at: null as string | null };
  const billing = { available: true, tiers: [TIER], subscription, payments: [], trial_days: null, refund_until: null, refund_pending: false };
  await openBilling(page, plan, billing);
  const status = page.locator("#billing-state");
  await expect(status).toHaveText(`Tus días gratis duran hasta el ${day}. Ese día se cobran S/ 69, y luego S/ 69 cada mes. Si cancelas antes, no pagas nada.`);
  await expect(page.locator("#billing-balance")).toHaveCount(0);
  await expect(page.locator("#billing-offer")).toBeHidden();
  await page.route("**/api/billing/cancel", (route) => {
    Object.assign(subscription, { status: "cancelled", cancelled_at: new Date().toISOString() });
    plan.renews = false;
    return route.fulfill({ json: billing });
  });
  const asked: string[] = [];
  page.once("dialog", (dialog) => { asked.push(dialog.message()); return dialog.accept(); });
  await page.getByRole("button", { name: "Cancelar renovación" }).click();
  await expect(status).toHaveText(`Cancelaste la renovación: no se te cobrará nada. Puedes usar Aule hasta el ${day}.`);
  expect(asked).toEqual([`¿Cancelar la renovación? No se te cobrará nada y puedes usar Aule hasta el ${day}.`]);
  await expect(page.getByRole("button", { name: "Cancelar renovación" })).toBeHidden();
  await page.reload();
  await expect(status).toHaveText(/^Cancelaste la renovación/);
});

test("inside the family app the free days say no price and no card, and can be cancelled", async ({ page }) => {
  const ends_at = inDays(3);
  const plan = { plan: "card_trial", used: 1, allowed: null, left: null, ends_at, renews: true, tier: TIER };
  await openBilling(page, plan, { available: true, tiers: [TIER], subscription: { status: "authorized", amount_cents: 6900, trial_days: 7 }, trial_days: null, refund_until: null, refund_pending: false },
    "./?lang=es&app=ios&page=billing");
  await expect(page.locator("#billing-state")).toHaveText(`Tus días gratis duran hasta el ${dayOf(ends_at, "es-PE")}. Ese día empieza tu plan mensual.`);
  await expect(page.getByRole("button", { name: "Cancelar renovación" })).toBeEnabled();
  await expect(page.locator("#billing-offer")).toBeHidden();
  expect(await page.locator("#billing-panel").innerText()).not.toMatch(/S\/|tarjeta|Mercado Pago/);
});

test("with the free days' sessions used up, the page says both when they come back and what is charged", async ({ page }) => {
  const plan = { plan: "card_trial", used: 3, allowed: 3, left: 0, ends_at: inDays(3), renews: true, tier: { ...TIER, sessions_per_week: 3 } };
  await openBilling(page, plan, { available: true, tiers: [TIER], subscription: { status: "authorized", amount_cents: 6900, trial_days: 7 }, trial_days: null, refund_until: null, refund_pending: false });
  await expect(page.locator("#billing-balance")).toHaveText(/Usaste tus 3 sesiones/);
  await expect(page.locator("#billing-state")).toHaveText(/Ese día se cobran S\/ 69/);
});

test("a month paid at once is given back with one press and its confirmation, and the page says how its money goes", async ({ page }) => {
  const plan: Record<string, unknown> = { plan: "paid", allowed: null, left: null, ends_at: inDays(28), renews: false, tier: TIER };
  const payment = { status: "approved", amount_cents: 6900, currency: "PEN", approved_at: new Date().toISOString() };
  const billing: Record<string, unknown> = { available: true, tiers: [TIER], subscription: null, payments: [payment], paid_until: inDays(28), trial_days: null, refund_until: inDays(6), refund_pending: false };
  await openBilling(page, plan, billing);
  const status = page.locator("#billing-state");
  const refund = page.getByRole("button", { name: "Cancelar y devolver mi dinero" });
  await expect(status).toHaveText(/^Pagado hasta el .* Si cancelas hasta el .*, te devolvemos todo tu dinero\.$/);
  await page.route("**/api/billing/refund", (route) => {
    Object.assign(billing, { refund_until: null, refund_pending: true });
    return route.fulfill({ json: billing });
  });
  page.once("dialog", (dialog) => dialog.dismiss());
  await refund.focus();
  await page.keyboard.press("Enter");
  await expect(refund).toBeEnabled();
  expect(billing.refund_pending).toBe(false);
  page.once("dialog", (dialog) => dialog.accept());
  await refund.click();
  await expect(status).toHaveText("Ya recibimos tu pedido. Tu dinero está en camino.");
  await expect(refund).toBeHidden();
  Object.assign(billing, { refund_pending: false, paid_until: null, payments: [{ ...payment, status: "refunded" }] });
  Object.assign(plan, { plan: "none", allowed: 0, left: 0, ends_at: null });
  await page.reload();
  await expect(status).toHaveText("Te devolvimos tu dinero.");
  await expect(page.locator("#billing-history")).toContainText("Reembolsado");
});
