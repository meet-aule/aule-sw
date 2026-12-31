// The entry a campaign's link opens (Figma D01, FIGMA.md D60), in each browser of playwright.config.ts: from
// `?src=fb01` it is the campaign's, without a code the plain one; in Facebook's browser its notice comes first,
// Google's script is never asked for and the introduction does not mention Google; with the beta closed nothing says
// the session is free. Each frame the entry is visible in is looked at, so the plain entry never shows before the
// campaign's.
import { expect, test, type Page } from "@playwright/test";

// The browser's own languages would pick English; the page starts in Spanish, as most families see it.
test.use({ locale: "es-PE" });

const CAMPAIGN_TITLE = "¿Qué necesita reforzar tu hijo en matemática?";
const PLAIN_TITLE = "Entra a Aule";
const FACEBOOK_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 " +
  "[FBAN/FBIOS;FBAV/470.0.0.37.111;FBBV/1;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBCR/;FBID/phone;FBLC/es_LA;FBOP/5]";

type Opened = { google: string[]; frames: () => Promise<string[]> };

/**
 * Opens the page at `address` signed out, with Google and the emailed code set up (and the beta closed if asked),
 * keeping each request for Google's script and, in every frame the entry is visible in, its eyebrow and title.
 */
async function open(page: Page, address: string, closedBeta = false): Promise<Opened> {
  const google: string[] = [];
  // Google's script, stood in for: the page draws its own row and asks no more of it here.
  await page.route("https://accounts.google.com/**", (route) => {
    google.push(route.request().url());
    return route.fulfill({
      contentType: "text/javascript",
      body: "window.google = { accounts: { id: { initialize() {}, renderButton() {}, prompt() {}, cancel() {} } } };",
    });
  });
  await page.route("**/api/account", (route) =>
    route.fulfill({
      json: { google_client_id: "client-1", providers: ["email"], ...(closedBeta ? { closed_beta: true } : {}), signed_in: false },
    }),
  );
  // A frame's callbacks run just before it is painted: what each sees is what the frame shows.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { entryFrames: string[] }).entryFrames = seen;
    const look = () => {
      const entry = document.querySelector<HTMLElement>('section[data-screen="p01"]');
      if (entry && !entry.hidden) {
        const eyebrow = entry.querySelector("#entry-greeting")?.textContent ?? "";
        seen.push(`${eyebrow} | ${entry.querySelector("#p01-title")?.textContent ?? ""}`);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto(address);
  await page.locator('section[data-screen="p01"]').waitFor();
  const seen = () => page.evaluate(() => [...(window as unknown as { entryFrames: string[] }).entryFrames]);
  return {
    google,
    // The page can have its words before the browser paints it: with no frame yet there is nothing to look at.
    frames: async () => {
      await expect.poll(async () => (await seen()).length, "frames the entry was painted in").toBeGreaterThan(0);
      return seen();
    },
  };
}

const intro = (page: Page) => page.locator('section[data-screen="p01"] .question.campaign');

test("a campaign's link opens D01: its title, how it works, Google and the email, and that it is free", async ({ page }) => {
  const opened = await open(page, "./?src=fb01");
  await expect(page.locator("#p01-title")).toHaveText(CAMPAIGN_TITLE);
  await expect(page.locator("#entry-greeting")).toHaveText("Sesión gratuita de diagnóstico");
  await expect(intro(page)).toContainText("resumen por correo");
  await expect(intro(page)).toContainText("si resuelve retos");
  await expect(page.locator("#campaign-how")).toHaveCount(0);
  await expect(page.locator('section[data-screen="p01"] .google-row')).toBeVisible();
  await expect(page.locator("#email-address")).toBeVisible();
  await expect(page.locator('section[data-screen="p01"] [data-provider]')).toHaveCount(0);
  await expect(page.locator('section[data-screen="p01"] .entry-free')).toHaveText("Gratis y sin tarjeta.");
  await expect(page.locator('section[data-screen="p01"] .entry-browser')).toHaveCount(0);
  // Outside Facebook's browser Google's script is asked for: the test below, which says it is not, can fail.
  await expect.poll(() => opened.google.length).toBeGreaterThan(0);
  // No frame showed the plain entry first.
  const frames = await opened.frames();
  expect(frames.filter((frame) => !frame.endsWith(CAMPAIGN_TITLE))).toEqual([]);
});

test("without a campaign's code the entry is the plain one", async ({ page }) => {
  const opened = await open(page, "./");
  await expect(page.locator("#p01-title")).toHaveText(PLAIN_TITLE);
  await expect(intro(page)).toHaveCount(0);
  await expect(page.locator('section[data-screen="p01"] .entry-free')).toHaveCount(0);
  expect((await opened.frames()).filter((frame) => frame.endsWith(CAMPAIGN_TITLE))).toEqual([]);
});

test("a link code that is not a campaign's opens the plain entry", async ({ page }) => {
  await open(page, "./?src=cesar");
  await expect(page.locator("#p01-title")).toHaveText(PLAIN_TITLE);
  await expect(intro(page)).toHaveCount(0);
});

test("with the beta closed, nothing on a campaign's entry says the session is free, in any frame", async ({ page }) => {
  const opened = await open(page, "./?src=fb01", true);
  await expect(page.locator("#p01-title")).toHaveText(CAMPAIGN_TITLE);
  await expect(page.locator("#entry-greeting")).toHaveText("Sesión de diagnóstico");
  await expect(page.locator('section[data-screen="p01"] .entry-free')).toHaveCount(0);
  await expect(page.locator('section[data-screen="p01"]')).not.toContainText(/gratu|gratis/i);
  const frames = await opened.frames();
  expect(frames.filter((frame) => /gratu|gratis/i.test(frame))).toEqual([]);
});

test.describe("in Facebook's browser", () => {
  test.use({ userAgent: FACEBOOK_IPHONE });

  test("the notice comes first, Google's script is never asked for, and the introduction does not mention Google", async ({ page }) => {
    const opened = await open(page, "./?src=fb01");
    await expect(page.locator("#p01-title")).toHaveText(CAMPAIGN_TITLE);
    const notice = page.locator('section[data-screen="p01"] .screen-body > :first-child');
    await expect(notice).toHaveClass(/entry-browser/);
    await expect(notice).toBeVisible();
    await expect(notice).toHaveText(
      "Para que Aule te escuche, abre este enlace en Chrome o Safari: toca el menú (⋯ o ⋮) y elige abrir en el navegador.",
    );
    await expect(intro(page)).not.toContainText(/Google/i);
    await expect(page.locator('section[data-screen="p01"] .google-row')).toBeHidden();
    await expect(page.locator("#email-address")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(opened.google).toEqual([]);
    const frames = await opened.frames();
    expect(frames.filter((frame) => !frame.endsWith(CAMPAIGN_TITLE))).toEqual([]);
  });
});
