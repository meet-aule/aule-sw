// Nobody is left in silence (reply-watch.ts): the built page in a session with the eval's stand-in
// room (evals/board/stand-in-room.ts), whose tutor takes the student's turn and is then not heard.
// The page asks for it again in Aule's recorded voice, and the next time it says that Aule stopped
// answering and offers another session; once Aule speaks, all of it goes. The wait is the page's own
// clock, moved on by hand. Once, in Chromium: the card's layout in every browser is
// session-layout.spec.ts.
//
// The test takes pictures of the card that says it, at a laptop's size and a phone's (captures.ts).
import { expect, test, type Page } from "./playwright.ts";
import { capture } from "./captures.ts";
import { session } from "./live-session.ts";

const AGAIN = "Se me cortó la voz. ¿Me lo repites?";

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
test.describe.configure({ timeout: 90_000 });

const aule = (page: Page) => page.locator('#transcript li[data-who="tutor"]');
const tutorIs = (page: Page, state: string) =>
  page.evaluate((next) => window.standIn.tutorJoins({ "aule.turns": "manual", "aule.photos": "stream", "lk.agent.state": next }), state);

/** The student holds the bar to talk for as long as a word takes, and lets go. */
async function turn(page: Page) {
  const talk = page.locator("#talk");
  await page.locator("#transcript").focus();
  await page.keyboard.down("Space");
  await expect(talk).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(700);
  await page.keyboard.up("Space");
  await expect(talk).toHaveAttribute("aria-pressed", "false");
  await expect(talk).toBeEnabled();
}

/** How long each sound the page played is, in seconds: the recorded lines last more than two. */
async function listens(page: Page) {
  await page.addInitScript(() => {
    const played: number[] = [];
    Object.assign(window, { played });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...when: Parameters<typeof start>) {
      played.push(this.buffer?.duration ?? 0);
      return start.apply(this, when);
    };
  });
  return () => page.evaluate(() => (window as unknown as { played: number[] }).played.filter((seconds) => seconds > 2).length);
}

test("a turn Aule is not heard after is asked for again, and then the card says so until Aule speaks", async ({ page }, info) => {
  const played = await listens(page);
  await session(page);
  await page.clock.install();
  const retry = page.locator("#retry-session");

  await turn(page);
  await page.clock.fastForward(14_000);
  await expect(aule(page)).toHaveCount(1);
  await page.clock.fastForward(5_000);
  await expect(aule(page)).toHaveText(["Mira la pizarra.", AGAIN]);
  await expect.poll(played).toBe(1);
  await expect(retry).toBeHidden();

  await turn(page);
  await page.clock.fastForward(19_000);
  await expect(page.locator("#session-title")).toHaveText("Aule dejó de responder");
  await expect(page.locator("#session-intro")).toHaveText("No es tu culpa. Toca el botón para intentar otra vez.");
  await expect(retry).toHaveText("Intentar otra vez");
  await expect.poll(played).toBe(2);
  // They can still try to talk.
  await expect(page.locator("#talk")).toBeEnabled();
  await capture(page, info, "silent-1280");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(retry).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("#session-title")).toBeInViewport({ ratio: 0.99 });
  await capture(page, info, "silent-390");

  await tutorIs(page, "speaking");
  await expect(retry).toBeHidden();
  await expect(page.locator("#session-title")).not.toHaveText("Aule dejó de responder");

  // Aule spoke: the next silence is the first again, and another session can be asked for after two.
  await tutorIs(page, "listening");
  for (const lines of [3, 3]) {
    await turn(page);
    await page.clock.fastForward(19_000);
    await expect(aule(page)).toHaveCount(lines);
  }
  await retry.click();
  await expect(page.locator("html")).not.toHaveAttribute("data-screen", "session");
});

test("nothing is asked for again of who Aule answered, nor after a tap of the bar", async ({ page }) => {
  await session(page);
  await page.clock.install();
  await turn(page);
  await tutorIs(page, "speaking");
  await tutorIs(page, "listening");
  await page.keyboard.press("Space");
  await expect(page.locator("#talk")).toBeEnabled();
  await page.clock.fastForward(60_000);
  await expect(aule(page)).toHaveCount(1);
  await expect(page.locator("#retry-session")).toBeHidden();
});
