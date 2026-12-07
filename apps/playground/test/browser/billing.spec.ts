import { expect, type Locator, test } from "@playwright/test";

test.use({ locale: "es-PE" });

// The menu scrolls on its own. Desktop WebKit clicks where a control was
// before that scroll had settled, so the control is brought to the middle of
// the menu first, at once.
async function settle(control: Locator): Promise<Locator> {
  await control.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  return control;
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
  await page.locator("#home-menu-toggle").click();
  await page.getByText("Mi plan y mis pagos", { exact: true }).click();
  const plans = page.getByRole("group", { name: "Planes disponibles" });
  const testPlan = plans.getByRole("radio", { name: /Prueba de pago.*S\/5/ });
  const monthly = plans.getByRole("radio", { name: /Plan mensual.*S\/59/ });
  const buy = page.getByRole("button", { name: "Continuar a Mercado Pago" });
  await expect(testPlan).not.toBeChecked();
  await expect(monthly).not.toBeChecked();
  await expect(buy).toBeDisabled();
  await monthly.check();
  await settle(page.getByRole("checkbox", { name: /renovación automática de S\/59/ })).then((box) => box.check());
  await expect(buy).toBeEnabled();
  await monthly.focus();
  await page.keyboard.press("ArrowRight");
  await expect(testPlan).toBeChecked();
  const consent = page.getByRole("checkbox", { name: /renovación automática de S\/5 cada mes/ });
  await expect(consent).not.toBeChecked();
  await expect(buy).toBeDisabled();
  await settle(consent).then((box) => box.check());
  const checkout = page.waitForRequest("**/api/billing/subscribe");
  await buy.click();
  expect((await checkout).postDataJSON()).toEqual({ accept_recurring: true, tier_id: "prueba-pago", language: "es" });
});

test("a month paid at once is chosen, consented to on its own and sent to its checkout", async ({ page }) => {
  await page.route("**/api/account", (route) => route.fulfill({
    json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es" }] },
  }));
  await page.route("**/api/billing", (route) => route.fulfill({ json: {
    available: true,
    tiers: [{ id: "paid", name: "Plan mensual", price_cents: 5900, sessions_per_week: 3 }],
  } }));
  await page.route("**/api/billing/month", (route) => route.fulfill({ json: {} }));
  await page.goto("./");
  await page.locator("#home-menu-toggle").click();
  await page.getByText("Mi plan y mis pagos", { exact: true }).click();
  const ways = page.getByRole("group", { name: "¿Cómo quieres pagar?" });
  await expect(ways.getByRole("radio", { name: /Suscripción con tarjeta/ })).toBeChecked();
  await ways.getByRole("radio", { name: /Pagar un mes/ }).check();
  const buy = page.getByRole("button", { name: "Continuar a Mercado Pago" });
  await expect(buy).toBeDisabled();
  await settle(page.getByRole("checkbox", { name: /Pago S\/59 por un mes/ })).then((box) => box.check());
  const checkout = page.waitForRequest("**/api/billing/month");
  await buy.click();
  expect((await checkout).postDataJSON()).toEqual({ accept_month: true, tier_id: "paid", language: "es" });
});
