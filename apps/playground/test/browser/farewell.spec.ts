// The real end-of-session path, with a synthetic account, room and exercise count.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { capture, waitForMotion } from "./captures.ts";
import { session } from "./live-session.ts";

// How long a new student screen ignores presses (screens.ts, D20), plus a small margin.
const SETTLE_MS = 350;

test.describe.configure({ timeout: 90_000 });

async function finish(page: Page) {
  await page.locator("#tools-tab").click();
  await page.locator('#tools [data-tool="exit"]').click();
  await page.locator("#end-yes").click();
  await expect(page.locator("#ended-home")).toBeVisible();
  // D20 ignores presses for 300 ms even when reduced motion skips the entrance.
  await Promise.all([waitForMotion(page), page.waitForTimeout(SETTLE_MS)]);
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
  const picture = card.locator(".farewell-painting");
  await expect(picture).toHaveCSS("background-image", /goya-gallina-ciega\.webp/);
  // The animated layer keeps the clean edge and the sky from #940.
  await expect(picture).toHaveCSS("image-rendering", "pixelated");
  await expect(picture).toHaveCSS("mask-image", "none");
  await expect(picture).not.toHaveCSS("background-image", /gradient/);
  await expect(card).toHaveCSS("background-color", "rgb(197, 221, 226)");
  await expect(card.locator("svg:has(#farewell-sprig)")).toHaveCSS("animation-name", "none");
  expect(await motion(picture)).toEqual([]);
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [
    [375, 812], [480, 320], [568, 320], [695, 530], [740, 360],
    [768, 860], [1024, 860], [1280, 860], [1440, 860],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(home).toBeInViewport({ ratio: 1 });
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (browserName === "chromium") await capture(page, info, `farewell-${width}`);
  }
  await home.press("Enter");
  await expect(page.locator("#home-title")).toBeVisible();
});

function motion(scene: Locator) {
  return scene.evaluate(svg => [...new Set(svg.getAnimations({ subtree: true }).map(a => a.playState))]);
}

test("pausing a landscape also pauses the next one and the farewell, without stopping the lesson", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("aule.language", "es"));
  await session(page, { language: "en", typing: true });
  const scene = page.locator(".tutor-landscape");
  const pause = page.getByRole("button", { name: "Pause background animation" });
  const resume = page.getByRole("button", { name: "Resume background animation" });
  await expect.poll(() => motion(scene)).toEqual(["running"]);
  await pause.press("Space");
  await expect.poll(() => motion(scene)).toEqual(["paused"]);
  await page.locator("#avatar-card").evaluate(card => card.dataset.landscape = "river");
  await expect(page.locator(".tutor-river")).toBeVisible();
  await expect.poll(() => motion(scene)).toEqual(["paused"]);
  await page.route("**/api/session/end", route => route.fulfill({ json: { ended: true } }));
  await finish(page);
  const painting = page.locator(".farewell-painting");
  await expect.poll(() => motion(painting)).toEqual(["paused"]);
  await resume.press("Enter");
  await expect.poll(() => motion(painting)).toEqual(["running"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(pause).toBeHidden();
  await expect.poll(() => motion(painting)).toEqual([]);
  await expect(page.locator("#ended-home")).toBeVisible();
});

// Regression from #762. A failed close replaced the message but kept the celebration.
test("a close that failed leaves a quiet explanation and the way home", async ({ page }) => {
  await session(page, { language: "es", typing: true });
  await page.route("**/api/session/end", route => route.fulfill({ status: 503, json: { error: "failed" } }));
  await finish(page);
  await expect(page.locator("#ended-text")).toContainText("se cerrará sola");
  await expect(page.locator("#ended-face[state=celebrating], #ended-practised, #farewell-sprig, .farewell-painting")).toHaveCount(0);
  await expect(page.locator(".farewell")).not.toHaveAttribute("data-done");
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.locator("#ended-home")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a first session that was cut short is a session: the next start asks for no face again", async ({ page }) => {
  await session(page, { language: "es", typing: true });
  await page.route("**/api/session/end", route => route.fulfill({ status: 503, json: { error: "failed" } }));
  await finish(page);
  // A screen of the student's takes no press for a moment after it shows (D20).
  await page.waitForTimeout(1000);
  await page.locator("#ended-home").press("Enter");
  await expect(page.locator("#home-title")).toBeVisible();
  // It has not ended for the platform, whose list holds only those that did.
  await page.locator(".student-go").first().click();
  await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
  await expect(page.locator("#a05-title")).toHaveText("¿Hablamos?");
  await expect(page.locator("#pets")).toBeHidden();
});
