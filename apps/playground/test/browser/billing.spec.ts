import { expect, type Locator, test } from "@playwright/test";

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
