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
  await trigger.focus();
  await page.keyboard.press("Shift+" + tab(browserName));
  await expect(page.locator("#home-docs")).toBeFocused();
  if (page.viewportSize()!.width < 1024) {
    await expect(page.locator("#family-hint")).toBeVisible();
    await expect(page.locator("#family-hint")).toHaveText("Documentation");
  } else {
    await expect(page.locator("#home-docs span").first()).toBeInViewport();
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
  await page.setViewportSize({ width: 640, height: 320 });
  await expect(exit).toBeInViewport({ ratio: 1 });
  await expect(sidebar.locator("#family-hint")).toBeHidden();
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
  await exit.click();
  await sidebar.locator("#sign-out").click({ trial: true });
  await page.keyboard.press("Escape");
  await page.locator("#cookies-ok").click();
  await expect.poll(gap).toBeLessThanOrEqual(24);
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
      const controls = [...sidebar.querySelectorAll<HTMLElement>("nav a, #profile summary")].filter((item) => !item.hidden);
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
  // A narrow rail keeps the same full names as the desktop.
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

test("an exhausted allowance still blocks study and explains why from the profile", async ({ page }) => {
  await signedIn(page);
  const plan = { plan: "paid", left: 0, allowed: 3, ends_at: "2027-01-03T12:00:00Z" };
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, plan } }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("./?lang=en");
  await expect(page.locator(".student-go")).toBeDisabled();
  await expect(page.locator("#plan-count")).toHaveText("0/3");
  await page.locator("#profile summary").click();
  await expect(page.locator("#profile-menu #plan-line")).toContainText("0 of 3 sessions left");
  await expect(page.locator("#profile-menu #plan-meter span")).toHaveCSS("width", "0px");
  await expect(page.locator("#profile-menu .site-footer a").nth(1)).toHaveText("Privacy");
});

test("ten student cards keep distinct drawings and every action within reach", async ({ page }) => {
  const students = Array.from({ length: 10 }, (_, index) => ({
    id: "synthetic" + index, name: index === 0 ? "A".repeat(40) : "Demo", grade: "P2", language: "es",
  }));
  await signedIn(page);
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students } }));
  await page.goto("./?lang=es");
  const cards = page.locator("#student-list > li");
  await expect(cards).toHaveCount(10);
  const drawings = await cards.locator(".student-sketch").evaluateAll(nodes => nodes.map(node => node.innerHTML));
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
          const drawing = node.querySelector(".student-sketch")!.getBoundingClientRect();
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
  await cards.last().getByRole("button", { name: "Configurar a Demo" }).click();
  await expect(page.locator("#student-grade")).toHaveValue("P2");
});

test("a card previews a favourite and saves it first without changing another student's interests", async ({ page }) => {
  const students = ["synthetic1", "synthetic2"].map(id => ({
    id, name: "Demo", grade: "P2", language: "es", interests: ["dibujo", "animales", "música"],
  }));
  await signedIn(page);
  const writes: unknown[] = [];
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students } }));
  await page.route("**/api/student/save", route => {
    const body = route.request().postDataJSON();
    writes.push(body);
    students[1].interests = body.interests;
    return route.fulfill({ json: students[1] });
  });
  await page.goto("./?lang=es");
  const card = page.locator('[data-student="synthetic2"]');
  const edit = card.getByRole("button", { name: "Configurar a Demo" });
  const picker = page.locator("#student-editor .card-interest");
  const select = picker.getByRole("combobox");
  await edit.click();
  await expect(select).toHaveValue("dibujo");
  await select.selectOption("música");
  await page.goBack();
  await expect(card.locator(".student-favorite")).toHaveText("dibujo");
  expect(writes).toEqual([]);
  await edit.click();
  await expect(select).toHaveValue("dibujo");
  await page.locator("#interest-new").fill("Ajedrez");
  await page.locator("#interest-add").click();
  await select.selectOption("ajedrez");
  await expect(picker.locator("svg")).toBeVisible();
  const star = await picker.locator("svg").innerHTML();
  await page.locator('#student-interests input[value="ajedrez"]').press("Space");
  await expect(select).toHaveValue("dibujo");
  await select.selectOption("animales");
  const cat = await picker.locator("svg").innerHTML();
  expect(cat).not.toBe(star);
  await page.locator("#save-student").click();
  await expect(page.locator(".student-favorite")).toHaveText(["dibujo", "animales"]);
  expect(writes).toEqual([expect.objectContaining({ student_id: "synthetic2", interests: ["animales", "dibujo", "música"] })]);
  await page.reload();
  await expect(card.locator(".student-favorite")).toHaveText("animales");
  expect(await card.locator("svg.student-sketch").innerHTML()).toBe(cat);
});
