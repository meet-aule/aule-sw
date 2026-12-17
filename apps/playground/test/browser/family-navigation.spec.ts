// The family's sidebar in each browser of playwright.config.ts (FIGMA.md D56): its links are
// addresses that Back, Forward and a reload keep, a payment's return opens billing, a link opened
// signed out leads to its page after the sign-in, and a 360 px phone keeps the page's width.
// Every account, plan and student here is made up.
import { expect, test, type Page } from "@playwright/test";

const family = { signed_in: true, name: "Familia de prueba", students: [{ id: "synthetic", name: "Alex", language: "es" }] };
const plans = { available: true, tiers: [
  { id: "paid", name: "Plan mensual", price_cents: 5900, sessions_per_week: 3 },
  { id: "hours", name: "Diez horas", price_cents: 2900, minutes_per_month: 600 },
] };
test.use({ locale: "es-PE" });

async function signedIn(page: Page, { team = false, notice = false } = {}) {
  let out = false;
  await page.route("**/api/account", (route) => route.fulfill({
    json: out ? { signed_in: false, google_client_id: null, providers: ["email"] } : { ...family, team },
  }));
  await page.route("**/api/signout", (route) => {
    out = true;
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  if (!notice) await page.addInitScript(() => localStorage.setItem("aule.cookies", "read"));
}

test("the sidebar keeps each page's address, the keyboard's focus and the browser's history in step", async ({ page }) => {
  await signedIn(page);
  await page.route("**/api/billing", (route) => route.fulfill({ json: { available: false } }));
  await page.goto("./?lang=es&page=account");
  const nav = page.getByRole("navigation", { name: "Familia" });
  const billing = nav.getByRole("link", { name: "Pagos", exact: true });
  const account = nav.getByRole("link", { name: "Cuenta", exact: true });
  await expect(account).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#account-title")).toBeFocused();
  await expect(page).toHaveTitle("Aule · Cuenta");
  await expect(page.locator("#team-panel")).toBeHidden();
  await expect(page.locator("#home-docs")).toHaveAttribute("href", /docs\?lang=es$/);
  await expect(billing).toHaveAttribute("href", /\?lang=es&page=billing$/);
  await billing.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#billing-title")).toBeFocused();
  await expect(billing).toHaveAttribute("aria-current", "page");
  await expect(account).not.toHaveAttribute("aria-current");
  await expect(page).toHaveURL(/\?lang=es&page=billing$/);
  await page.goBack();
  await expect(account).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/\?lang=es&page=account$/);
  await page.goForward();
  await expect(billing).toHaveAttribute("aria-current", "page");
  // A reload stays on the page, and Back from it still finds the one before.
  await page.reload();
  await expect(billing).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(account).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "Inicio", exact: true }).click();
  await expect(page.locator("#home-title")).toBeFocused();
  await expect(page).toHaveURL(/\?lang=es$/);
});

test("a payment's return asks the provider once and opens billing, in the page's language", async ({ page }) => {
  await signedIn(page, { team: true });
  const asked: string[] = [];
  await page.route("**/api/billing{,/refresh}", async (route) => {
    asked.push(new URL(route.request().url()).pathname.split("/").pop()!);
    await route.fulfill({ json: { available: false } });
  });
  // Where the provider sends a payment back, and where a plan's notice links.
  await page.goto("./?billing=return&lang=en");
  const nav = page.getByRole("navigation", { name: "Family" });
  await expect(nav.getByRole("link", { name: "Billing", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "My plan and payments" })).toBeVisible();
  await expect(page.locator("#team-panel")).toBeVisible();
  await expect(page.locator("#billing-state")).not.toBeEmpty();
  await expect(page).toHaveURL(/\?lang=en&page=billing$/);
  await page.reload();
  await expect(page.locator("#billing-state")).not.toBeEmpty();
  expect(asked).toEqual(["refresh", "billing"]);
});

test("a link to a family page opened signed out shows the sign-in alone, and leads to the page once signed in", async ({ page }) => {
  let entered = false;
  await page.route("**/api/account", (route) => route.fulfill({
    json: entered ? family : { signed_in: false, google_client_id: null, providers: ["email"] },
  }));
  await page.route("**/api/signin/email/start", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/signin/email/verify", (route) => {
    entered = true;
    return route.fulfill({ json: family });
  });
  await page.route("**/api/billing", (route) => route.fulfill({ json: plans }));
  await page.goto("./?page=billing");
  await expect(page.locator("#p01-title")).toBeVisible();
  await expect(page.locator("#family-sidebar")).toBeHidden();
  await expect(page.locator("#billing-panel")).toBeHidden();
  await expect(page).toHaveURL(/\?page=billing$/);
  await page.locator("#email-address").fill("family@example.test");
  await page.locator("#email-address").press("Enter");
  await page.locator("#email-code").fill("123456");
  await expect(page.locator("#billing-title")).toBeFocused();
  await expect(page.getByRole("group", { name: "Planes disponibles" }).getByRole("radio")).toHaveCount(2);
  await expect(page).toHaveURL(/\?page=billing$/);
});

test("signing out from the sidebar takes the account page off the address, so the next sign-in starts at the students", async ({ page }) => {
  await signedIn(page);
  await page.goto("./?page=account&lang=es");
  await page.locator("#family-sidebar").getByRole("button", { name: "Salir de la cuenta" }).click();
  await expect(page.locator("#p01-title")).toBeVisible();
  await expect(page.locator("#family-sidebar")).toBeHidden();
  await expect(page).toHaveURL(/\?lang=es$/);
});

test("the sidebar changes language with the account and signs out from home by keyboard", async ({ page }) => {
  await signedIn(page);
  await page.goto("./?page=account&lang=es");
  const sidebar = page.locator("#family-sidebar");
  await expect(sidebar.getByRole("button", { name: "Salir de la cuenta" })).toBeVisible();
  await page.locator("#account [data-language] summary").click();
  await page.locator('#account [data-code="en"]').click();
  await sidebar.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("#home-title")).toBeVisible();
  await sidebar.getByRole("button", { name: "Sign out" }).press("Enter");
  await expect(page.locator("#p01-title")).toBeVisible();
  await expect(sidebar).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL(/\/playground\/$/);
});

// Regression: #596, the sidebar had no sign-out and the cookie notice covered the last link on short screens.
test("sign-out stays at the foot of the sidebar while the links or the page scroll, clear of the cookie notice", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page, { team: true, notice: true });
  await page.goto("./?lang=es");
  const sidebar = page.locator("#family-sidebar");
  const exit = sidebar.getByRole("button", { name: "Salir de la cuenta" });
  await expect(exit).toBeVisible();
  const notice = page.locator("#cookies");
  await expect(notice).toBeVisible();
  const box = (await exit.boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(24);
  expect(box.y + box.height).toBeGreaterThanOrEqual(776);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  expect((await notice.boundingBox())!.x).toBeGreaterThanOrEqual(box.x + box.width);
  await page.setViewportSize({ width: 640, height: 320 });
  await expect(exit.getByText("Salir", { exact: true })).toBeVisible();
  await expect(page.locator("#team-panel")).toBeInViewport({ ratio: 1 });
  expect((await notice.boundingBox())!.x).toBeGreaterThanOrEqual((await sidebar.boundingBox())!.width);
  // At a narrow width the notice spans the bottom. Only the links need to scroll.
  await page.setViewportSize({ width: 360, height: 360 });
  const gap = () => exit.evaluate((button) => {
    const cookies = document.getElementById("cookies")!;
    return (cookies.hidden ? innerHeight : cookies.getBoundingClientRect().top) - button.getBoundingClientRect().bottom;
  });
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  expect(await gap()).toBeLessThanOrEqual(32);
  const initial = await exit.boundingBox();
  await page.locator("#team-panel").focus();
  await expect(page.locator("#team-panel")).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect(await exit.boundingBox()).toEqual(initial);
  await exit.click({ trial: true });
  await page.locator("#cookies-ok").click();
  await expect.poll(gap).toBeLessThanOrEqual(24);
  await expect(sidebar.getByRole("link", { name: "Inicio" })).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#team-panel")).toBeInViewport({ ratio: 1 });
});

test("a student's settings stay under «Inicio», and starting to study hides the sidebar", async ({ page }) => {
  await signedIn(page);
  await page.goto("./");
  const home = page.getByRole("link", { name: "Inicio", exact: true });
  await expect(home).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Configurar a Alex" }).click();
  await expect(page.locator("#editor-title")).toBeVisible();
  await expect(home).toHaveAttribute("aria-current", "location");
  await home.click();
  await expect(home).toHaveAttribute("aria-current", "page");
  await page.locator(".student-go").click();
  await expect(page.locator("html")).toHaveAttribute("data-surface", "ink");
  await expect(page.locator("#family-sidebar")).toBeHidden();
  await expect(page.locator("html")).not.toHaveAttribute("data-family");
});

// A phone 360 px wide, the narrowest the page is drawn for: the sidebar is a rail of icons.
test("on a 360 px phone the rail leaves each family page its width: nothing is cut off and every link is a whole target", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await signedIn(page, { team: true });
  await page.route("**/api/billing", (route) => route.fulfill({ json: {
    ...plans, payments: [{ amount_cents: 5900, currency: "PEN", status: "approved", approved_at: "2026-01-10T15:00:00Z" }],
  } }));
  for (const [address, title] of [["./", "#home-title"], ["./?page=billing", "#billing-title"], ["./?page=account", "#account-title"]]) {
    await page.goto(address);
    await expect(page.locator(title)).toBeVisible();
    if (title === "#billing-title") await expect(page.getByRole("group", { name: "Planes disponibles" }).getByRole("radio")).toHaveCount(2);
    const sizes = await page.evaluate(() => {
      const box = (element: Element) => element.getBoundingClientRect();
      const sidebar = document.getElementById("family-sidebar")!;
      const controls = [...sidebar.querySelectorAll<HTMLElement>("a, button")].filter((item) => !item.hidden);
      const shown = document.querySelector<HTMLElement>("section[data-screen]:not([hidden])")!;
      const visible = [...shown.querySelectorAll<HTMLElement>("*")].filter((element) => element.offsetParent !== null && !element.closest(".sr-only"));
      return {
        page: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
        rail: box(sidebar).width,
        // The widest a thing of the screen reaches, and where the screen itself starts and ends.
        reach: Math.max(...visible.map((element) => box(element).right)),
        screen: [box(shown).left, box(shown).right],
        controls: controls.map((item) => [box(item).width, box(item).height]),
        clipped: controls.filter((item) => item.scrollWidth > item.clientWidth).length,
      };
    });
    expect(sizes.page[0], `${address}: the page does not scroll sideways`).toBeLessThanOrEqual(sizes.page[1]);
    expect(sizes.rail, address).toBe(68);
    expect(sizes.screen, address).toEqual([68, 360]);
    expect(sizes.reach, `${address}: nothing reaches past the screen's edge`).toBeLessThanOrEqual(360);
    expect(sizes.controls, address).toHaveLength(6);
    for (const [width, height] of sizes.controls) {
      expect(width, address).toBeGreaterThanOrEqual(44);
      expect(height, address).toBeGreaterThanOrEqual(44);
    }
    expect(sizes.clipped, address).toBe(0);
  }
  // On the rail the two long names give way to short ones, which are then the links' names.
  await expect(page.locator("#home-docs")).toHaveAccessibleName("Docs (se abre en otra pestaña)");
  await expect(page.locator("#team-panel")).toHaveAccessibleName("Equipo");
});
