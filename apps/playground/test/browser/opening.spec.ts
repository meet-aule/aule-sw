// What the page shows before its first screen (FIGMA.md D96), and a reload in the middle of a session
// (D22, D41), on a connection where the server's answers take their time. In each browser of
// playwright.config.ts; every account and session here is made up, and the platform is stood in for by routes.
import { expect, test, type Page } from "@playwright/test";

import { firstPageComes } from "./first-page.ts";

test.use({ locale: "es-PE" });

const SESSION = "01a215c0-9f37-718e-b5cf-bb3c99184cdd";
const family = {
  signed_in: true, subjects: ["matematica"],
  students: [{ id: "synthetic", name: "Alex", language: "es", note: "Demo." }, { id: "sibling", name: "Demo", language: "es", note: "Demo." }],
};
const open = { available: true, student_id: "synthetic", session_id: SESSION };

const opening = (page: Page) => page.locator("#opening");
const again = (page: Page) => opening(page).getByRole("link", { name: "Cargar otra vez" });
const screen = (page: Page, id: string) => page.locator(`section[data-screen="${id}"]`);

/** The platform's stand-in: `account` and `recovery` answer each time they are asked, when their promise does. */
async function platform(page: Page, account: () => Promise<object | null>, recovery: () => Promise<object> = async () => ({ available: false })) {
  await page.addInitScript(() => localStorage.setItem("aule.cookies", "read"));
  await page.route("**/api/account", async (route) => {
    const answer = await account();
    return answer ? route.fulfill({ json: answer }) : route.fulfill({ status: 502, json: { error: "platform_failed" } });
  });
  await page.route("**/api/session/recovery", async (route) => route.fulfill({ json: await recovery() }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
}

test("while the page asks who is signed in it says to wait, and past a few seconds what to do", async ({ page }) => {
  const account = Promise.withResolvers<object>();
  await platform(page, () => account.promise);
  await page.goto("./");
  await expect(opening(page)).toContainText("Un momento…");
  await expect(again(page)).toBeHidden();
  await expect(again(page)).toBeVisible({ timeout: 10_000 });
  await expect(opening(page)).toContainText("Revisa tu conexión a internet.");
  account.resolve(family);
  await expect(screen(page, "home")).toBeVisible();
  await expect(opening(page)).toBeHidden();
});

test("an account that cannot be read says so with the way to try again, not an empty page", async ({ page }) => {
  let read = 0;
  await platform(page, async () => (++read === 1 ? null : family));
  await page.goto("./");
  await expect(opening(page).getByRole("status")).toHaveText("No se pudo cargar la página.");
  await expect(opening(page)).not.toContainText("Un momento");
  await again(page).click();
  await expect(screen(page, "home")).toBeVisible();
});

test("a reload in the middle of a session opens on carrying it on, with nothing to choose first (D22)", async ({ page }) => {
  const account = Promise.withResolvers<object>();
  let asked = 0;
  // A05 asks again, and that answer never comes: it already offers what the page's load found.
  await platform(page, () => account.promise, () => (++asked === 1 ? Promise.resolve(open) : new Promise(() => {})));
  await page.goto(`./${SESSION}`);
  await expect.poll(() => asked, "asked while the account is still being read").toBe(1);
  account.resolve(family);
  await expect(page.locator("#a05-title")).toHaveText("¿Seguimos donde nos quedamos?");
  await expect(page.locator("#resume")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${SESSION}$`));
});

test("a tap on a student before the page knows of their open session waits for it, and does not ask what for", async ({ page }) => {
  const recovery = Promise.withResolvers<object>();
  await platform(page, async () => family, () => recovery.promise);
  await page.goto("./");
  await page.locator(".student-go").first().click();
  await expect(page.locator("#message")).toHaveText("Un momento…");
  await expect(screen(page, "home")).toBeVisible();
  recovery.resolve(open);
  await expect(page.locator("#a05-title")).toHaveText("¿Seguimos donde nos quedamos?");
});

test.describe("before any script", () => {
  test.use({ javaScriptEnabled: false });
  test("the document as served says to wait, and offers to load it again", async ({ page }) => {
    await firstPageComes(page);
    await page.goto("./");
    await expect(opening(page)).toContainText("Un momento…");
    await expect(again(page)).toBeVisible({ timeout: 10_000 });
  });
});
