// The session's layout in each browser of playwright.config.ts (AUL-9): the board
// first, the two large buttons under it, the conversation beside it on a wide
// screen and after them on a phone, and a hold's burst that stays out of the way.
// A session needs a platform and a tutor, so the markup's session screen is shown
// as screens.js would show it, with held turns on.
import { expect, test, type Page } from "@playwright/test";

type Box = { x: number; y: number; width: number; height: number };

async function openSession(page: Page): Promise<void> {
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { google_client_id: null, providers: ["email"], signed_in: false } }),
  );
  await page.goto("./");
  await expect(page.locator('section[data-screen="p01"]')).toBeVisible();
  await page.evaluate(() => {
    for (const section of document.querySelectorAll<HTMLElement>("section[data-screen]")) {
      section.hidden = section.dataset.screen !== "session";
    }
    document.documentElement.dataset.screen = "session";
    document.documentElement.dataset.surface = "ink";
    document.querySelector("main")?.classList.add("push-to-talk");
    for (const id of ["talk", "cam"]) (document.getElementById(id) as HTMLElement).hidden = false;
  });
  await expect(page.locator("#talk")).toBeVisible();
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).boundingBox();
  expect(found, selector).not.toBeNull();
  return found as Box;
}

test("on a wide screen the board takes most of it, the two buttons sit under it and the conversation is on the right", async ({ page, isMobile }) => {
  test.skip(isMobile === true, "the phone's layout is the next test");
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSession(page);
  const [stage, chat, talk, cam] = await Promise.all(["#stage", ".session-chat", "#talk", "#cam"].map((selector) => box(page, selector)));
  expect(stage.x + stage.width).toBeLessThanOrEqual(chat.x);
  expect(stage.width).toBeGreaterThan(chat.width * 1.5);
  expect(stage.height).toBeGreaterThan(400);
  expect(talk.y).toBeGreaterThanOrEqual(stage.y + stage.height);
  expect(Math.abs(cam.y - talk.y)).toBeLessThan(2);
  expect(cam.x).toBeGreaterThan(talk.x);
  expect(talk.height).toBeGreaterThanOrEqual(88);
  // The box to type to Aule is at the foot of the conversation.
  const typed = await box(page, "#type");
  expect(typed.y + typed.height).toBeGreaterThan(chat.y + chat.height - 20);
});

test("on a 375 px phone the board, the two buttons and the conversation stack, with nothing wider than the screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSession(page);
  const [stage, chat, talk, cam] = await Promise.all(["#stage", ".session-chat", "#talk", "#cam"].map((selector) => box(page, selector)));
  expect(stage.y + stage.height).toBeLessThanOrEqual(talk.y);
  expect(talk.y + talk.height).toBeLessThanOrEqual(chat.y);
  expect(Math.abs(cam.y - talk.y)).toBeLessThan(2);
  for (const button of [talk, cam]) {
    expect(button.height).toBeGreaterThanOrEqual(48);
    expect(button.width).toBeGreaterThanOrEqual(120);
    expect(button.x + button.width).toBeLessThanOrEqual(375);
  }
  // The talk button is on the first screen.
  expect(talk.y + talk.height).toBeLessThanOrEqual(812);
  const widths = await page.evaluate(() => {
    const main = document.querySelector(".session-main") as HTMLElement;
    return { page: document.documentElement.scrollWidth, main: main.scrollWidth - main.clientWidth };
  });
  expect(widths.page).toBeLessThanOrEqual(375);
  expect(widths.main).toBeLessThanOrEqual(0);
});

test("a hold bursts from the disc without taking the pointer, and not at all with less motion", async ({ page }) => {
  await openSession(page);
  await page.evaluate(() => document.getElementById("talk")?.setAttribute("aria-pressed", "true"));
  const burst = () =>
    page.evaluate(() => {
      const disc = document.querySelector(".talk-disc") as HTMLElement;
      const after = getComputedStyle(disc, "::after");
      return { animation: after.animationName, pointer: after.pointerEvents, ring: getComputedStyle(disc, "::before").animationName };
    });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await burst()).toEqual({ animation: "talk-sparks", pointer: "none", ring: "talk-rainbow" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await burst()).toEqual({ animation: "none", pointer: "none", ring: "none" });
});
