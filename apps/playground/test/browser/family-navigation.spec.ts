import { expect, test, type Page } from "@playwright/test";

const family = { signed_in: true, students: [{ id: "fixture", name: "Alex", language: "es" }] };
test.use({ locale: "es-PE" });

async function account(page: Page, team = false) {
  await page.route("**/api/account", (route) => route.fulfill({ json: { ...family, team } }));
  await page.addInitScript(() => localStorage.setItem("aule.cookies", "read"));
}

test("the sidebar keeps page URLs, keyboard focus and browser history in step", async ({ page }) => {
  await account(page);
  await page.route("**/api/billing", (route) => route.fulfill({ json: { available: false } }));
  await page.goto("./?lang=es&page=account");
  const nav = page.getByRole("navigation", { name: "Navegación familiar" });
  const billing = nav.getByRole("link", { name: "Pagos", exact: true });
  const settings = nav.getByRole("link", { name: "Cuenta", exact: true });
  await expect(settings).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: /Panel del equipo/ })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: /Documentación/ })).toHaveAttribute("href", /docs\?lang=es$/);
  await expect(billing).toHaveAttribute("href", /\?lang=es&page=billing$/);
  await billing.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#billing-title")).toBeFocused();
  await expect(billing).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/\?lang=es&page=billing$/);
  await page.goBack();
  await expect(settings).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(billing).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(billing).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(settings).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "Inicio" }).click();
  await expect(page.locator("#home-title")).toBeVisible();
  await expect(page).toHaveURL(/\?lang=es$/);
});

test("a provider return refreshes once and opens Billing directly", async ({ page }) => {
  await account(page, true);
  const requests: string[] = [];
  await page.route("**/api/billing{,/refresh}", async (route) => {
    requests.push(new URL(route.request().url()).pathname.split("/").pop()!);
    await route.fulfill({ json: { available: false } });
  });
  await page.goto("./?billing=return&lang=en");
  const nav = page.getByRole("navigation", { name: "Family navigation" });
  await expect(nav.getByRole("link", { name: "Team console" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Billing" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#billing-state")).not.toBeEmpty();
  await expect(page).toHaveURL(/\?lang=en&page=billing$/);
  await page.reload();
  await expect(page.locator("#billing-state")).not.toBeEmpty();
  expect(requests).toEqual(["refresh", "billing"]);
});

test("a signed-out deep link opens sign-in and keeps the family sidebar hidden", async ({ page }) => {
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: false, providers: ["email"] } }));
  await page.goto("./?page=billing");
  await expect(page.locator("#p01-title")).toBeVisible();
  await expect(page.locator("#family-sidebar")).toBeHidden();
  await expect(page.locator("#billing-panel")).toBeHidden();
});

test("a provider sign-in brings the family back to the linked account page", async ({ page }) => {
  let signedIn = false;
  await page.route("**/api/account", (route) => route.fulfill({
    json: signedIn ? family : { signed_in: false, providers: ["github"] },
  }));
  await page.route("**/api/signin/github/start", (route) => {
    signedIn = true;
    return route.fulfill({ contentType: "text/html", body: '<a href="/playground/">Return to Aule</a>' });
  });
  await page.goto("./?page=account");
  await page.locator("a[data-provider=github]").click();
  await page.getByRole("link", { name: "Return to Aule" }).click();
  await expect(page.locator("#account-title")).toBeVisible();
  await expect(page).toHaveURL(/\?page=account$/);
});

test("student settings stay within Home and starting study hides family navigation", async ({ page }) => {
  await account(page);
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.goto("./");
  const home = page.getByRole("link", { name: "Inicio", exact: true });
  await page.getByRole("button", { name: "Configurar a Alex" }).click();
  await expect(page.locator("#editor-title")).toBeVisible();
  await expect(home).toHaveAttribute("aria-current", "location");
  await home.click();
  await page.locator(".student-go").click();
  await expect(page.locator("html")).toHaveAttribute("data-surface", "ink");
  await expect(page.locator("#family-sidebar")).toBeHidden();
});
