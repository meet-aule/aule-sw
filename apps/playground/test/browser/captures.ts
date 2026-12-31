// A picture of the page for whoever reviews a change of look. It is attached to its test, which a
// local report shows, and written to test-results/captures/<project>-<name>.png, which CI keeps as
// the artifact playwright-captures-<part> whether the run passed or not (.github/workflows/ci.yml):
// an attachment given as bytes is kept nowhere by CI's reporters. The project's name comes first
// because a part of CI's run is two projects in one call. The pages are the tests' own: an
// invented account and invented words.
import { mkdir, writeFile } from "node:fs/promises";

import type { Locator, Page, TestInfo } from "@playwright/test";

const CAPTURES = new URL("../../test-results/captures/", import.meta.url);

/** Wait for a screen's entrance, leaving any looping scenery and mascots alone. */
export async function waitForMotion(page: Page) {
  await page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished)));
}

export async function picture(page: Page, info: TestInfo, name: string) {
  await waitForMotion(page);
  await capture(page, info, name);
}

export async function capture(shown: Page | Locator, info: TestInfo, name: string): Promise<void> {
  const body = await shown.screenshot();
  await mkdir(CAPTURES, { recursive: true });
  await writeFile(new URL(`${info.project.name}-${name}.png`, CAPTURES), body);
  await info.attach(name, { body, contentType: "image/png" });
}
