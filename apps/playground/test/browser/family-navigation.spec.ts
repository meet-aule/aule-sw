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

async function openLinks(page: Page) {
  if (page.viewportSize()!.width < 720) await page.locator("#family-toggle").click();
}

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
  const billing = page.locator('[data-family-page="billing"]');
  const account = page.locator('[data-family-page="account"]');
  await expect(account).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#account-title")).toBeFocused();
  await expect(page).toHaveTitle("Aule · Cuenta");
  await expect(page.locator("#team-panel")).toBeHidden();
  await expect(page.locator("#home-docs")).toHaveAttribute("href", /docs\?lang=es$/);
  await expect(billing).toHaveAttribute("href", /\?lang=es&page=billing$/);
  await openLinks(page);
  await expect(nav).toBeVisible();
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
  await openLinks(page);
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
  await openLinks(page);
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
  await page.locator("#profile summary").click();
  await page.locator("#family-sidebar").getByRole("button", { name: "Salir de la cuenta" }).click();
  await expect(page.locator("#p01-title")).toBeVisible();
  await expect(page.locator("#family-sidebar")).toBeHidden();
  await expect(page).toHaveURL(/\?lang=es$/);
});

// WebKit on macOS includes links in the tab order with Option held down.
const tab = (browser: string) => browser === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

test("the sidebar changes language with the account and signs out from home by keyboard", async ({ page, browserName }) => {
  await signedIn(page);
  await page.goto("./?page=account&lang=es");
  const sidebar = page.locator("#family-sidebar");
  const trigger = sidebar.locator("#profile summary");
  await trigger.press("Enter");
  await expect(sidebar.getByRole("button", { name: "Salir de la cuenta" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.locator("#account [data-language] summary").click();
  await page.locator('#account [data-code="en"]').click();
  await expect(page.locator("#account-title")).toHaveText("My account");
  await expect(page.locator("#account-data summary")).toHaveText("My data");
  if (page.viewportSize()!.width < 720) {
    const toggle = sidebar.getByRole("button", { name: "Family menu" });
    await toggle.press("Enter");
    await page.keyboard.press(tab(browserName));
    await expect(sidebar.getByRole("link", { name: "Home", exact: true })).toBeFocused();
  } else {
    await trigger.focus();
    await page.keyboard.press("Shift+" + tab(browserName));
    await expect(page.locator("#home-docs")).toBeFocused();
    if (page.viewportSize()!.width < 1024) {
      await expect(page.locator("#family-hint")).toBeVisible();
      await expect(page.locator("#family-hint")).toHaveText("Documentation");
    } else {
      await expect(page.locator("#home-docs span").first()).toBeInViewport();
    }
  }
  await sidebar.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("#home-title")).toBeVisible();
  await trigger.press("Space");
  await sidebar.getByRole("button", { name: "Sign out" }).press("Enter");
  await expect(page.locator("#p01-title")).toBeVisible();
  await expect(sidebar).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL(/\/playground\/$/);
});

test("the sidebar names each icon on hover or keyboard focus and Escape dismisses the name in place", async ({ page, browserName, hasTouch }) => {
  await signedIn(page, { team: true });
  await page.setViewportSize({ width: 768, height: 800 });
  await page.goto("./?lang=es&page=account");
  const rail = page.locator("#family-sidebar");
  const hint = rail.locator("#family-hint");
  const items = rail.locator("nav a, #profile summary");
  const labels = ["Inicio", "Pagos", "Cuenta", "Documentación", "Panel del equipo", "Perfil"];
  await expect(items).toHaveCount(labels.length);
  await expect(hint).toBeHidden();
  for (const [index, name] of labels.entries()) {
    const item = items.nth(index);
    await expect(item).toHaveAccessibleName(index === 3 ? name + " (se abre en otra pestaña)" : name);
    expect(await item.locator("span.sr-only").first().evaluate((span) => span.getBoundingClientRect().width)).toBe(1);
  }
  if (hasTouch) {
    await items.first().tap();
    await expect(page.locator("#home-title")).toBeVisible();
    await expect(hint).toBeHidden();
    await items.last().tap();
    await rail.locator("#sign-out").tap();
    await expect(page.locator("#p01-title")).toBeVisible();
    return;
  }
  const before = await rail.boundingBox();
  for (const [index, name] of labels.entries()) {
    await items.nth(index).hover();
    await expect(hint).toBeVisible();
    await expect(hint).toHaveText(name);
    await expect(hint).toBeInViewport({ ratio: 1 });
    expect(await rail.boundingBox()).toEqual(before);
  }
  // Read the label under magnification without losing it in the gap.
  const text = (await hint.locator("span").boundingBox())!;
  await page.mouse.move(text.x + text.width / 2, text.y + text.height / 2, { steps: 24 });
  await expect(hint).toBeVisible();
  await page.mouse.move(text.x + text.width + 8, text.y);
  await expect(hint).toBeHidden();
  await items.first().focus();
  await page.keyboard.press(tab(browserName));
  await expect(items.nth(1)).toBeFocused();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("Pagos");
  await page.keyboard.press("Escape");
  await expect(hint).toBeHidden();
  await expect(items.nth(1)).toBeFocused();
  await items.first().hover();
  await expect(hint).toHaveText("Inicio");
  await page.keyboard.press(tab(browserName));
  await expect(hint).toHaveText("Cuenta");
  await expect(hint).toBeVisible();
});

test("account settings start closed and erasure needs both a valid email and explicit confirmation", async ({ page }) => {
  await signedIn(page);
  let requests = 0;
  await page.route("**/api/account/erase", (route) => {
    requests++;
    return route.fulfill({ json: {} });
  });
  await page.goto("./?lang=es&page=account");
  await expect(page.locator("#account-title")).toHaveText("Mi cuenta");
  await expect(page.locator("#account details[open]")).toHaveCount(0);
  const data = page.locator("#account-data");
  const email = page.locator("#erase-email");
  await expect(data.locator("p")).toBeHidden();
  await expect(email).toBeHidden();
  // Closing the language list must not move this target away between press and release.
  await page.locator("#account [data-language] summary").click();
  await expect(page.locator("#account [data-code=en]")).toBeVisible();
  await data.locator("summary").click();
  await expect(page.locator("#account [data-code=en]")).toBeHidden();
  await expect(data.locator("p")).toBeVisible();
  await expect(email).toBeHidden();
  await data.locator("summary").press("Space");
  await expect(data.locator("p")).toBeHidden();
  await page.locator("#account-erase summary").click();
  await expect(page.locator("#erase-warning")).toBeVisible();
  await email.fill("invalid");
  await email.press("Enter");
  await expect(page.locator("#erase-error")).toBeVisible();
  await expect(email).toBeFocused();
  await email.fill("family@example.test");
  const prompt = page.waitForEvent("dialog").then(async (dialog) => {
    const warning = dialog.message();
    await dialog.dismiss();
    return warning;
  });
  await page.locator("#erase button").click();
  expect(await prompt).toContain("No se puede deshacer.");
  await expect(email).toBeVisible();
  await openLinks(page);
  await page.locator('[data-family-page="home"]').click();
  await expect(page.locator("#home-title")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#account-title")).toBeVisible();
  await expect(page.locator("#account details[open]")).toHaveCount(0);
  await expect(email).toHaveValue("");
  await expect(page.locator("#erase-error")).toBeHidden();
  expect(requests).toBe(0);
});

// Regression: #596, the sidebar had no sign-out and the cookie notice covered the last link on short screens.
test("the profile with sign-out stays at the foot of the sidebar while the links or the page scroll, clear of the cookie notice", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page, { team: true, notice: true });
  await page.goto("./?lang=es");
  const sidebar = page.locator("#family-sidebar");
  const exit = sidebar.locator("#profile summary");
  await expect(exit).toBeVisible();
  const notice = page.locator("#cookies");
  await expect(notice).toBeVisible();
  const box = (await exit.boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(24);
  expect(box.y + box.height).toBeGreaterThanOrEqual(776);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  expect((await notice.boundingBox())!.x).toBeGreaterThanOrEqual(box.x + box.width);
  // Phones in either orientation have a top bar. Its menus scroll above the notice.
  for (const [width, height] of [[640, 320], [360, 360]]) {
    await page.setViewportSize({ width, height });
    await expect(exit).toBeInViewport({ ratio: 1 });
    await expect(sidebar.locator("#family-hint")).toBeHidden();
    const initial = await exit.boundingBox();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await exit.boundingBox()).toEqual(initial);
    await openLinks(page);
    await page.locator("#team-panel").focus();
    await expect(page.locator("#team-panel")).toBeInViewport({ ratio: 1 });
    const menuBottom = await page.locator("#family-links").evaluate(el => el.getBoundingClientRect().bottom);
    expect(menuBottom).toBeLessThanOrEqual((await notice.boundingBox())!.y);
    await exit.click();
    await expect(page.locator("#family-links")).toBeHidden();
    await sidebar.locator("#sign-out").click({ trial: true });
    await page.keyboard.press("Escape");
  }
  await page.locator("#cookies-ok").click();
  await openLinks(page);
  await expect(sidebar.getByRole("link", { name: "Inicio" })).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#team-panel")).toBeInViewport({ ratio: 1 });
});

test("a family can open an older profile without a grade and must choose one to save it", async ({ page }) => {
  await signedIn(page);
  const writes: unknown[] = [];
  await page.route("**/api/student/save", (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: "synthetic" } });
  });
  await page.goto("./?lang=es");
  await page.getByRole("button", { name: "Configurar a Alex" }).click();
  const grade = page.locator("#student-grade");
  await expect(grade).toHaveValue("");
  await expect(grade).not.toHaveAttribute("aria-invalid", "true");
  await page.locator("#save-student").click();
  await expect(grade).toBeFocused();
  await expect(grade).toHaveAccessibleDescription("El grado es obligatorio.");
  expect(writes).toEqual([]);
  await grade.selectOption("S2");
  await expect(grade).not.toHaveAttribute("aria-invalid", "true");
  await expect(grade).not.toHaveAttribute("aria-describedby");
  await page.locator("#save-student").click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(writes).toEqual([expect.objectContaining({ student_id: "synthetic", grade: "S2" })]);
});

test("a student's settings stay under «Inicio», and starting to study hides the sidebar", async ({ page }) => {
  await signedIn(page);
  await page.goto("./");
  const home = page.locator('[data-family-page="home"]');
  await expect(home).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Configurar a Alex" }).click();
  await expect(page.locator("#editor-title")).toBeVisible();
  await expect(home).toHaveAttribute("aria-current", "location");
  await openLinks(page);
  await home.click();
  await expect(home).toHaveAttribute("aria-current", "page");
  await page.locator(".student-go").click();
  await expect(page.locator("html")).toHaveAttribute("data-surface", "ink");
  await expect(page.locator("#family-sidebar")).toBeHidden();
  await expect(page.locator("html")).not.toHaveAttribute("data-family");
});

// The phone keeps the full width for the family and its cards.
test("the phone menu gives the page its full width and keeps every control within reach", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await signedIn(page, { team: true });
  await page.route("**/api/billing", (route) => route.fulfill({ json: {
    ...plans, payments: [{ amount_cents: 5900, currency: "PEN", status: "approved", approved_at: "2026-01-10T15:00:00Z" }],
  } }));
  for (const [address, title] of [["./", "#home-title"], ["./?page=billing", "#billing-title"], ["./?page=account", "#account-title"]]) {
    await page.goto(address);
    await expect(page.locator(title)).toBeVisible();
    if (title === "#billing-title") await expect(page.getByRole("group", { name: "Planes disponibles" }).getByRole("radio")).toHaveCount(2);
    const toggle = page.getByRole("button", { name: "Menú de familia" });
    const links = page.locator("#family-links");
    await expect(links).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(links).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(links).toBeHidden();
    await toggle.click();
    const sizes = await page.evaluate(() => {
      const box = (element: Element) => element.getBoundingClientRect();
      const sidebar = document.getElementById("family-sidebar")!;
      const controls = [...sidebar.querySelectorAll<HTMLElement>("nav a, #profile summary, #family-toggle")].filter((item) => !item.hidden);
      const shown = document.querySelector<HTMLElement>("section[data-screen]:not([hidden])")!;
      const visible = [...shown.querySelectorAll<HTMLElement>("*")].filter((element) => element.offsetParent !== null && !element.closest(".sr-only"));
      return {
        page: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
        bar: [box(sidebar).width, box(sidebar).height],
        // The widest a thing of the screen reaches, and where the screen itself starts and ends.
        reach: Math.max(...visible.map((element) => box(element).right)),
        screen: [box(shown).left, box(shown).right],
        controls: controls.map((item) => [box(item).width, box(item).height]),
        clipped: controls.filter((item) => item.scrollWidth > item.clientWidth).length,
      };
    });
    expect(sizes.page[0], `${address}: the page does not scroll sideways`).toBeLessThanOrEqual(sizes.page[1]);
    expect(sizes.bar, address).toEqual([360, 60]);
    expect(sizes.screen, address).toEqual([0, 360]);
    expect(sizes.reach, `${address}: nothing reaches past the screen's edge`).toBeLessThanOrEqual(360);
    expect(sizes.controls, address).toHaveLength(7);
    for (const [width, height] of sizes.controls) {
      expect(width, address).toBeGreaterThanOrEqual(44);
      expect(height, address).toBeGreaterThanOrEqual(44);
    }
    expect(sizes.clipped, address).toBe(0);
  }
  // The menu keeps the full names of the desktop links.
  await expect(page.locator("#home-docs")).toHaveAccessibleName("Documentación (se abre en otra pestaña)");
  await expect(page.locator("#team-panel")).toHaveAccessibleName("Panel del equipo");
});

// Synthetic siblings share a display name, but the actions continue to address distinct profiles.
test("the sidebar holds the allowance and the profile owns the one live legal footer at every width", async ({ page }) => {
  const plan = { plan: "paid", left: 2, allowed: 3, ends_at: "2027-01-03T12:00:00Z" };
  const students = ["Demo", "Demo", "A".repeat(40)].map((name, index) => ({
    id: "synthetic" + index, name, grade: index ? "P2" : null, interests: [], note: "", language: "es",
  }));
  await signedIn(page);
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students, plan } }));
  await page.goto("./?lang=es");
  const menu = page.locator("#profile-menu");
  const trigger = page.locator("#profile summary");
  await expect(page.locator("#student-list h3")).toHaveText(students.map(student => student.name));
  await expect(page.locator("main #plan-line, body > .site-footer, [data-interview]")).toHaveCount(0);
  await expect(page.locator("#family-sidebar #plan-line")).toHaveText("2 de 3 sesiones disponibles\nHasta el 3 de enero");
  await expect(page.locator("#builds")).toHaveCount(1);
  for (const width of [375, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(menu).toBeHidden();
    if (width < 1024) {
      await expect(trigger.locator("#plan-count")).toBeVisible();
      await expect(trigger.locator("#plan-count")).toHaveText("2/3");
    } else {
      await expect(page.locator("#family-plan")).toBeVisible();
      await expect(page.locator("#plan-period")).toHaveText("Cada 7 días");
    }
    await trigger.press("Enter");
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(menu.locator(".site-footer a")).toHaveText(["Aule", "Privacidad", "Términos", "Libro de Reclamaciones"]);
    await expect(menu.locator("#builds")).toBeVisible();
    await expect(page.locator("#family-plan")).toBeVisible();
    const fraction = await page.locator("#plan-meter").evaluate(meter =>
      meter.firstElementChild!.getBoundingClientRect().width / meter.getBoundingClientRect().width);
    expect(fraction).toBeCloseTo(2 / 3, 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await menu.locator("a").last().focus();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(menu).toBeHidden();
  }
  await trigger.click();
  await page.locator("#home-title").click();
  await expect(menu).toBeHidden();
  await page.locator('[data-student="synthetic1"] .student-go').click();
  await expect(page.locator("#family-likes-title")).toHaveText("¿Qué le gusta a Demo?");
  await expect(page.locator("body > .site-footer")).toBeVisible();
});

test("a guardian can correct or withdraw learning statistics independently of a missing grade", async ({ page }) => {
  await signedIn(page);
  const requests: unknown[] = [];
  await page.route("**/api/student/statistics", route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill({ json: body.statistics ? { granted: body.statistics.granted } : { sex: "male" } });
  });
  await page.goto("./?lang=es");
  await page.getByRole("button", { name: "Configurar a Alex" }).click();
  const field = page.locator("#student-editor .learning-statistics");
  await expect(field).toBeVisible();
  expect(requests).toHaveLength(0);
  await field.locator("summary").click();
  await expect(field.locator('[value="male"]')).toBeChecked();
  await field.locator('[value="female"]').check();
  await expect(field.locator(".primary")).toBeDisabled();
  await field.getByRole("checkbox").check();
  await field.locator(".primary").click();
  await expect(field.getByRole("status")).toContainText("Se guardaron");
  await field.locator(".danger").click();
  await expect(field.getByRole("status")).toContainText("borramos");
  await expect(field.locator(".danger")).toHaveCount(0);
  const consent = { policy_version: "playground-statistics-v1", locale: "es-PE" };
  expect(requests).toEqual([
    { student_id: "synthetic" },
    { student_id: "synthetic", statistics: { ...consent, granted: true, sex: "female" } },
    { student_id: "synthetic", statistics: { ...consent, granted: false } },
  ]);
});

// Regression: #671. WebKit could deliver the phone breakpoint change after Enter had opened the profile.
test("the profile stays open when the sidebar becomes the phone bar and back", async ({ page }) => {
  await signedIn(page);
  await page.route("**/api/account", route => route.fulfill({ json: {
    ...family, plan: { plan: "paid", left: 2, allowed: 3, ends_at: "2027-01-03T12:00:00Z" },
  } }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("./?lang=es");
  const trigger = page.locator("#profile summary");
  const menu = page.locator("#profile-menu");
  await trigger.press("Enter");
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(menu.locator("#plan-line")).toBeVisible();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("#family-profile > #family-plan")).toBeVisible();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(menu).toBeHidden();
});

// Regression: #671 moved the reason into the profile menu at compact widths.
test("blocked Start buttons share one visible explanation with the profile closed", async ({ browserName, page }) => {
  await signedIn(page);
  const plan = { plan: "paid", left: 0, allowed: 3, ends_at: "2027-01-03T12:00:00Z" };
  const students = [...family.students, { id: "synthetic-2", name: "Sam", language: "es" }];
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students, plan } }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("./?lang=en");
  const start = page.getByRole("button", { name: "Start with Alex" });
  const reason = page.locator(".student-start-notice");
  await expect(reason).toHaveCount(1);
  await expect(page.locator("#profile-menu")).toBeHidden();
  await expect(reason).toBeVisible();
  await expect(reason).toContainText("0 of 3 sessions left");
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(/0 of 3 sessions left/);
  const otherStart = page.getByRole("button", { name: "Start with Sam" });
  await expect(otherStart).toBeDisabled();
  await expect(otherStart).toHaveAccessibleDescription(/0 of 3 sessions left/);
  await expect(page.locator("#home-title")).toBeFocused();
  // WebKit uses Option-Tab to include buttons with its default tabbing preference.
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await start.click({ force: true });
  await expect(page.locator("#home-title")).toBeVisible();
  await expect(page.locator("#plan-count")).toHaveText("0/3");
  await page.locator("#profile summary").click();
  await expect(page.locator("#profile-menu #plan-line")).toContainText("0 of 3 sessions left");
  await expect(page.locator("#profile-menu #plan-meter span")).toHaveCSS("width", "0px");
  await expect(page.locator("#profile-menu .site-footer a").nth(1)).toHaveText("Privacy");
  await page.goto("./?lang=es");
  await expect(reason).toContainText("0 de 3 sesiones disponibles");
  await expect(page.locator(".student-go").first()).toHaveAccessibleDescription(/0 de 3 sesiones disponibles/);

  plan.left = 2;
  await page.reload();
  await expect(page.locator(".student-go").first()).toBeEnabled();
  await expect(page.locator(".student-go").first()).not.toHaveAttribute("aria-describedby");
  await expect(reason).toHaveCount(0);
});

test("the free tier notice appears when one session remains or the allowance runs out", async ({ page }) => {
  await signedIn(page);
  const plan = {
    plan: "granted", left: 2, allowed: 3, ends_at: "2027-01-03T12:00:00Z",
    tier: { name: "Plan gratuito", price_cents: 0, sessions_per_week: 3 },
  };
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, plan } }));
  await page.goto("./?lang=es");
  const start = page.locator(".student-go");
  const notice = page.locator("#student-start-notice");
  await expect(start).toBeEnabled();
  await expect(notice).toHaveCount(0);

  plan.left = 1;
  await page.reload();
  await expect(notice).toHaveText(/queda 1 sesión de 3.*se recupera a los 7 días/);
  await expect(start).toBeEnabled();
  await expect(start).toHaveAccessibleDescription(/se recupera a los 7 días/);

  plan.left = 0;
  await page.reload();
  await expect(notice).toHaveText(/ya usaste las 3 sesiones.*se recupera a los 7 días/);
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(/se recupera a los 7 días/);

  plan.plan = "waitlist";
  await page.reload();
  await expect(start).toBeDisabled();
  await expect(notice).toHaveCount(0);
  await expect(start).toHaveAccessibleDescription(/lista de espera/);
});

test("ten student cards keep distinct drawings and every action within reach", async ({ page }) => {
  const students = Array.from({ length: 10 }, (_, index) => ({
    id: "synthetic" + index, name: index === 0 ? "A".repeat(40) : "Demo", grade: "P2", language: "es",
  }));
  await signedIn(page);
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students } }));
  await page.goto("./?lang=es");
  const cards = page.locator("#student-list > li[data-student]");
  await expect(cards).toHaveCount(10);
  const drawings = await cards.locator("canvas.student-sketch").evaluateAll((nodes: HTMLCanvasElement[]) =>
    nodes.map(canvas => canvas.toDataURL()));
  expect(new Set(drawings).size).toBe(10);
  for (const width of [375, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await cards.evaluateAll(async nodes => {
      await document.fonts.ready;
      const boxes = nodes.map(node => node.getBoundingClientRect());
      return {
        columns: boxes.filter(box => box.top === boxes[0].top).length,
        fits: nodes.every((node, index) => {
          const box = boxes[index];
          const name = node.querySelector("h3")!.getBoundingClientRect();
          const sprite = node.querySelector<HTMLCanvasElement>("canvas.student-sketch")!;
          const drawing = sprite.getBoundingClientRect();
          const scale = drawing.width / sprite.width;
          if (![2, 3].includes(scale) || drawing.height !== scale * sprite.height) return false;
          return box.height >= 200 && box.right <= innerWidth && name.right <= drawing.left &&
            [...node.querySelectorAll("button")].every(button => {
              const rect = button.getBoundingClientRect();
              return rect.height >= 44 && rect.left >= box.left && rect.right <= box.right && rect.bottom <= box.bottom;
            });
        }),
      };
    });
    expect(layout, String(width)).toEqual({ columns: width < 760 ? 1 : 2, fits: true });
  }
  // The sidebar background spans all ten cards. The profile stays at the foot of the viewport.
  const sidebar = page.locator("#family-sidebar");
  expect(await sidebar.evaluate(side => Math.round(side.getBoundingClientRect().height))).toBe(await page.evaluate(() => document.documentElement.scrollHeight));
  const profile = sidebar.locator("#profile summary");
  const top = () => profile.evaluate(el => el.getBoundingClientRect().top);
  const before = await top();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  // Scroll positions are rounded to the device pixel, card heights can be fractional.
  expect(Math.abs(await top() - before)).toBeLessThan(1);
  await expect(profile).toBeInViewport({ ratio: 1 });
  await cards.last().getByRole("button", { name: "Configurar a Demo" }).click();
  await expect(page.locator("#student-grade")).toHaveValue("P2");
});

test("a remembered drawing appears quietly, while the local greeting survives session reads", async ({ page }) => {
  await signedIn(page);
  const atEleven = await page.evaluate(() => new Date(2026, 0, 6, 11, 11).getTime());
  await page.clock.setFixedTime(atEleven);
  const student = { ...family.students[0], interests: ["música"], remembers: true, sketch: "" };
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students: [student] } }));
  await page.goto("./?lang=es");
  const heading = page.locator("#home-title");
  const drawing = page.locator("#student-list .student-sketch");
  await expect(heading).toHaveText("11:11. ¿Quién pide un deseo?");
  const pixels = () => drawing.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const initial = await pixels();
  student.interests = ["fútbol"];
  await page.reload();
  await expect(heading).toHaveText("11:11. ¿Quién pide un deseo?");
  expect(await pixels()).toBe(initial);
  student.interests = [];
  student.sketch = "dinosaurios";
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [{ day: "2026-01-01", minutes: 6 }] } }));
  await page.goto("./?lang=en");
  await expect(page.locator(".student-sessions")).toBeVisible();
  await expect(heading).toHaveText("11:11. Who’s making a wish?");
  expect(await pixels()).not.toBe(initial);
  await expect(drawing).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator("#student-list")).not.toContainText("dinosaurios");
  await expect(page.locator("#student-list [data-student] button")).toHaveCount(3);
  await expect(page.locator(".card-interest, .student-favorite")).toHaveCount(0);
  await page.locator(".student-go").click();
  await expect(page.locator("#a05-title")).toBeVisible();
  await expect(page.locator("#family-likes-title")).toBeHidden();
});

test("an empty home draws Aule on a single translucent invitation and the whole card opens consent", async ({ page }) => {
  await signedIn(page);
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students: [] } }));
  await page.goto("./?lang=es");
  const card = page.getByRole("button", { name: "Agregar un alumno", exact: true });
  await expect(page.locator("#home-title")).toHaveText("¿A quién le damos la bienvenida?");
  await expect(card).toHaveCount(1);
  const sprite = card.locator("canvas");
  await expect(sprite).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() => sprite.evaluate((node: HTMLCanvasElement) => {
    const pixels = node.getContext("2d")!.getImageData(0, 0, node.width, node.height).data;
    const opacity = Number(getComputedStyle(node).opacity);
    return opacity > 0 && opacity < 1 && pixels.some(value => value !== 0);
  })).toBe(true);
  for (const width of [375, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const size = (await card.boundingBox())!;
    expect(size.width).toBeGreaterThan(300);
    expect(size.height).toBeGreaterThan(200);
    expect(size.x + size.width).toBeLessThanOrEqual(width);
  }
  await card.click({ position: { x: 20, y: 20 } });
  await expect(page.locator("#p04-title")).toBeVisible();
  await expect(page.locator("#consent")).not.toBeChecked();
});
