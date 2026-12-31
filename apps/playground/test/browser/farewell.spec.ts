// The real end-of-session path, with a synthetic account, room and exercise count.
import { expect, test, type Page } from "@playwright/test";
import { capture } from "./captures.ts";
import { session } from "./live-session.ts";

// How long a session screen that just showed takes no press (web/src/screens.ts INK_SETTLE_MS), and a little more.
const SETTLE_MS = 350;

test.describe.configure({ timeout: 90_000 });

async function finish(page: Page) {
  await page.locator("#tools-tab").click();
  await page.locator('#tools [data-tool="exit"]').click();
  await page.locator("#end-yes").click();
  await expect(page.locator("#ended-home")).toBeVisible();
}

test("a completed session brings in the painting, the chosen mascot and one way home", async ({ page, browserName }, info) => {
  const art: string[] = [];
  page.on("request", request => {
    if (request.url().includes("goya-gallina-ciega.webp")) art.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await session(page, { language: "en", typing: true, account: () => ({
    signed_in: true, students: [{ id: "synthetic", name: "Alex", language: "en", mascot: "miso" }],
  }) });
  expect(art).toHaveLength(0);
  await page.route("**/api/session/end", route => route.fulfill({ json: { ended: true } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [{
    day: new Date().toISOString(), minutes: 12, tried: 5, skills: ["Sumar"], ending: "child_ended",
  }] } }));
  const painting = page.waitForResponse(response => response.url().includes("goya-gallina-ciega.webp"));
  await finish(page);
  await page.mouse.move(1, 1);
  const card = page.locator(".farewell");
  const home = card.locator("#ended-home");
  await expect(card.locator("#ended-text")).toContainText("5 exercises");
  await expect(card.locator("#ended-practised")).toHaveCount(0);
  await expect(card.getByRole("button")).toHaveCount(1);
  if (await card.locator("wobnimo-mascot").count()) {
    const face = card.locator("#ended-face");
    await expect(face).toHaveAttribute("state", "celebrating");
    await expect(face).toBeVisible();
    expect(await face.evaluate(element => (element as HTMLElement & { spec?: { id: string } }).spec?.id)).toBe("miso");
  } else {
    await expect(card.locator(".ended-face")).toHaveCSS("background-image", /icon\.svg/);
  }
  expect((await painting).headers()["content-type"]).toContain("image/webp");
  expect(art).toHaveLength(1);
  await expect(home).toHaveAccessibleName("Back");
  await expect(home).toHaveCSS("background-color", "rgb(154, 91, 46)");
  // Drawn in pixels, as the mascot in front of it, with an edge of its own: nothing fades into the card, which has its sky.
  expect(await card.evaluate(element => {
    const { imageRendering, maskImage, backgroundImage } = getComputedStyle(element, "::before");
    return [imageRendering, maskImage, backgroundImage.includes("gradient")];
  })).toEqual(["pixelated", "none", false]);
  await expect(card).toHaveCSS("background-color", "rgb(197, 221, 226)");
  expect(await card.locator("svg:has(#farewell-sprig)").evaluate(element => getComputedStyle(element).animationName)).toBe("none");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [375, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 860 });
    await expect(home).toBeInViewport({ ratio: 1 });
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (browserName === "chromium") await capture(page, info, `farewell-${width}`);
  }
  await page.waitForTimeout(SETTLE_MS);
  await home.press("Enter");
  await expect(page.locator("#home-title")).toBeVisible();
});

// Regression from #762. A failed close replaced the message but kept the celebration.
test("a close that failed leaves a quiet explanation and the way home", async ({ page }) => {
  await session(page, { language: "es", typing: true });
  await page.route("**/api/session/end", route => route.fulfill({ status: 503, json: { error: "failed" } }));
  await finish(page);
  await expect(page.locator("#ended-text")).toContainText("se cerrará sola");
  await expect(page.locator("#ended-face[state=celebrating], #ended-practised, #farewell-sprig")).toHaveCount(0);
  await expect(page.locator(".farewell")).not.toHaveAttribute("data-done");
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.locator("#ended-home")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
