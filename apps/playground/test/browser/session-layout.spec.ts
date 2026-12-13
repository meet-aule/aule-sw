// The session's layout in each browser of playwright.config.ts (AUL-9, FIGMA.md D55): the
// whiteboard first, one wide bar to talk under it, Aule's card and the conversation beside
// them on a wide screen; on a phone Aule's card, the board, the conversation and the bar, in
// that order; and a hold's burst that stays out of the way. A session needs a platform and a
// tutor, so the markup's session screen is shown as screens.js would show it, with held turns
// on; session-screen.spec.ts runs a session against a stand-in room, in Chromium.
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
    for (const id of ["talk", "clock"]) (document.getElementById(id) as HTMLElement).hidden = false;
    (document.getElementById("clock") as HTMLElement).textContent = "18:42";
  });
  await expect(page.locator("#talk")).toBeVisible();
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).boundingBox();
  expect(found, selector).not.toBeNull();
  return found as Box;
}

const bottom = (one: Box) => one.y + one.height;
const right = (one: Box) => one.x + one.width;

test("on a wide screen the whiteboard takes most of it, the bar to talk is under it, and Aule's card and the conversation are on the right", async ({ page, isMobile }) => {
  test.skip(isMobile === true, "the phone's layout is the next test");
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSession(page);
  const [board, card, chat, talk, tab, end, clock] = await Promise.all(
    ["#whiteboard", "#avatar-card", ".session-chat", "#talk", "#tools-tab", "#end", "#clock"].map((selector) => box(page, selector)),
  );
  expect(right(board)).toBeLessThanOrEqual(chat.x);
  expect(board.width).toBeGreaterThan(chat.width * 1.5);
  expect(board.height).toBeGreaterThan(400);
  // One bar, as wide as the board and under it, with the tab hanging from the frame between them.
  expect(talk.y).toBeGreaterThanOrEqual(bottom(board));
  expect(Math.abs(talk.x - board.x)).toBeLessThan(2);
  expect(Math.abs(talk.width - board.width)).toBeLessThan(2);
  expect(talk.height).toBeGreaterThanOrEqual(60);
  expect(tab.y).toBeLessThan(bottom(board));
  expect(bottom(tab)).toBeGreaterThan(bottom(board));
  expect(bottom(tab)).toBeLessThanOrEqual(talk.y);
  // Aule's card over the conversation, the clock and «Terminar» in its corner.
  expect(bottom(card)).toBeLessThanOrEqual(chat.y);
  expect(Math.abs(card.x - chat.x)).toBeLessThan(2);
  for (const one of [end, clock]) {
    expect(one.y).toBeGreaterThanOrEqual(card.y);
    expect(bottom(one)).toBeLessThanOrEqual(bottom(card));
    expect(right(one)).toBeLessThanOrEqual(right(card));
    expect(one.x).toBeGreaterThan(card.x + card.width / 2);
  }
  // The box to type to Aule is at the foot of the conversation.
  const typed = await box(page, "#type");
  expect(bottom(typed)).toBeGreaterThan(bottom(chat) - 20);
  // The whole screen, and no more.
  const page_ = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth, tall: document.documentElement.scrollHeight }));
  expect(page_.wide).toBeLessThanOrEqual(1280);
  expect(page_.tall).toBeLessThanOrEqual(800);
});

test("on a 375 px phone Aule's card, the board, the conversation and the bar to talk stack, with nothing wider than the screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSession(page);
  const [card, board, stage, chat, talk, end] = await Promise.all(
    ["#avatar-card", "#whiteboard", "#stage", ".session-chat", "#talk", "#end"].map((selector) => box(page, selector)),
  );
  expect(bottom(card)).toBeLessThanOrEqual(board.y);
  expect(bottom(board)).toBeLessThanOrEqual(chat.y);
  expect(bottom(chat)).toBeLessThanOrEqual(talk.y);
  // The board has the screen's width, less the page's edge and the frame, at 800 × 480's shape.
  expect(stage.width).toBeGreaterThanOrEqual(375 - 34 - 1);
  expect(stage.height).toBeGreaterThanOrEqual(Math.floor((375 - 34) * 0.6));
  // The bar is a thumb's size, on the first screen, and «Terminar» is in the card.
  expect(talk.height).toBeGreaterThanOrEqual(48);
  expect(talk.width).toBeGreaterThanOrEqual(300);
  expect(right(talk)).toBeLessThanOrEqual(375);
  expect(bottom(talk)).toBeLessThanOrEqual(812);
  expect(end.y).toBeGreaterThanOrEqual(card.y);
  expect(bottom(end)).toBeLessThanOrEqual(bottom(card));
  expect(end.height).toBeGreaterThanOrEqual(44);
  // Regression: #583's review, Aule's latest line started a pixel under «Terminar», which is drawn
  // over the row above it, and read as crowded: the line keeps clear room under the button.
  await page.evaluate(() => {
    (document.getElementById("tutor-line") as HTMLElement).textContent = "Pinté tres de las ocho partes. ¿Qué fracción del círculo está pintada?";
    (document.getElementById("avatar-card") as HTMLElement).setAttribute("data-said", "");
  });
  const [line, ended] = await Promise.all(["#tutor-line", "#end"].map((selector) => box(page, selector)));
  expect(line.y - bottom(ended)).toBeGreaterThanOrEqual(6);
  expect(bottom(line)).toBeLessThanOrEqual(bottom(await box(page, "#avatar-card")));
  const widths = await page.evaluate(() => {
    const surface = document.querySelector(".work") as HTMLElement;
    return { page: document.documentElement.scrollWidth, surface: surface.scrollWidth - surface.clientWidth };
  });
  expect(widths.page).toBeLessThanOrEqual(375);
  expect(widths.surface).toBeLessThanOrEqual(0);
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
