// A session's screen with the stand-in room (evals/board/stand-in-room.ts): the built page, an
// invented account and session, and a tutor moved by hand through `window.standIn`.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { type Page } from "@playwright/test";
import { toTheStart } from "./lobby.ts";

// The stand-in for session-client.js, its types stripped as the eval strips them.
const standIn = readFile(new URL("../../evals/board/stand-in-room.ts", import.meta.url), "utf8").then((source) => stripTypeScriptTypes(source));

const SESSION = { session_id: "00000000-0000-4000-8000-000000000001", serverUrl: "wss://stand-in.invalid", token: "stand-in", engine: false, expiresInSeconds: 1200 };
type Options = {
  language?: string; team?: boolean; firstRun?: boolean; tutor?: Record<string, string>; typing?: boolean;
  width?: number; height?: number; step?: () => object;
  /** The account each time the page reads it, instead of one student whose plan allows everything. */
  account?: () => object;
};

/** A session with its tutor in and one line said, at a laptop's size unless another is given. */
export async function session(page: Page, { language = "es", team = false, firstRun = false, tutor = {}, typing = false, width = 1280, height = 800, step, account }: Options = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => {
    // A microphone that hears nothing, for A05 to check and the session to publish; and a printer that only counts.
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      configurable: true, value: async () => new AudioContext().createMediaStreamDestination().stream,
    });
    const counted = window as unknown as { printed: number };
    counted.printed = 0;
    window.print = () => {
      counted.printed += 1;
    };
  });
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/step", (route) => route.fulfill(step ? { json: step() } : { status: 409, json: { error: "not_engine" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: { ...SESSION, engine: Boolean(step) } }));
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: account?.() ?? { signed_in: true, team, students: [{ id: "synthetic", name: "Prueba", language }], plan: firstRun ? { plan: "trial" } : undefined } }),
  );
  // The server names each of its files with its fingerprint: the stand-in answers for the client's, whatever it is.
  await page.route(/\/session-client\.js(\?|$)/, async (route) => route.fulfill({ contentType: "text/javascript", body: await standIn }));
  await page.goto("./", { waitUntil: "load" });
  await page.locator(".student-go").first().click();
  await toTheStart(page, typing ? "text" : "voice");
  await page.locator("#join:enabled").waitFor();
  // The microphone answered: the practice's talk button can be held (D66).
  if (!typing) await page.locator("#lobby-talk:enabled").waitFor();
  // A05 ignores taps for 1.2 s after it shows (D20). Its faces keep moving, which on a slow
  // machine never looks still to a pointer: the button is pressed as a keyboard presses it.
  await page.waitForTimeout(1300);
  await page.evaluate(() => document.getElementById("join")?.click());
  await page.waitForFunction(() => document.documentElement.dataset.screen === "session" && "standIn" in window);
  await page.evaluate((attributes) => window.standIn.tutorJoins(attributes), { "aule.turns": "manual", "aule.photos": "stream", ...tutor });
  await page.locator(typing ? "#mic:not([hidden])" : "#talk:not([hidden])").waitFor();
  // A student's screen ignores taps for a moment after it shows (D20).
  await page.waitForTimeout(500);
  await page.evaluate(() => window.standIn.says("Mira la pizarra."));
  await page.locator('#transcript li[data-who="tutor"]').waitFor();
}
