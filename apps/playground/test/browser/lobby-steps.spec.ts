// A05 in three steps, one decision each (FIGMA.md D61), in each browser of playwright.config.ts:
// who keeps the student company, the microphone, then «Empezar la sesión». The browser is asked
// for the microphone only as its step shows; «Volver» goes one step back, and on the first step
// leaves A05; a tap where a face was, just after its step went on, is not taken. The platform is
// stood in for by routes, and the microphone by a silent stream, or by a refusal.
import { expect, test, type Page } from "@playwright/test";

async function openLobby(page: Page, microphone: "granted" | "refused") {
  await page.addInitScript((refused) => {
    const counted = window as unknown as { asks: number };
    counted.asks = 0;
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      value: async () => {
        counted.asks += 1;
        if (refused) throw new DOMException("Refused", "NotAllowedError");
        return new AudioContext().createMediaStreamDestination().stream;
      },
    });
  }, microphone === "refused");
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es", mascot: "cuy" }] } }),
  );
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/mascot", (route) => route.fulfill({ json: {} }));
  // No session starts here: the day's sessions are used up, as the server says.
  await page.route("**/api/session", (route) => route.fulfill({ status: 429, json: { error: "daily_limit" } }));
  await page.goto("./");
  await page.locator(".student-go").first().click();
  await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
  // A05 takes no tap where the last screen's was for its first 1.2 s (screens.ts): the test waits as a child would.
  await page.waitForTimeout(1300);
}

const asks = (page: Page) => page.evaluate(() => (window as unknown as { asks: number }).asks);

test("A05 asks one thing a step, and the microphone only on its own step", async ({ page }) => {
  await openLobby(page, "granted");
  const title = page.locator("#a05-title");
  const next = page.locator("#lobby-next");
  const back = page.locator("#lobby-back");

  // The faces alone: no microphone yet, no «Empezar la sesión».
  await expect(title).toHaveText("Antes de empezar");
  await expect(page.locator("#pets")).toBeVisible();
  await expect(page.locator("#lobby-check")).toBeHidden();
  await expect(page.locator("#join")).toBeHidden();
  await expect(page.locator("#sound-test")).toBeHidden();
  await expect(next).toHaveText("Seguir");
  expect(await asks(page)).toBe(0);

  // The microphone alone, asked for now; no failure's words while it works.
  await next.press("Enter");
  await expect(title).toHaveText("Prueba tu micrófono");
  await expect(title).toBeFocused();
  await expect(page.locator("#pets")).toBeHidden();
  await expect(page.locator("#lobby-mic")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#mic-retry")).toBeHidden();
  await expect(page.locator("#sound-test")).toBeVisible();
  await expect(page.locator("#join")).toBeHidden();
  expect(await asks(page)).toBe(1);

  // Ready: one button, by voice.
  await next.press("Enter");
  await expect(title).toHaveText("Todo está listo");
  await expect(next).toBeHidden();
  await expect(page.locator("#sound-test")).toBeHidden();
  await expect(page.locator("#join")).toHaveText("Empezar la sesión");
  await expect(page.locator("#join")).toBeEnabled();

  // «Volver» one step at a time; the microphone already checked is not asked for again.
  await back.press("Enter");
  await expect(title).toHaveText("Prueba tu micrófono");
  await back.press("Enter");
  await expect(title).toHaveText("Antes de empezar");
  await expect(page.locator("#pets")).toBeVisible();
  await next.press("Enter");
  await expect(page.locator("#lobby-check")).toBeVisible();
  expect(await asks(page)).toBe(1);
  await back.press("Enter");
  // On the first step, «Volver» leaves A05.
  await back.press("Enter");
  await expect(page.locator('section[data-screen="a05"]')).toBeHidden();
});

test("a refused microphone says so on its step, and the session starts by typing", async ({ page }) => {
  await openLobby(page, "refused");
  await page.locator("#lobby-next").press("Enter");
  await expect(page.locator("#a05-title")).toHaveText("Prueba tu micrófono");
  await expect(page.locator("#mic-retry")).toBeVisible();
  await expect(page.locator("#check-help")).not.toBeEmpty();
  await page.locator("#lobby-next").press("Enter");
  await expect(page.locator("#a05-title")).toHaveText("Todo está listo");
  await expect(page.locator("#join")).toHaveText("Empezar escribiendo");
  await expect(page.locator("#join")).toBeEnabled();
});

test("a second tap where a face was, just after it went on to the microphone, is not taken", async ({ page }) => {
  await openLobby(page, "granted");
  const face = await page.locator("#pet-rex").boundingBox();
  expect(face).not.toBeNull();
  const x = face!.x + face!.width / 2;
  const y = face!.y + face!.height / 2;
  await page.mouse.click(x, y);
  await expect(page.locator("#lobby-check")).toBeVisible();
  await expect(page.locator('#pets input[value="rex"]')).toBeChecked();
  // The same spot again, as a double tap lands: the microphone's step stays as it is.
  await page.mouse.click(x, y);
  await expect(page.locator("#message")).toContainText("Espera un momento y vuelve a pulsar el botón.");
  await expect(page.locator("#lobby-check")).toBeVisible();
  await expect(page.locator("#lobby-mic")).toHaveAttribute("aria-pressed", "true");
});
