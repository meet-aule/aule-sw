// WebKit on Linux sometimes never shows the first page a context opens, and says nothing of it. The page's
// Cross-Origin-Opener-Policy moves it to a process of its own, and the move does not end
// (https://bugs.webkit.org/show_bug.cgi?id=327297). Measured on the CI runner on 2026-12-31, with the family
// guide: 30 pages of 4062 never came, though the server had answered each within a millisecond; without
// the header, none of 5405; with the requests going through Playwright, none of 4031.
import { type Page } from "@playwright/test";

/**
 * For a test that opens a page with no `page.route` of its own: its requests go through Playwright, as they
 * do in every test that has one. The address is no one's, so nothing is answered in the server's place.
 */
export async function firstPageComes(page: Page) {
  if (page.context().browser()?.browserType().name() === "webkit") await page.route("**/no-such-address", (route) => route.continue());
}
