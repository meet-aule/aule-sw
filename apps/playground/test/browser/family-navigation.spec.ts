// The family's sidebar in each browser of playwright.config.ts (FIGMA.md D56): its links are
// addresses that Back, Forward and a reload keep, a payment's return opens billing, a link opened
// signed out leads to its page after the sign-in, and a 360 px phone keeps the page's width.
// Every account, plan and student here is made up.
import { expect, test, type Page } from "@playwright/test";
import { capture } from "./captures.ts";

const family = { signed_in: true, name: "Familia de prueba", students: [{ id: "synthetic", name: "Alex", language: "es" }] };
const plans = { available: true, tiers: [
  { id: "paid", name: "Plan mensual", price_cents: 5900, sessions_per_week: 3 },
  { id: "hours", name: "Diez horas", price_cents: 2900, minutes_per_month: 600 },
] };
test.use({ locale: "es-PE" });

// WebKit on macOS includes links in the tab order with Option held down.
const tab = (browser: string) => browser === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

async function openLinks(page: Page) {
  if (page.viewportSize()!.width < 720) await page.locator("#family-toggle").click();
}

async function signedIn(page: Page, { team = false, notice = false, students = family.students } = {}) {
  let out = false;
  await page.route("**/api/account", (route) => route.fulfill({
    json: out ? { signed_in: false, google_client_id: null, providers: ["email"] } : { ...family, team, students },
  }));
  await page.route("**/api/signout", (route) => {
    out = true;
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  if (!notice) await page.addInitScript(() => localStorage.setItem("aule.cookies", "read"));
}

test("billing opens from the account and keeps the keyboard's focus and browser history in step", async ({ page, browserName }) => {
  await signedIn(page);
  await page.route("**/api/billing", (route) => route.fulfill({ json: { available: false } }));
  await page.goto("./?lang=es&page=account");
  const nav = page.getByRole("navigation", { name: "Familia" });
  const billing = page.locator("#account").getByRole("link", { name: "Pagos", exact: true });
  const account = page.locator('[data-family-page="account"]');
  await expect(account).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#account-title")).toBeFocused();
  await expect(page).toHaveTitle("Aule · Cuenta");
  await expect(page.locator("#team-panel")).toBeHidden();
  await expect(page.locator("#home-docs")).toHaveAttribute("href", /docs\?lang=es$/);
  await expect(page.locator('#family-sidebar [data-family-page="billing"]')).toHaveCount(0);
  await expect(billing).toHaveAttribute("href", /\?lang=es&page=billing$/);
  await page.locator("#account-data summary").focus();
  await page.keyboard.press(tab(browserName));
  await expect(billing).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#billing-title")).toBeFocused();
  await expect(account).toHaveAttribute("aria-current", "location");
  await expect(page).toHaveURL(/\?lang=es&page=billing$/);
  await page.goBack();
  await expect(account).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/\?lang=es&page=account$/);
  await page.goForward();
  await expect(account).toHaveAttribute("aria-current", "location");
  // A reload stays on the page, and Back from it still finds the one before.
  await page.reload();
  await expect(account).toHaveAttribute("aria-current", "location");
  await page.goBack();
  await expect(account).toHaveAttribute("aria-current", "page");
  await openLinks(page);
  await nav.getByRole("link", { name: "Inicio", exact: true }).click();
  await expect(page.locator("#home-title")).toBeFocused();
  await expect(page).toHaveURL(/\?lang=es$/);
});

test("the billing link fits the account rows at every review width", async ({ page, browserName, isMobile }, info) => {
  test.skip(browserName !== "chromium" || isMobile, "capture each width once");
  await signedIn(page);
  await page.goto("./?lang=es&page=account");
  const billing = page.locator("#account").getByRole("link", { name: "Pagos", exact: true });
  await expect(billing).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [375, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const data = (await page.locator("#account-data summary").boundingBox())!;
    const row = (await billing.boundingBox())!;
    expect([row.x, row.width, row.height]).toEqual([data.x, data.width, data.height]);
    expect(row.height).toBeGreaterThanOrEqual(44);
    expect(await billing.evaluate(link => link.scrollWidth <= link.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await capture(page, info, `family-account-${width}`);
  }
});

test("the home reads every student's sessions, a few at a time", async ({ page }) => {
  const students = Array.from({ length: 30 }, (_, n) => ({ id: `s${n}`, name: `Demo ${n}`, language: "es" }));
  await signedIn(page, { students });
  let reading = 0, most = 0, read = 0;
  await page.route("**/api/student/sessions", async (route) => {
    most = Math.max(most, ++reading);
    await new Promise((done) => setTimeout(done, 20));
    reading--;
    read++;
    // One that cannot be read does not stop the rest.
    await route.fulfill(read === 3 ? { status: 502, json: { error: "platform" } } : { json: { sessions: [] } });
  });
  await page.goto("./?lang=es");
  await expect.poll(() => read).toBe(students.length);
  expect(most).toBeLessThanOrEqual(4);
});

// Regression: #671. A slow refresh from the previous visit replaced the current student cards.
test("returning to home keeps the newer student list when an earlier account read arrives last", async ({ page }) => {
  await signedIn(page);
  const release = Promise.withResolvers<void>();
  let reads = 0;
  await page.route("**/api/account", async (route) => {
    const visit = ++reads;
    if (visit === 2) await release.promise;
    const student = visit < 3 ? family.students[0] : { id: "new", name: "Beto", language: "es" };
    await route.fulfill({ headers: { "X-Example-Read": String(visit) }, json: { ...family, students: [student] } });
  });
  await page.goto("./?lang=es");
  await expect.poll(() => reads).toBe(2);
  await openLinks(page);
  await page.locator('[data-family-page="account"]').press("Enter");
  await expect(page.locator("#account-title")).toBeVisible();
  await page.goBack();
  const cards = page.locator("[data-student] h3");
  await expect(cards).toHaveText(["Beto"]);
  const old = page.waitForResponse(response => response.headers()["x-example-read"] === "2");
  release.resolve();
  await (await old).finished();
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(cards).toHaveText(["Beto"]);
});

test("a payment's return opens billing, which asks the provider each time it opens, in the page's language", async ({ page }) => {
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
  await expect(nav.getByRole("link", { name: "Account", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(nav.getByRole("link", { name: "Billing", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "My plan and payments" })).toBeVisible();
  await expect(page.locator("#team-panel")).toBeVisible();
  await expect(page.locator("#billing-state")).not.toBeEmpty();
  await expect(page).toHaveURL(/\?lang=en&page=billing$/);
  await page.reload();
  await expect(page.locator("#billing-state")).not.toBeEmpty();
  expect(asked.filter((path) => path === "refresh")).toHaveLength(2);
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
  await openLinks(page);
  await page.locator("#family-sidebar").getByRole("button", { name: "Salir de la cuenta" }).click();
  await expect(page.locator("#p01-title")).toBeVisible();
  await expect(page.locator("#family-sidebar")).toBeHidden();
  await expect(page).toHaveURL(/\?lang=es$/);
});

test("the sidebar changes language with the account and signs out from home by keyboard", async ({ page, browserName }) => {
  await signedIn(page);
  await page.goto("./?page=account&lang=es");
  const sidebar = page.locator("#family-sidebar");
  const exit = sidebar.locator("#sign-out");
  await openLinks(page);
  await expect(exit).toHaveAccessibleName("Salir de la cuenta");
  await page.keyboard.press("Escape");
  await page.locator("#account [data-language] summary").click();
  await page.locator('#account [data-code="en"]').click();
  await expect(page.locator("#account-title")).toHaveText("My account");
  // A manual language change clears the old link's language from the address.
  const billing = page.locator("#account").getByRole("link", { name: "Billing" });
  await expect(billing).toBeVisible();
  await expect(billing).toHaveAttribute("href", /\?page=billing$/);
  await expect(page.locator("#account-data summary")).toHaveText("My data");
  if (page.viewportSize()!.width < 720) {
    const toggle = sidebar.getByRole("button", { name: "Family menu" });
    await toggle.press("Enter");
    await page.keyboard.press(tab(browserName));
    await expect(sidebar.getByRole("link", { name: "Home", exact: true })).toBeFocused();
  } else {
    await exit.focus();
    await page.keyboard.press("Shift+" + tab(browserName));
    await expect(sidebar.getByRole("link", { name: "Account" })).toBeFocused();
    await expect(page.locator("#family-hint")).toHaveText("Account");
    await expect(page.locator("#family-hint")).toBeVisible();
  }
  await sidebar.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("#home-title")).toBeVisible();
  await openLinks(page);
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
  const items = rail.locator("nav a:not([hidden]), #sign-out");
  const labels = ["Inicio", "Ayuda", "Panel del equipo", "Cuenta", "Salir de la cuenta"];
  await expect(items).toHaveCount(labels.length);
  await expect(hint).toBeHidden();
  for (const [index, name] of labels.entries()) {
    const item = items.nth(index);
    await expect(item).toHaveAccessibleName(name === "Ayuda" ? name + " (se abre en otra pestaña)" : name);
    expect(await item.locator("span.sr-only").first().evaluate((span) => span.getBoundingClientRect().width)).toBe(1);
  }
  if (hasTouch) {
    await items.first().tap();
    await expect(page.locator("#home-title")).toBeVisible();
    await expect(hint).toBeHidden();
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
  await expect(hint).toHaveText("Ayuda");
  await page.keyboard.press("Escape");
  await expect(hint).toBeHidden();
  await expect(items.nth(1)).toBeFocused();
  await items.first().hover();
  await expect(hint).toHaveText("Inicio");
  await page.keyboard.press(tab(browserName));
  await expect(hint).toHaveText("Panel del equipo");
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
test("sign-out stays at the foot of the sidebar while the links or the page scroll, clear of the cookie notice", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page, { team: true, notice: true });
  await page.goto("./?lang=es");
  const sidebar = page.locator("#family-sidebar");
  const exit = sidebar.locator("#sign-out");
  const toggle = sidebar.locator("#family-toggle");
  await expect(exit).toBeVisible();
  const notice = page.locator("#cookies");
  await expect(notice).toBeVisible();
  const box = (await exit.boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(24);
  expect(box.y + box.height).toBeGreaterThanOrEqual(776);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  expect((await notice.boundingBox())!.x).toBeGreaterThanOrEqual(box.x + box.width);
  // On short phones the menu scrolls above the notice.
  for (const [width, height] of [[640, 320], [360, 360]]) {
    await page.setViewportSize({ width, height });
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await expect(sidebar.locator("#family-hint")).toBeHidden();
    const initial = await toggle.boundingBox();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await toggle.boundingBox()).toEqual(initial);
    await openLinks(page);
    await page.locator("#team-panel").focus();
    await expect(page.locator("#team-panel")).toBeInViewport({ ratio: 1 });
    const menuBottom = await page.locator("#family-links").evaluate(el => el.getBoundingClientRect().bottom);
    expect(menuBottom).toBeLessThanOrEqual((await notice.boundingBox())!.y);
    await exit.click({ trial: true });
    await expect(exit).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(page.locator("#family-links")).toBeHidden();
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

// Safari shows the canvas behind the page past its ends, beside it on a phone held sideways and in
// its own bars, where a white one was a white band around the student's screens.
test("the canvas behind the page and the browser's bars take the colour of the screen showing", async ({ page }) => {
  await signedIn(page);
  await page.goto("./");
  const colours = () => page.evaluate(() => {
    const swatch = document.createElement("i");
    swatch.style.color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content;
    document.body.append(swatch);
    const bars = getComputedStyle(swatch).color;
    swatch.remove();
    return { canvas: getComputedStyle(document.documentElement).backgroundColor, paper: getComputedStyle(document.body).backgroundColor, bars };
  });
  const all = (colour: string) => ({ canvas: colour, paper: colour, bars: colour });
  await expect(page.locator("#home-title")).toBeVisible();
  await expect.poll(colours).toEqual(all("rgb(252, 250, 245)"));
  await page.locator(".student-go").click();
  await expect(page.locator("html")).toHaveAttribute("data-surface", "ink");
  await expect.poll(colours).toEqual(all("rgb(245, 242, 234)"));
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
      const controls = [...sidebar.querySelectorAll<HTMLElement>("nav a, #sign-out, #family-toggle")].filter((item) => !item.hidden);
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
    expect(sizes.controls, address).toHaveLength(6);
    for (const [width, height] of sizes.controls) {
      expect(width, address).toBeGreaterThanOrEqual(44);
      expect(height, address).toBeGreaterThanOrEqual(44);
    }
    expect(sizes.clipped, address).toBe(0);
  }
  // The menu keeps the full names of the desktop links.
  await expect(page.locator("#home-docs")).toHaveAccessibleName("Ayuda (se abre en otra pestaña)");
  await expect(page.locator("#team-panel")).toHaveAccessibleName("Panel del equipo");
});

// Regression: #671 moved all footer links and build ids into the profile beside the plan terms.
// Synthetic siblings share a display name, but the actions continue to address distinct profiles.
test("the sidebar holds actions only and the footer stays outside it at every width", async ({ page }) => {
  const plan = { plan: "paid", left: 2, allowed: 3, ends_at: "2027-01-03T12:00:00Z" };
  const students = ["Demo", "Demo", "A".repeat(40)].map((name, index) => ({
    id: "synthetic" + index, name, grade: index ? "P2" : null, interests: [], note: "", language: "es",
  }));
  await signedIn(page);
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students, plan } }));
  await page.goto("./?lang=es");
  const sidebar = page.locator("#family-sidebar");
  const footer = page.locator("body > .site-footer");
  await expect(page.locator("#student-list h3")).toHaveText(students.map(student => student.name));
  await expect(sidebar.locator(".site-footer, #profile, #builds, #family-plan")).toHaveCount(0);
  await expect(sidebar).not.toContainText(/sesiones|enero|Reclamaciones/);
  await expect(page.locator("#builds")).toHaveCount(1);
  await expect(page.locator("#builds")).toBeHidden();
  await expect(footer.locator("a")).toHaveText(["Aule", "Privacidad", "Términos", "Libro de Reclamaciones"]);
  await expect(footer.locator("a").last()).toHaveAttribute("href", /libro-de-reclamaciones$/);
  for (const width of [375, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(footer).toBeVisible();
    if (width >= 720) {
      expect((await sidebar.boundingBox())!.width).toBeLessThanOrEqual(84);
      for (const name of await sidebar.locator("nav a span:first-of-type, #sign-out span").all()) {
        if (await name.isVisible()) expect((await name.boundingBox())!.width).toBe(1);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  await page.locator('[data-student="synthetic1"] .student-go').click();
  await expect(page.locator("#family-about-title")).toHaveText("Cuéntanos de Demo");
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

// Regression: #679. A delayed breakpoint notification must not close a just-opened phone menu.
test("the same controls work across a phone rotation and outside taps dismiss the menu", async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("./?lang=es");
  const toggle = page.locator("#family-toggle");
  const nav = page.locator("#family-links");
  await expect(nav).toBeVisible();
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await toggle.press("Enter");
    await expect(nav).toBeInViewport({ ratio: 1 });
    await page.locator("#home-title").click({ position: { x: 1, y: 1 } });
    await expect(nav).toBeHidden();
    await toggle.press("Enter");
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(nav).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#sign-out")).toBeInViewport({ ratio: 1 });
  }
});

// Regression: #686 hid the session warning above the student cards.
test("a visible warning above the student cards explains the disabled actions", async ({ page, browserName }) => {
  await signedIn(page);
  const plan = { plan: "paid", left: 0, allowed: 3, ends_at: "2027-01-03T12:00:00Z" };
  const students = [...family.students, { id: "synthetic-2", name: "Sam", language: "es" }];
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students, plan } }));
  await page.route("**/api/billing", route => route.fulfill({ json: { available: true, subscription: { status: "authorized" } } }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("./?lang=en");
  const start = page.getByRole("button", { name: "Start with Alex" });
  const other = page.getByRole("button", { name: "Start with Sam" });
  const notice = page.locator("#student-start-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/all 3 sessions.*7 days.*3 January/s);
  await expect(page.locator("#family-plan, #plan-line")).toHaveCount(0);
  await expect(page.locator("#home-title")).toHaveText("Your students");
  expect((await notice.boundingBox())!.y + (await notice.boundingBox())!.height)
    .toBeLessThanOrEqual((await page.locator("#student-list").boundingBox())!.y);
  await expect(page.locator("body > .site-footer a").nth(1)).toHaveText("Privacy");
  for (const button of [start, other]) {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription(/all 3 sessions.*7 days/);
  }
  await expect(page.locator("#home-title")).toBeFocused();
  await page.keyboard.press(tab(browserName));
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await start.click({ force: true });
  await expect(page.locator("#home-title")).toBeVisible();
  await openLinks(page);
  await page.getByRole("link", { name: "Account", exact: true }).press("Enter");
  await page.getByRole("link", { name: "Billing", exact: true }).press("Enter");
  await expect(page).toHaveURL(/\?lang=en&page=billing$/);
  await expect(page.locator("#billing-title")).toBeFocused();
  await expect(page.locator("#billing-balance")).toContainText("Plan valid until 3 January.");
  await expect(page.locator("#billing-balance")).toContainText("7 days");
  await expect(page.locator("#billing-offer")).toBeHidden();
  await page.goBack();
  await expect(page.locator("#account-title")).toBeVisible();
  await expect(page.locator("body > .site-footer #builds")).toBeVisible();
  await page.goBack();
  await expect(start).toBeDisabled();

  await page.goto("./?lang=es");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/Usaste tus 3 sesiones.*7 días.*3 de enero/s);
  await expect(page.locator(".student-go").first()).toHaveAccessibleDescription(/Usaste tus 3 sesiones.*7 días/);
  await expect(page.locator("#family-sidebar")).not.toContainText(/7 días|enero/);
});

// Regression: #690 showed both the low balance by the greeting and the full warning above the cards.
test("session warnings carry the free tier balance and keep the greeting clear", async ({ page }) => {
  await signedIn(page);
  const plan = {
    plan: "granted", left: 2, allowed: 3, ends_at: "2027-01-03T12:00:00Z",
    tier: { name: "Plan gratuito", price_cents: 0, sessions_per_week: 3 },
  };
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, plan } }));
  await page.route("**/api/billing", route => route.fulfill({ json: { available: true, tiers: plans.tiers } }));
  await page.goto("./?lang=es");
  const start = page.locator(".student-go");
  await expect(start).toBeEnabled();
  await expect(start).not.toHaveAttribute("aria-describedby");
  const header = page.locator('section[data-screen="home"] .question');
  await expect(header.getByRole("link")).toHaveCount(0);

  plan.left = 1;
  await page.reload();
  const notice = page.locator("#student-start-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/queda 1 sesión de 3.*se recupera a los 7 días/);
  await expect(header.getByRole("link")).toHaveCount(0);
  await expect(start).toBeEnabled();
  await expect(start).toHaveAccessibleDescription(/queda 1 sesión de 3.*se recupera a los 7 días/);

  plan.left = 0;
  await page.reload();
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/ya usaste las 3 sesiones.*se recupera a los 7 días/);
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(/ya usaste las 3 sesiones.*se recupera a los 7 días/);
  await openLinks(page);
  await page.getByRole("link", { name: "Cuenta", exact: true }).click();
  await page.getByRole("link", { name: "Pagos", exact: true }).click();
  const billing = page.locator("#billing-panel");
  await expect(billing).toContainText("Cada sesión se recupera a los 7 días");
  expect((await billing.innerText()).match(/Plan gratuito/g)).toHaveLength(1);
  await expect(page.locator("#billing-offer")).toBeHidden();

  plan.plan = "waitlist";
  await page.goto("./?lang=es");
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(/lista de espera/);
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("lista de espera");
});

// The free trial that asks for a card: each student's diagnosis is free, and then the way to the card's days.
test("while only diagnoses are free, each student's button is their own", async ({ page }) => {
  await signedIn(page);
  const plan: Record<string, unknown> = {
    plan: "diagnosis", used: 0, allowed: 0, left: 0, ends_at: null, free_diagnosis: true, card_trial_days: 7, renews: false,
    tier: { id: "paid", name: "Plan mensual", price_cents: 6900, sessions_per_week: null },
  };
  const students = [
    { id: "to-do", name: "Alex", language: "es", interests: ["musica"], freeDiagnosis: true, firstMeeting: "not_started" },
    { id: "cut", name: "Sam", language: "es", interests: ["musica"], freeDiagnosis: true, firstMeeting: "in_progress" },
    { id: "done", name: "Luz", language: "es", interests: ["musica"], freeDiagnosis: false, firstMeeting: "finished" },
  ];
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, students, plan } }));
  await page.route("**/api/billing{,/refresh}", route => route.fulfill({ json: { available: true, tiers: plans.tiers } }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("./?lang=es");
  const notice = page.locator("#student-start-notice");
  await expect(notice).toHaveText(/El diagnóstico de cada hijo es gratis, sin tarjeta\..*7 días gratis/);
  // Someone can still study, so the home still asks who.
  await expect(page.locator("#home-title")).not.toHaveText("Tus alumnos");
  const start = page.getByRole("button", { name: "Empezar gratis el diagnóstico de Alex" });
  await expect(start).toHaveText("Empezar gratis");
  await expect(start).toBeEnabled();
  await expect(start).toHaveAccessibleDescription(/sin tarjeta/);
  await expect(page.getByRole("button", { name: "Continuar gratis el diagnóstico de Sam" })).toBeEnabled();
  const trial = page.getByRole("button", { name: "Empezar 7 días gratis" });
  await expect(trial).toHaveCount(1);
  await expect(page.locator('[data-student="done"] .student-go')).not.toHaveAttribute("aria-disabled");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await trial.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#billing-title")).toBeFocused();
  await expect(page).toHaveURL(/page=billing/);
  await page.goBack();
  await start.click();
  await expect(page.locator("#a05-title")).toBeVisible();

  // The days had: the plans are what is left to see, and the diagnosis is still free.
  Object.assign(plan, { plan: "none", card_trial_days: null });
  await page.goto("./?lang=en");
  await expect(notice).toHaveText("Your free trial has ended. Each child's first check-in is still free. For other sessions, open “Billing” in “Account”.");
  await expect(page.getByRole("button", { name: "Start free: Alex's first check-in" })).toBeEnabled();
  await page.getByRole("button", { name: "See plans" }).click();
  await expect(page.locator("#billing-title")).toBeFocused();

  // A card left and not charged yet: the sessions wait, with nothing to buy, and the diagnosis is still free.
  Object.assign(plan, { renews: true });
  await page.goto("./?lang=es");
  await expect(notice).toHaveText("Todavía no pudimos cobrar tu tarjeta. Las sesiones esperan hasta que se haga el cobro. Revisa «Pagos» en «Cuenta».");
  await expect(start).toBeEnabled();
  await expect(page.locator('[data-student="done"] .student-go')).toBeDisabled();
  await expect(page.locator('[data-student="done"] .student-go')).toHaveAccessibleDescription(/no pudimos cobrar/);
  Object.assign(plan, { renews: false });

  // Inside the family app the diagnosis is there and nothing is sold.
  await page.goto("./?lang=es&app=android");
  await expect(notice).toHaveText("Tu prueba gratis terminó. El diagnóstico de cada hijo sigue siendo gratis.");
  await expect(start).toBeEnabled();
  const closed = page.locator('[data-student="done"] .student-go');
  await expect(closed).toHaveText("Empezar");
  await expect(closed).toBeDisabled();
});

test("a long family name fits on a small phone", async ({ page }) => {
  await signedIn(page);
  const plan = { plan: "paid", left: 2, allowed: 3, ends_at: "2027-01-03T12:00:00Z" };
  await page.route("**/api/account", route => route.fulfill({ json: { ...family, name: "Familia de ejemplo con un nombre largo", plan } }));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("./?lang=es");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("#hello")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(page.locator(".student-go")).toBeEnabled();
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
  // The sidebar background spans all ten cards. Sign-out stays at the foot of the viewport.
  const sidebar = page.locator("#family-sidebar");
  expect(await sidebar.evaluate(side => Math.round(side.getBoundingClientRect().height))).toBe(await page.evaluate(() => document.documentElement.scrollHeight));
  const exit = sidebar.locator("#sign-out");
  const top = () => exit.evaluate(el => el.getBoundingClientRect().top);
  const before = await top();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  // Scroll positions are rounded to the device pixel, card heights can be fractional.
  expect(Math.abs(await top() - before)).toBeLessThan(1);
  await expect(exit).toBeInViewport({ ratio: 1 });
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
  await expect(page.locator("#family-about-title")).toBeHidden();
});

test("a student's card says its three actions in words, within the card", async ({ page }) => {
  await signedIn(page);
  await page.goto("./?lang=es");
  const card = page.locator("[data-student]");
  for (const width of [360, 390, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const { x, width: wide } = (await card.boundingBox())!;
    const rows: number[] = [];
    for (const words of ["Empezar", "Ver resúmenes", "Configurar"]) {
      const box = (await card.getByText(words, { exact: true }).boundingBox())!;
      expect(box.width, `${words} at ${width}`).toBeGreaterThan(40);
      expect(box.x + box.width).toBeLessThanOrEqual(x + wide);
      rows.push(Math.round((box.y + box.height / 2) / 10));
    }
    // The button has its own row, and the two links share the one under it (D87).
    expect(rows[1], `the links' row at ${width}`).toBe(rows[2]);
    expect(rows[0], `the button's row at ${width}`).toBeLessThan(rows[1]);
  }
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

test("student settings open the rapport hand-off and ask before erasing learning", async ({ page }) => {
  await signedIn(page);
  const requests: unknown[] = [];
  await page.route("**/api/student/rapport", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { ready: true } });
  });
  await page.goto("./?lang=es");
  const configure = page.getByRole("button", { name: "Configurar a Alex" });
  await configure.click();
  // What erases is out of sight until its part is opened, and folds again on the next visit (D76).
  const erase = page.getByRole("button", { name: "Borrar lo aprendido y empezar de cero" });
  const restart = page.locator("#editor-restart > summary");
  await expect(page.locator("#save-student")).toBeVisible();
  await expect(erase).toBeHidden();
  await expect(page.locator("#remove-student")).toBeHidden();
  await restart.press("Enter");
  await expect(page.locator("#remove-student")).toBeVisible();
  await page.goBack();
  await configure.click();
  await expect(erase).toBeHidden();
  await restart.press("Enter");
  page.once("dialog", dialog => dialog.dismiss());
  await erase.click();
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Repetir la primera conversación", exact: true }).click();
  // The web hands nothing over (D72): the rapport's session comes straight.
  await expect(page.getByRole("heading", { name: "Antes de empezar" })).toBeVisible();

  await page.goto("./?lang=es");
  await configure.click();
  await restart.press("Enter");
  page.once("dialog", dialog => dialog.accept());
  await erase.click();
  await expect(page.getByRole("heading", { name: "Antes de empezar" })).toBeVisible();
  expect(requests).toEqual([
    { student_id: "synthetic", forget: false },
    { student_id: "synthetic", forget: true },
  ]);
});

test("the team's experiments go straight to the lobby, and no other family sees them", async ({ page }) => {
  await signedIn(page);
  await page.goto("./?lang=es");
  await expect(page.locator("[data-student]")).toBeVisible();
  await expect(page.locator(".experiments")).toHaveCount(0);

  await signedIn(page, { team: true });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Experimentos" })).toBeVisible();
  // Under the students, and above them where they are too many to scroll past.
  await expect(page.locator("#student-list + .experiments")).toBeVisible();
  await signedIn(page, { team: true, students: Array.from({ length: 13 }, (_, n) => ({ ...family.students[0]!, id: `synthetic-${n}` })) });
  await page.reload();
  await expect(page.locator(".experiments + #student-list")).toBeVisible();
  await page.getByRole("button", { name: /Enséñale a Aule/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-screen", "a05");
  // How to talk, told before it starts: the call is the one without a button to hold.
  await expect(page.locator("#lobby-teach")).toHaveText(/Mantén pulsada|Suelta el botón/);
  await page.goto("./?lang=es");
  await page.getByRole("button", { name: /Como por teléfono/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-screen", "a05");
  await expect(page.locator("#lobby-teach")).toHaveText("El botón es solo para probar: en la llamada, el micrófono queda abierto.");
});
