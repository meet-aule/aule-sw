// Standing notices of a first meeting on Aule's card (FIGMA.md D79, contracts/notice): the built
// page in a session with the eval's stand-in room (evals/board/stand-in-room.ts). The tutor tells
// the page which line is a notice, then says it, as the agent does. Once, in Chromium: the card's
// layout in every browser is session-layout.spec.ts. Every line here is invented.
import { expect, test, type Page } from "@playwright/test";
import { session } from "./live-session.ts";

const FIRST = "Mira la pizarra.";
const HELLO = "Saludo sintético.";
const WHO = "Aviso sintético: soy una inteligencia artificial. Guardo lo que practicamos y tu familia recibe un resumen.";
const MAY = "Aviso sintético: cuando quieras puedes pasar una pregunta, pedirme que repita o terminar.";
const ASKS = "¿Pregunta sintética?";

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
// Each test opens a session through the lobby, as a student does: that alone is most of its time.
test.describe.configure({ timeout: 90_000 });

const says = (page: Page, line: string) => page.evaluate((text) => window.standIn.says(text), line);
/** The tutor's message before it says a notice (contracts/notice). */
const tells = (page: Page, notice: string) =>
  page.evaluate((text) => window.standIn.tells("aule.notice", JSON.stringify({ text })), notice);
const conversation = (page: Page) => page.locator('#transcript li[data-who="tutor"]:visible');

test("on a first run the notices Aule says take the card's two lines, and are no lines of the conversation", async ({ page }) => {
  await session(page, { firstRun: true });
  const intro = page.locator("#session-intro"), parent = page.locator("#session-parent");
  // Until Aule says them, the card's own introduction (D28).
  await expect(intro).toHaveText("Soy tu tutor. Soy una inteligencia artificial.");
  await expect(parent).toHaveText("Tu papá o mamá recibe un resumen de lo que hacemos.");
  await says(page, HELLO);
  await tells(page, WHO);
  await says(page, WHO);
  // The first takes the place of the card's line, a status: a screen reader is told of it once, as it is written.
  await expect(intro).toHaveText(WHO);
  await expect(intro).toHaveAttribute("role", "status");
  // The parent's line gives way to it, so that nothing is written twice, and waits for the second.
  await expect(parent).toHaveText("");
  await expect(parent).toHaveAttribute("aria-live", "polite");
  await tells(page, MAY);
  await says(page, MAY);
  await expect(parent).toHaveText(MAY);
  await expect(intro).toHaveText(WHO);
  await says(page, ASKS);
  // The greeting and the question are the conversation; the notices are not in it, for anyone.
  await expect(conversation(page)).toHaveText([FIRST, HELLO, ASKS]);
  for (const notice of [WHO, MAY]) {
    await expect(page.getByText(notice, { exact: true }).filter({ visible: true })).toHaveCount(1);
  }
  // Nor beside Aule's face on one column, a copy of the conversation's latest line.
  await expect(page.locator("#tutor-line")).toHaveText(ASKS);
});

test("a later room of the first meeting, with the short card, shows them on the card too", async ({ page }) => {
  await session(page);
  await expect(page.locator("#avatar-card")).toHaveAttribute("data-brief", "");
  await expect(page.locator("#session-intro")).toHaveText("");
  await tells(page, WHO);
  await says(page, WHO);
  await says(page, ASKS);
  await expect(page.locator("#session-intro")).toHaveText(WHO);
  await expect(page.locator("#session-intro")).toBeVisible();
  await expect(conversation(page)).toHaveText([FIRST, ASKS]);
});

test("a line the tutor does not call a notice is conversation, as it always was", async ({ page }) => {
  await session(page, { firstRun: true });
  // A tutor that sends no message, or one nobody but the tutor may send: the card keeps its own lines.
  await says(page, WHO);
  await expect(conversation(page)).toHaveText([FIRST, WHO]);
  await expect(page.locator("#session-intro")).toHaveText("Soy tu tutor. Soy una inteligencia artificial.");
  await expect(page.locator("#session-parent")).toHaveText("Tu papá o mamá recibe un resumen de lo que hacemos.");
  await expect(page.locator("#session-parent")).not.toHaveAttribute("aria-live");
});
