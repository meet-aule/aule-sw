// A05 in three steps (FIGMA.md D61): the faces, the microphone, then «Empezar la sesión». The specs
// that start a session go through them as a keyboard does: Enter is never taken for a repeat tap.
import { expect, type Page } from "@playwright/test";

/** From A05's first step to the one that starts the session; the microphone is asked for on the way. */
export async function toTheStart(page: Page) {
  await expect(page.locator("#pets")).toBeVisible();
  await page.locator("#lobby-next").press("Enter");
  await expect(page.locator("#lobby-check")).toBeVisible();
  await page.locator("#lobby-next").press("Enter");
  await expect(page.locator("#lobby-ready")).toBeVisible();
}
