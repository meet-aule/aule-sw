// The documents beside the session's page, in each browser of playwright.config.ts: the documentation,
// the family guide and the fraction activities each end with the page's footer, the way to the Libro de
// Reclamaciones, and under a finger each of their links on a line of its own is a target of 44 px (D21).
import { expect, test, type Page } from "@playwright/test";

test.use({ locale: "es-PE" });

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
