// Opens the page once in each browser before any test does.
//
// The first page a browser opens on the CI runner is slow, and a test pays for it out of its
// own time. Measured on 2026-12-07 on main: the first test of desktop WebKit in each worker
// took 10 to 19 seconds and the ones after it 2 to 4; when that first test was the entry's,
// its screen was still hidden after the five seconds its expectation waits, and it failed
// (twice that day). WebKit as an iPhone and as an iPad, which run later, started in 3 to 4
// seconds: what is slow is the first start on the machine, not each one.
//
// Only the browsers installed here: a part of CI installs its own and no more, and this step
// is not told which projects were asked for. One that is missing still fails its own tests.
import { existsSync } from "node:fs";

import { chromium, firefox, webkit, type FullConfig } from "@playwright/test";

import { firstPageComes } from "./first-page.ts";

export default async function warmUp(config: FullConfig): Promise<void> {
  const entry = config.projects[0]?.use.baseURL;
  if (!entry) throw new Error("the browsers' base URL is not set");
  for (const kind of [chromium, firefox, webkit]) {
    if (!existsSync(kind.executablePath())) continue;
    const browser = await kind.launch();
    try {
      const page = await browser.newPage();
      await firstPageComes(page);
      await page.goto(entry, { waitUntil: "load", timeout: 120_000 });
    } finally {
      await browser.close();
    }
  }
}
