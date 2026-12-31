// The documents beside the session's page, in each browser of playwright.config.ts: the documentation,
// the family guide and the fraction activities each end with the page's footer, the way to the Libro de
// Reclamaciones, and under a finger each of their links on a line of its own is a target of 44 px (D21).
import { expect, test, type Page } from "@playwright/test";

import { firstPageComes } from "./first-page.ts";

test.use({ locale: "es-PE" });
test.beforeEach(({ page }) => firstPageComes(page));

// Regressions from the guide (#195) and activity library (fb08a86b). A shared link
// must keep its language even if the browser remembers the other one.
for (const [language, other, guide] of [["es", "en", "guia"], ["en", "es", "guide"]] as const) {
  test(`the ${language} guide and activities bring a family back in ${language}`, async ({ page }) => {
    await page.addInitScript(code => localStorage.setItem("aule.language", code), other);
    await page.goto(guide);
    const home = new URL(`./?lang=${language}`, page.url()).href;
    await expect(page.locator("main a.primary")).toHaveJSProperty("href", home);
    await page.locator("main a.primary").click();
    await expect(page.locator("html")).toHaveAttribute("lang", language);

    await page.goto(`resources?activity=add-fractions&lang=${language}`);
    await expect(page.locator("#activity")).toBeVisible();
    const back = page.locator('[data-i18n="resources.home"]');
    const logo = page.locator("a.wordmark");
    for (const link of [back, logo]) await expect(link).toHaveJSProperty("href", home);
    await back.click();
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await page.goBack();
    await page.locator("[data-language] summary").click();
    await page.locator(`[data-code="${other}"]`).click();
    for (const link of [back, logo]) await expect(link).toHaveJSProperty("href", new URL(`./?lang=${other}`, page.url()).href);
    await expect(page.locator("#practice")).toHaveAttribute("href", `./?practice=add-fractions&lang=${other}`);
  });
}

// The activity picker (#551) must leave room for its arrow even on a narrow screen.
test("the family can read the whole activity name in either language on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const code of ["es", "en"]) {
    await page.goto(`resources?activity=add-fractions&lang=${code}`);
    await expect(page.locator("#activity")).toBeVisible();
    const clipped = await page.locator("#resource").evaluate(async (select: HTMLSelectElement) => {
      await document.fonts.ready;
      const style = getComputedStyle(select);
      const width = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return [...select.options].map(option => option.text).filter(name => context.measureText(name).width > width);
    });
    expect(clipped).toEqual([]);
  }
});

// Without activities (fb08a86b) there is no exercise name to replace the initial Spanish tab title.
test("the empty activity library still names its tab in the chosen language", async ({ page }) => {
  await page.route("**/teaching-content.js*", route => route.fulfill({ contentType: "text/javascript", body: "export default [];" }));
  await page.goto("resources?lang=en");
  await expect(page.locator("#resource")).toBeDisabled();
  await expect(page.locator("#activity")).toBeHidden();
  await expect(page).toHaveTitle("Aule · Fraction activities");
  await page.locator("[data-language] summary").click();
  await page.locator('[data-code="es"]').click();
  await expect(page).toHaveTitle("Aule · Actividades de fracciones");
});

// The engine's footer label (#421) and the installation description (#168)
// used to stay in Spanish after the page changed language.
test("the build and the installation follow the picker without reloading", async ({ page }) => {
  await page.route("**/api/account", route => route.fulfill({ json: { providers: ["email"], signed_in: false } }));
  await page.route("**/api/version", route => route.fulfill({ json: { engine: "a123456789" } }));
  await page.goto("./?lang=en");
  const picker = page.locator('section[data-screen="p01"] [data-language] details');
  const manifest = page.locator('link[rel="manifest"]');
  for (const [code, locale, label] of [["en", "en-GB", "engine"], ["es", "es-PE", "motor"], ["en", "en-GB", "engine"]]) {
    if (await page.locator("html").getAttribute("lang") !== code) {
      await picker.locator("summary").click();
      await picker.locator(`button[data-code="${code}"]`).click();
    }
    await expect(page.locator("#build-engine")).toHaveText(`· ${label} a123456`);
    const href = await manifest.evaluate(element => (element as HTMLLinkElement).href);
    expect(new URL(href).searchParams.get("v")).toMatch(/^[0-9a-f]{12}$/);
    const response = await page.request.get(href);
    expect(await response.json()).toMatchObject({ name: "Aule", lang: locale, start_url: "./", scope: "./" });
  }
});

const PAGES = [
  { address: "docs?lang=es", ready: "#article h1", targets: ".docs-article p + a, .docs-article [class*='docsLinks'] a" },
  { address: "guia", ready: "h1", targets: "[class*='guideFoot'] > a:not(.primary)" },
  { address: "resources?lang=es", ready: "#activity", targets: "#activity summary, [class*='guideFoot'] > a" },
] as const;

/** The targets drawn under 44 px tall, with their words and size. */
const short = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((all) =>
    all.flatMap((target) => {
      const { width, height } = target.getBoundingClientRect();
      return width > 0 && height < 44 ? [`${target.textContent?.trim()} ${Math.round(width)}×${Math.round(height)}`] : [];
    }),
  );

for (const { address, ready, targets } of PAGES) {
  const name = address.split("?")[0];

  test(`${name} ends with the page's footer, the way to the Libro de Reclamaciones`, async ({ page }) => {
    await page.goto(address);
    await expect(page.locator(ready).first()).toBeVisible();
    await expect(page.locator(".site-footer a[href$='libro-de-reclamaciones']")).toBeVisible();
    // In the footer's own grey (--muted), as on every page: the documentation's links are ink.
    for (const color of await page.locator(".site-footer a").evaluateAll((all) => all.map((link) => getComputedStyle(link).color))) {
      expect(color).toBe("rgb(107, 107, 107)");
    }
  });

  test(`under a finger, ${name}'s links on a line of their own are targets of 44 px`, async ({ page }) => {
    await page.goto(address);
    await expect(page.locator(ready).first()).toBeVisible();
    test.skip(!(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)), "a pointer, not a finger, here");
    expect(await page.locator(targets).count()).toBeGreaterThan(0);
    expect(await short(page, `${targets}, .site-footer a`)).toEqual([]);
  });
}
