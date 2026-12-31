// What the tests here take from Playwright, and how they open a page: test/browser-pages.test.ts fails for
// one that opens it another way.
//
// A workaround for https://bugs.webkit.org/show_bug.cgi?id=327297: when that is fixed, it can go, and the tests
// take `test` from Playwright again.
//
// WebKit on Linux sometimes never shows the first page a context opens, and says nothing of it: the page's
// Cross-Origin-Opener-Policy moves it to a process of its own, and the move does not end. Measured on the CI
// runner on 2026-12-31 with the family guide: 30 pages of 4062 never came, though the server had answered
// each within a millisecond; with the requests going through Playwright, none of 4031.
import { test as playwright, type Browser, type BrowserContext, type BrowserContextOptions } from "@playwright/test";

export * from "@playwright/test";

/** In WebKit, has the context's requests go through Playwright. The address is no one's: the server answers them all. */
async function routed(context: BrowserContext) {
  if (context.browser()?.browserType().name() === "webkit") await context.route("**/no-such-address", (route) => route.continue());
  return context;
}

export const test = playwright.extend({
  context: async ({ context }, use) => use(await routed(context)),
});

/** A context of a test's own, in place of `browser.newContext`. */
export const newContext = async (browser: Browser, options?: BrowserContextOptions) => routed(await browser.newContext(options));
