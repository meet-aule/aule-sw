// A05 in two steps, one decision each (FIGMA.md D61, D64), in each browser of playwright.config.ts:
// how Aule looks, then the microphone, whose step starts the session. The browser is asked for the
// microphone on an explicit press. «Volver» goes one step back, and on the first step leaves A05.
// The platform is stood in for by routes, and the microphone by a silent stream, a tone or
// by a refusal. That a repeat tap is not taken by the next step is test/session-address.test.ts's:
// here it hangs on how long the test browsers take to draw the check's face.
import { expect, test, type Page } from "@playwright/test";
import { radius } from "./corners.ts";

async function openLobby(page: Page, microphone: "granted" | "refused" | "voice", open = false, sessions: object[] = []) {
  await page.addInitScript((microphone) => {
    const counted = window as unknown as { asks: number };
    counted.asks = 0;
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      value: async () => {
        counted.asks += 1;
        if (microphone === "refused") throw new DOMException("Refused", "NotAllowedError");
        const context = new AudioContext();
        const stream = context.createMediaStreamDestination();
        Object.assign(window, { loseMicrophone() {
          const [track] = stream.stream.getAudioTracks();
          track.stop();
          track.dispatchEvent(new Event("ended"));
        } });
        // «voice»: a steady tone, loud enough for the check to hear it as a child's voice.
        if (microphone === "voice") {
          const tone = context.createOscillator();
          tone.connect(stream);
          tone.start();
          await context.resume();
        }
        return stream.stream;
      },
    });
  }, microphone);
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es", mascot: "cuy" }] } }),
  );
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions } }));
  await page.route("**/api/session/recovery", (route) =>
    route.fulfill({ json: open ? { available: true, student_id: "synthetic", session_id: "synthetic-session" } : { available: false } }),
  );
  await page.route("**/api/student/mascot", (route) => route.fulfill({ json: {} }));
  // No session starts here: the day's sessions are used up, as the server says.
  await page.route("**/api/session", (route) => route.fulfill({ status: 402, json: { error: "plan_limit", reason: "day_used" } }));
  await page.goto("./");
  if (sessions.length) await expect(page.locator("[data-student]")).toContainText("6 ejercicios");
  await page.locator(".student-go").first().click();
  await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
  // A05 takes no tap where the last screen's was for its first 1.2 s (screens.ts): the test waits as a child would.
  await page.waitForTimeout(1300);
}

const asks = (page: Page) => page.evaluate(() => (window as unknown as { asks: number }).asks);

for (const [locale, message] of [
  ["es-PE", "No se pudo empezar la sesión. Vuelve a intentarlo en un momento."],
  ["en-US", "We couldn't start the session. Try again in a moment."],
] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test("a failed start shows how to try again without exposing technical details (#273)", async ({ page }) => {
      await openLobby(page, "granted");
      // #691. The alert used to appear below every student, far off screen on a phone.
      const students = ["Prueba", "Alex", "Beto", "Cami"].map((name, i) => ({ name, id: i ? "synthetic-" + i : "synthetic", language: "es" }));
      await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students } }));
      await page.route("**/api/session", route => route.fulfill({ status: 502, json: { error: "platform", message: "synthetic upstream detail" } }));
      await page.locator("#lobby-next").press("Enter");
      // The student speaks Spanish. Back on the family screen the message follows the adult's language.
      await page.getByRole("button", { name: "Empezar escribiendo" }).press("Enter");
      await expect(page.locator('section[data-screen="home"]')).toBeVisible();
      await expect(page.locator(".student-go")).toHaveCount(students.length);
      await expect(page.getByRole("alert")).toHaveText(message);
      await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".student-go").first()).toBeVisible();
      expect(await asks(page)).toBe(0);
    });
  });
}

test("A05 asks one thing a step, and the microphone only on its own step", async ({ page }) => {
  await openLobby(page, "granted");
  const title = page.locator("#a05-title");
  const next = page.locator("#lobby-next");
  const back = page.locator("#lobby-back");

  // The faces alone: no microphone yet, no «Empezar la sesión», and no other face in the corner (AUL-59).
  await expect(title).toHaveText("Antes de empezar");
  await expect(page.locator("#pets")).toBeVisible();
  await expect(page.getByRole("group", { name: "Elige la apariencia de Aule, tu tutor" })).toBeVisible();
  await expect(page.locator("#lobby-check")).toBeHidden();
  await expect(page.locator("#join")).toBeHidden();
  await expect(next).toHaveText("Seguir");
  const progress = page.locator("#mic-progress");
  await expect(progress).toBeVisible();
  await expect(progress).toHaveText("1 de 2");
  const primary = await next.evaluate(button => {
    const { backgroundColor, color } = getComputedStyle(button);
    return { backgroundColor, color };
  });
  expect(await title.evaluate((heading) => getComputedStyle(heading, "::after").content)).toBe("none");
  expect(await asks(page)).toBe(0);

  // Choosing a mascot must not consume or dismiss the permission prompt.
  await next.press("Enter");
  await expect(title).toHaveText("¿Hablamos?");
  await expect(progress).toHaveText("2 de 2");
  await expect(title).toBeFocused();
  expect(await asks(page)).toBe(0);
  const landscape = page.locator("#mic-check");
  await expect(landscape).toBeVisible();
  expect((await landscape.boundingBox())!.height).toBeGreaterThan(100);
  await expect(landscape.locator(".mic-portrait")).toBeInViewport();
  const pause = landscape.getByRole("button", { name: "Pausar la animación del fondo" });
  await pause.press("Enter");
  await expect(landscape.locator(".scenery-flock")).toHaveCSS("animation-play-state", "paused");
  await landscape.getByRole("button", { name: "Reanudar la animación del fondo" }).press("Enter");
  await expect(landscape.locator(".scenery-flock")).toHaveCSS("animation-play-state", "running");
  expect(await asks(page)).toBe(0);
  const enable = page.getByRole("button", { name: "Activar micrófono" });
  await expect(enable).toHaveCSS("background-color", primary.backgroundColor);
  await expect(enable).toHaveCSS("color", primary.color);
  await expect(enable).toHaveCSS("border-radius", await radius(page, 16));
  await expect(page.locator("#join")).toHaveText("Empezar escribiendo");
  await enable.press("Enter");
  await expect(enable).toBeHidden();
  await expect(title).toHaveText("Di «Hola, Aule»");
  await expect(page.locator("#pets")).toBeHidden();
  const teach = page.locator("#lobby-teach");
  await expect(teach).toHaveText(/barra\sespaciadora|el\sbotón/);
  await expect(teach).toBeVisible();
  const talk = page.locator("#lobby-talk");
  await expect(talk).toBeEnabled();
  await expect(talk).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#check-status")).toHaveText("");
  // The space bar holds it, wherever the focus is, and letting go ends it.
  const bar = (await talk.boundingBox())!;
  await page.keyboard.down("Space");
  await expect(talk).toHaveAttribute("aria-pressed", "true");
  // The check's line takes the teaching line's place while it has one, so the bar stays where it was. The
  // fake microphone's tone can be heard as soon as it is held.
  await expect(page.locator("#check-status")).toHaveText(/^(Sin soltar, di «Hola,\sAule»\.|Te escucho\.)$/);
  await expect(teach).toBeHidden();
  expect((await talk.boundingBox())!.y).toBe(bar.y);
  await page.keyboard.up("Space");
  await expect(talk).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#mic-retry")).toBeHidden();
  await expect(page.locator("#sound-test")).toHaveCount(0);
  await expect(next).toBeHidden();
  await expect(page.locator("#join")).toHaveText("Empezar la sesión");
  await expect(page.locator("#join")).toBeEnabled();
  expect(await asks(page)).toBe(1);

  // The browser's Back and Forward go between the steps as «Volver» and «Seguir» do.
  await page.goBack();
  await expect(title).toHaveText("Antes de empezar");
  await page.goForward();
  await expect(title).toHaveText("Di «Hola, Aule»");

  // «Volver» one step back; the microphone already checked is not asked for again.
  await back.press("Enter");
  await expect(title).toHaveText("Antes de empezar");
  await expect(page.locator("#pets")).toBeVisible();
  await next.press("Enter");
  await expect(page.locator("#lobby-check")).toBeVisible();
  expect(await asks(page)).toBe(1);
  await back.press("Enter");
  await expect(title).toHaveText("Antes de empezar");
  // On the first step, «Volver» leaves A05.
  await back.press("Enter");
  await expect(page.locator('section[data-screen="a05"]')).toBeHidden();
});

// Regression: #685. A disconnected microphone still showed an active talk button.
test("losing the checked microphone offers typing and a retry without another prompt", async ({ page }) => {
  await openLobby(page, "granted");
  await page.locator("#lobby-next").press("Enter");
  await page.locator("#mic-activate").press("Enter");
  await expect(page.locator("#lobby-talk")).toBeEnabled();
  await page.evaluate(() => (window as typeof window & { loseMicrophone(): void }).loseMicrophone());
  await expect(page.locator("#lobby-talk")).toBeHidden();
  await expect(page.locator("#join")).toHaveText("Empezar escribiendo");
  await expect(page.locator("#mic-retry")).toBeVisible();
  await expect(page.locator("#check-status")).toHaveText("Tu micrófono no está disponible.");
  expect(await asks(page)).toBe(1);
  await page.locator("#mic-retry").press("Enter");
  await expect(page.locator("#lobby-talk")).toBeVisible();
  await expect(page.locator("#lobby-talk")).toBeEnabled();
  await expect(page.locator("#join")).toHaveText("Empezar la sesión");
  expect(await asks(page)).toBe(2);
});

test("typing can open a session without a microphone request", async ({ page }) => {
  await openLobby(page, "granted");
  await page.locator("#lobby-next").press("Enter");
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/session"));
  await page.getByRole("button", { name: "Empezar escribiendo" }).press("Enter");
  await request;
  expect(await asks(page)).toBe(0);
});

test("a refused microphone says so on its step, and the session starts by typing", async ({ page, browserName, isMobile }) => {
  await openLobby(page, "refused");
  await page.locator("#lobby-next").press("Enter");
  await page.locator("#mic-activate").press("Enter");
  await expect(page.locator("#a05-title")).toHaveText("Falta activar el micrófono");
  await expect(page.locator("#lobby-talk")).toBeHidden();
  await expect(page.locator("#check-help > span")).toHaveCount(2);
  const help = page.locator("#check-help");
  await expect(help).toContainText("Permitir");
  if (browserName === "webkit") {
    await expect(help.getByRole("img", { name: "el menú de página" })).toBeVisible();
    await expect(help).toContainText(isMobile ? "Configuración de sitio web" : "Configuración del sitio web");
  } else {
    await expect(help).not.toContainText("Safari");
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.locator("#join")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#mic-retry")).toBeInViewport({ ratio: 1 });
  expect(await asks(page)).toBe(1);
  await page.locator("#mic-retry").press("Enter");
  await expect.poll(() => asks(page)).toBe(2);
  await expect(page.locator("#lobby-talk")).toBeDisabled();
  await expect(page.locator("#mic-retry")).toBeVisible();
  await expect(page.locator("#check-help")).not.toBeEmpty();
  await expect(page.locator("#join")).toHaveText("Empezar escribiendo");
  await expect(page.locator("#join")).toBeEnabled();
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/session"));
  await page.locator("#join").press("Enter");
  await request;
  expect(await asks(page)).toBe(2);
});

test("a session left open goes straight to the last step, to carry it on", async ({ page }) => {
  await openLobby(page, "granted", true);
  await expect(page.locator("#a05-title")).toHaveText("¿Seguimos donde nos quedamos?");
  await expect(page.locator("#pets")).toBeHidden();
  await expect(page.locator("#resume")).toBeVisible();
  await expect(page.locator("#restart")).toBeVisible();
  await expect(page.locator("#join")).toBeHidden();
  // Said where a screen reader hears it, outside every step.
  await expect(page.locator("#recovery-note")).not.toBeEmpty();
  expect(await page.locator("#recovery-note").evaluate((line) => Boolean(line.closest("[hidden]")))).toBe(false);
  // The microphone is asked for there, the step before it never having shown.
  await expect.poll(() => asks(page)).toBe(1);
  // «Volver» leaves A05 at once.
  await page.locator("#lobby-back").press("Enter");
  await expect(page.locator('section[data-screen="a05"]')).toBeHidden();
});

test("once the check hears the child, letting go starts the session, with the bar's ring", async ({ page, browserName }) => {
  // The tone has to reach the check's meter: Chromium runs the page's audio in the test without a gesture.
  test.skip(browserName !== "chromium", "an audible stand-in for the microphone");
  await openLobby(page, "voice");
  let starts = 0;
  await page.route("**/api/session", (route) => {
    starts += 1;
    return route.fulfill({ status: 402, json: { error: "plan_limit", reason: "day_used" } });
  });
  await page.locator("#lobby-next").press("Enter");
  await page.locator("#mic-activate").press("Enter");
  const talk = page.locator("#lobby-talk");
  await expect(talk).toBeEnabled();
  await page.keyboard.down("Space");
  await expect(page.locator("#check-status")).toHaveText("Te escucho.");
  await expect(talk).toHaveAttribute("data-heard", "true");
  // Nothing starts while the button is held: the child is still talking.
  expect(starts).toBe(0);
  await page.keyboard.up("Space");
  await expect.poll(() => starts).toBe(1);
});

test.describe("coming back", () => {
test.use({ locale: "es-PE" });
test("a student who comes back starts at the microphone with their face, and changes it from there (D77)", async ({ page }) => {
  const last = { day: new Date().toISOString(), minutes: 18, kind: null, subject: null, skills: [], tried: 6, breaks: 0, ending: "child_ended" };
  await openLobby(page, "granted", false, [last]);
  const title = page.locator("#a05-title");
  const change = page.getByRole("button", { name: "Cambiar personaje" });
  await expect(title).toHaveText("¿Hablamos?");
  await expect(page.locator("#pets")).toBeHidden();
  await expect(page.locator("#mic-progress")).toBeHidden();
  // The browser has not allowed the microphone yet: still nothing is asked without a press.
  expect(await asks(page)).toBe(0);
  const back = (await page.locator("#lobby-back").boundingBox())!;
  const scene = (await page.locator("#mic-check").boundingBox())!;
  expect(back.y + back.height, "«Volver» stays above the card").toBeLessThanOrEqual(scene.y);

  await change.press("Enter");
  await expect(page.locator("#pets")).toBeVisible();
  await expect(change).toBeHidden();
  await page.locator("#lobby-next").press("Enter");
  await expect(title).toHaveText("¿Hablamos?");
  await expect(change).toBeVisible();
  // One «Volver» leaves: the faces are not a step behind.
  await page.locator("#lobby-back").press("Enter");
  await expect(page.locator('section[data-screen="a05"]')).toBeHidden();
});
});
