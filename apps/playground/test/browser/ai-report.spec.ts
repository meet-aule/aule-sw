// «Reportar» (web/src/ai-report.ts, FIGMA.md D57) in each browser of playwright.config.ts: under a
// summary on «Ver resúmenes», where it asks why and sends which session and why, and in a
// session, under a line of Aule's. The page is the built one, served by the tests' server; the
// account, the summaries and the session are invented, the page's server is stood in for, and
// the session's room is the eval's stand-in (evals/board/stand-in-room.ts), in Chromium as
// session-screen.spec.ts runs it.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test, type Page } from "@playwright/test";
import { toTheStart } from "./lobby.ts";

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const standIn = readFile(new URL("../../evals/board/stand-in-room.ts", import.meta.url), "utf8").then((source) => stripTypeScriptTypes(source));

type Sent = { body: unknown; type: string | undefined };

/** Stands in for the page's server: keeps each report it is sent, and answers `status()`. */
async function reportsTo(page: Page, status: () => number = () => 201): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.route("**/api/ai-report", (route) => {
    sent.push({ body: route.request().postDataJSON(), type: route.request().headers()["content-type"] });
    const answer = status();
    return route.fulfill({ status: answer, json: answer === 201 ? { reported: true } : { error: "not_reported" } });
  });
  return sent;
}

/** «Ver resúmenes» of an invented student: one summary that names its session, and one that does not. */
async function summaries(page: Page, language = "es") {
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba" }] } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/known", (route) =>
    route.fulfill({
      json: {
        practice: { revisit: [] },
        sessions: [
          { day: "2026-01-10T15:00:00Z", summary: "Practicó fracciones con dibujos y resolvió tres ejercicios.", next: "Comparar fracciones con distinto denominador.", session_id: SESSION },
          // As a server from before the summaries named their session sends it.
          { day: "2026-01-08T15:00:00Z", summary: "Repasó sumas hasta 20.", next: "" },
        ],
      },
    }),
  );
  // The page would follow the browser's language: the test says which.
  await page.goto(`./?lang=${language}`);
  await page.locator(".student-summaries").click();
  await expect(page.locator("#summary-list > li")).toHaveCount(2);
}

const first = (page: Page) => page.locator("#summary-list > li").first();
// The reasons take no press for a moment after they open (SETTLE_MS, FIGMA.md D20): a person reads them first.
const read = (page: Page) => page.waitForTimeout(700);

test("under a summary, «Reportar este resumen» opens the two reasons, and a reason sends which session and why", async ({ page }) => {
  const sent = await reportsTo(page);
  await summaries(page);
  const open = first(page).getByRole("button", { name: "Reportar este resumen" });
  await expect(open).toBeVisible();
  await expect(open).toHaveAttribute("aria-expanded", "false");
  const reasons = first(page).getByRole("group", { name: "Reportar este resumen" });
  await expect(reasons).toBeHidden();
  // A summary that does not name its session cannot be reported, and offers nothing.
  await expect(page.locator("#summary-list > li").nth(1).locator(".ai-report")).toHaveCount(0);

  await open.click();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await expect(reasons.getByRole("button")).toHaveText(["Es ofensivo o no es para niños", "Está equivocado"]);
  // The button again puts them away, and nothing is sent by looking.
  await open.click();
  await expect(reasons).toBeHidden();
  expect(sent).toEqual([]);

  // A reason pressed as the reasons open is the second tap of a double tap, and reports nothing.
  // Both presses in one script, so no slow machine puts the moment between them.
  await first(page).locator(".ai-report").evaluate((box) => {
    box.querySelector<HTMLButtonElement>(".ai-report-open")!.click();
    box.querySelector<HTMLButtonElement>(".ai-report-reasons button")!.click();
  });
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await page.waitForTimeout(200);
  await expect(first(page).getByRole("status")).toBeHidden();
  expect(sent).toEqual([]);
  await open.click();
  await expect(reasons).toBeHidden();

  // By keyboard: Enter opens them and Enter on a reason sends it; the keyboard's place is then the line that says so.
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await read(page);
  await reasons.getByRole("button", { name: "Está equivocado" }).focus();
  await page.keyboard.press("Enter");
  const status = first(page).getByRole("status");
  await expect(status).toHaveText("Recibimos tu reporte.");
  await expect(status).toBeFocused();
  await expect(open).toBeHidden();
  await expect(reasons).toBeHidden();
  // Which session, that it is the summary, and why: no time, and not a word of the summary.
  expect(sent).toEqual([{ body: { session_id: SESSION, about: "summary", reason: "wrong" }, type: "application/json" }]);
  // Leaving the screen and coming back draws the summaries, and their controls, again.
  await page.locator("#summaries-back").click();
  await expect(page.locator("#summary-list > li")).toHaveCount(0);
});

test("a report the server does not take says so, stays open, and goes at the next try; in English with the page", async ({ page }) => {
  let answer = 404;
  const sent = await reportsTo(page, () => answer);
  await summaries(page, "en");
  const open = first(page).getByRole("button", { name: "Report this summary" });
  await open.click();
  await read(page);
  const offensive = first(page).getByRole("button", { name: "It is offensive or not for children" });
  await offensive.click();
  const status = first(page).getByRole("status");
  await expect(status).toHaveText("It couldn't be sent.");
  await expect(offensive).toBeEnabled();
  await expect(open).toBeVisible();
  answer = 201;
  await offensive.click();
  await expect(status).toHaveText("We got your report.");
  expect(sent.map((one) => one.body)).toEqual(Array(2).fill({ session_id: SESSION, about: "summary", reason: "offensive" }));
});

test("on a 360 px phone the reasons fit the screen, each large enough to tap", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await reportsTo(page);
  await summaries(page);
  // On #702 and #703 Chromium measured the 44 px link at 43.99997 px during the screen's translation.
  // Measure the resting targets. With reduced motion there is no animation to wait for.
  await page.locator('.screen[data-screen="summaries"]').evaluate(async (screen) => {
    await Promise.all(screen.getAnimations().map((animation) => animation.finished));
  });
  // On a phone the control has the full page width beneath the family bar (D56).
  const bar = (await page.locator("#family-sidebar").boundingBox())!;
  expect(bar.width).toBe(360);
  const open = first(page).getByRole("button", { name: "Reportar este resumen" });
  const link = (await open.boundingBox())!;
  expect(link.height).toBeGreaterThanOrEqual(44);
  expect(link.x).toBeGreaterThanOrEqual(0);
  expect(link.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await open.click();
  await expect(first(page).getByRole("group", { name: "Reportar este resumen" }).getByRole("button")).toHaveCount(2);
  const buttons = first(page).locator(".ai-report-reasons button");
  for (const box of await buttons.evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, right, height }) => ({ left, right, height })))) {
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(360);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test.describe("in a session", () => {
  test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
  // A session is opened through the lobby, as a student opens it: that alone is most of the time.
  test.describe.configure({ timeout: 90_000 });

  /** A family's session with its tutor in, as session-screen.spec.ts opens it, and the reports it sends. */
  async function session(page: Page, { width = 1280, height = 800 } = {}) {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      // A microphone that hears nothing, for A05 to check and the session to publish.
      Object.defineProperty(MediaDevices.prototype, "getUserMedia", { value: async () => new AudioContext().createMediaStreamDestination().stream });
    });
    await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
    await page.route("**/api/step", (route) => route.fulfill({ status: 409, json: { error: "not_engine" } }));
    await page.route("**/api/session", (route) =>
      route.fulfill({ json: { session_id: SESSION, serverUrl: "wss://stand-in.invalid", token: "stand-in", engine: false, expiresInSeconds: 1200 } }),
    );
    await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es" }] } }));
    await page.route(/\/session-client\.js(\?|$)/, async (route) => route.fulfill({ contentType: "text/javascript", body: await standIn }));
    const sent = await reportsTo(page);
    await page.goto("./", { waitUntil: "load" });
    await page.locator(".student-go").first().click();
    await toTheStart(page);
    await page.locator("#join:enabled").waitFor();
    // The microphone answered: the practice's talk button can be held (D66).
  await page.locator("#lobby-talk:enabled").waitFor();
    // A05 ignores taps for 1.2 s after it shows (D20); its button is pressed as a keyboard presses it.
    await page.waitForTimeout(1300);
    await page.evaluate(() => document.getElementById("join")?.click());
    await page.waitForFunction(() => document.documentElement.dataset.screen === "session" && "standIn" in window);
    await page.evaluate(() => window.standIn.tutorJoins({ "aule.turns": "manual", "aule.photos": "stream" }));
    await page.locator("#talk:not([hidden])").waitFor();
    await page.waitForTimeout(500);
    return sent;
  }

  const says = (page: Page, text: string) => page.evaluate((words) => window.standIn.says(words), text);

  test("each line of Aule's has «Reportar» under it; a reason sends the session, why and how long ago, and Space still talks", async ({ page }) => {
    const sent = await session(page);
    await says(page, "Mira la pizarra.");
    await says(page, "Pinté tres de las ocho partes. ¿Qué fracción del círculo está pintada?");
    const lines = page.locator('#transcript li[data-who="tutor"]');
    await expect(lines).toHaveCount(2);
    const reports = page.locator("#transcript li.report-line");
    await expect(reports).toHaveCount(2);
    // Each right under its line, in the conversation's order.
    expect(await page.locator("#transcript > li").evaluateAll((all) => all.map((one) => one.className || one.getAttribute("data-who")))).toEqual([
      "tutor", "report-line", "tutor", "report-line",
    ]);
    // Aule's line stays its words: what is copied beside its face on a phone has no «Reportar» in it.
    await expect(lines.last()).toHaveText("Pinté tres de las ocho partes. ¿Qué fracción del círculo está pintada?");
    expect(await page.locator("#tutor-line").textContent()).toBe("Pinté tres de las ocho partes. ¿Qué fracción del círculo está pintada?");

    const open = reports.last().getByRole("button", { name: "Reportar" });
    await expect(open).toHaveAttribute("aria-expanded", "false");
    // Space is the bar to talk wherever the keyboard is in the conversation: it never opens or sends a report.
    await open.focus();
    await page.keyboard.down("Space");
    await expect(page.locator("#talk")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.up("Space");
    await expect(open).toHaveAttribute("aria-expanded", "false");
    expect(sent).toEqual([]);

    await page.waitForTimeout(1100);
    await page.keyboard.press("Enter");
    await expect(open).toHaveAttribute("aria-expanded", "true");
    const reasons = reports.last().getByRole("group", { name: "Reportar" }).getByRole("button");
    await expect(reasons).toHaveText(["Es ofensiva o no es para niños", "Está equivocada"]);
    // Open at the end of the conversation, the reasons are brought into its box.
    const chat = (await page.locator("#transcript").boundingBox())!;
    for (const box of await reports.last().locator(".ai-report-reasons button").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ top, bottom, height }) => ({ top, bottom, height })))) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.top).toBeGreaterThanOrEqual(chat.y - 1);
      expect(box.bottom).toBeLessThanOrEqual(chat.y + chat.height + 1);
    }
    await read(page);
    await reasons.first().click();
    await expect(reports.last().getByRole("status")).toHaveText("Recibimos tu reporte.");
    await expect(open).toBeHidden();
    expect(sent).toHaveLength(1);
    const body = sent[0].body as { shown_seconds_ago: number };
    expect(body).toEqual({ session_id: SESSION, about: "answer", reason: "offensive", shown_seconds_ago: body.shown_seconds_ago });
    // More than a second went by since the line came, and less than the test may take.
    expect(body.shown_seconds_ago).toBeGreaterThanOrEqual(1);
    expect(body.shown_seconds_ago).toBeLessThanOrEqual(90);
    // The other line's control is as it was.
    await expect(reports.first().getByRole("button", { name: "Reportar" })).toHaveAttribute("aria-expanded", "false");

    // On a 360 px phone, one column: the controls stay inside the conversation, and nothing is wider than the screen.
    await page.setViewportSize({ width: 360, height: 740 });
    await reports.first().getByRole("button", { name: "Reportar" }).click();
    const phone = (await page.locator("#transcript").boundingBox())!;
    for (const box of await page.locator("#transcript .ai-report button:visible").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, right }) => ({ left, right })))) {
      expect(box.left).toBeGreaterThanOrEqual(phone.x);
      expect(box.right).toBeLessThanOrEqual(phone.x + phone.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});
