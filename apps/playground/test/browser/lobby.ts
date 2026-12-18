// A05 in two steps (FIGMA.md D61, D64): the faces, then the microphone, whose step starts the session. The
// specs that start a session go through them as a keyboard does: Enter is never taken for a repeat tap.
import { expect, type Page } from "@playwright/test";

/** From A05's first step to the one that starts the session; voice tests supply a fake microphone. */
export async function toTheStart(page: Page, mode: "voice" | "text" = "voice") {
  await expect(page.locator("#pets")).toBeVisible();
  await page.locator("#lobby-next").press("Enter");
  await expect(page.locator("#lobby-check")).toBeVisible();
  if (mode === "voice") await page.locator("#mic-activate").press("Enter");
  await expect(page.locator("#join")).toBeVisible();
}
