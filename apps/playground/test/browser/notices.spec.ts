// Standing notices of a first meeting, behind the (i) of Aule's card (FIGMA.md D83 and D84,
// contracts/notice): the built page in a session with the eval's stand-in room
// (evals/board/stand-in-room.ts). The tutor tells the page which line is a notice, then says it,
// as the agent does. The card writes no paragraph of them: its (i) shows them to a mouse, to the
// keyboard and to a tap. Once, in Chromium: the card's layout in every browser is
// session-layout.spec.ts. Every notice here is invented.
//
// The tests also take pictures of the card, closed and open, at a laptop's size and a phone's, open
// at three more widths, and of the phone's strip with a question of three lines and while Aule
// thinks (D85), for whoever reviews the change: CI keeps them a week in the artifact
// `playwright-captures-chromium`, named `chromium-card-….png`.
import { fileURLToPath } from "node:url";

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { session } from "./live-session.ts";

const FIRST = "Mira la pizarra.";
const HELLO = "Saludo sintético.";
const WHO = "Aviso sintético: soy una inteligencia artificial. Guardo lo que practicamos y tu familia recibe un resumen.";
const MAY = "Aviso sintético: cuando quieras puedes decir «una palabra inventada» u «otra más».";
// The same line as the panel writes it: the marks go, and what they held is in bold.
const MAY_WRITTEN = "Aviso sintético: cuando quieras puedes decir una palabra inventada u otra más.";
const ASKS = "¿Pregunta sintética?";
// A question that takes three lines beside Aule's face on a 375 px phone.
const ASKS_MORE = "Pinté tres de las ocho partes. ¿Qué parte del círculo está pintada?";
// The card's own introduction on a first run (D28), which the notices take the place of.
const OWN = ["Soy tu tutor. Soy una inteligencia artificial.", "Tu papá o mamá recibe un resumen de lo que hacemos."];

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
// Each test opens a session through the lobby, as a student does: that alone is most of its time.
test.describe.configure({ timeout: 90_000 });

const says = (page: Page, line: string) => page.evaluate((text) => window.standIn.says(text), line);
/** The tutor's message before it says a notice (contracts/notice). */
const tells = (page: Page, notice: string) =>
  page.evaluate((text) => window.standIn.tells("aule.notice", JSON.stringify({ text })), notice);
/** The tutor's state changes, as its attributes bring it: the page hears it as it heard the tutor come in (live-session.ts). */
const tutorIs = (page: Page, state: string) =>
  page.evaluate((next) => window.standIn.tutorJoins({ "aule.turns": "manual", "aule.photos": "stream", "lk.agent.state": next }), state);
const conversation = (page: Page) => page.locator('#transcript li[data-who="tutor"]:visible');
const info = (page: Page) => page.locator("#card-info");
const panel = (page: Page) => page.locator("#card-info-panel");
const lines = (page: Page) => page.locator("#card-info-words p");
const bold = (page: Page) => page.locator("#card-info-words strong");

type Box = { x: number; y: number; width: number; height: number };
const box = async (page: Page, selector: string): Promise<Box> => {
  const found = await page.locator(selector).boundingBox();
  expect(found, selector).not.toBeNull();
  return found as Box;
};
const bottom = (one: Box) => one.y + one.height;
const right = (one: Box) => one.x + one.width;
/** Two boxes in the same place, to less than half a pixel. */
const near = (one: Box, other: Box) => (["x", "y", "width", "height"] as const).every((side) => Math.abs(one[side] - other[side]) < 0.5);

const CAPTURES = fileURLToPath(new URL("../../test-results/captures/", import.meta.url));
/** A picture of the screen as it is, kept with the run's results and attached to the test. */
async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = `${CAPTURES}${testInfo.project.name}-${name}.png`;
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/**
 * The paragraphs the card itself shows (with text, laid out, and not kept for a screen reader
 * alone), but for the two it always had: the line under Aule's face, and on one column the copy
 * of the conversation's latest line beside it.
 */
const paragraphsOnTheCard = (page: Page) =>
  page.locator("#avatar-card").evaluate((card) =>
    Array.from(card.querySelectorAll("p"))
      .filter((line) => line.textContent?.trim() && line.getClientRects().length > 0 && !line.classList.contains("sr-only"))
      .map((line) => line.id)
      .filter((id) => id !== "tutor-state" && id !== "tutor-line"),
  );

/** How tall the card is with its (i), and how tall it would be without one. */
async function cardHeights(page: Page) {
  const withIt = (await box(page, "#avatar-card")).height;
  const without = await page.evaluate(() => {
    const card = document.getElementById("avatar-card")!, button = document.getElementById("card-info")!;
    card.removeAttribute("data-info");
    button.hidden = true;
    const { height } = card.getBoundingClientRect();
    button.hidden = false;
    card.setAttribute("data-info", "");
    return height;
  });
  return { withIt, without };
}

/** Nothing the panel writes is under 14 px (TY02), and what it names is in bold. */
async function readable(page: Page) {
  const sizes = await page.locator("#card-info-words :is(p, strong)").evaluateAll((written) =>
    written.map((one) => [parseFloat(getComputedStyle(one).fontSize), Number(getComputedStyle(one).fontWeight), one.tagName] as const),
  );
  expect(sizes.length).toBeGreaterThan(0);
  for (const [size, weight, tag] of sizes) {
    expect(size).toBeGreaterThanOrEqual(14);
    if (tag === "STRONG") expect(weight).toBeGreaterThanOrEqual(600);
    else expect(weight).toBeLessThan(500);
  }
}

/** The page does not scroll, either way: nothing the (i) or its panel adds is past the screen's edges. */
const fits = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth <= innerWidth && root.scrollHeight <= innerHeight;
  });

test("on a laptop the card writes no paragraph of its introduction: the (i) after its title shows it to a mouse and to the keyboard, and the notices Aule says take its place", async ({ page }, testInfo) => {
  const [width, height] = [1280, 720];
  await session(page, { firstRun: true, width, height });
  await page.mouse.move(10, 10);
  // The card's own introduction (D28) is in no paragraph of the card.
  expect(await paragraphsOnTheCard(page)).toEqual([]);
  await expect(page.locator("#session-intro")).toHaveText("");
  for (const line of OWN) await expect(page.getByText(line, { exact: true }).filter({ visible: true })).toHaveCount(0);
  // It is behind the (i): a button after the title, on its row, before the clock.
  await expect(info(page)).toBeVisible();
  await expect(info(page)).toHaveAccessibleName("Sobre Aule");
  await expect(info(page)).toHaveAccessibleDescription(/Soy una inteligencia artificial\.\s*Tu papá o mamá recibe un resumen/);
  await expect(info(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panel(page)).toBeHidden();
  await expect(lines(page)).toHaveText(OWN);
  const [card, title, button, clock] = await Promise.all(["#avatar-card", "#session-title", "#card-info", "#clock"].map((id) => box(page, id)));
  expect([button.width, button.height].map(Math.round)).toEqual([26, 26]);
  expect(button.x).toBeGreaterThanOrEqual(right(title));
  expect(button.x - right(title)).toBeLessThanOrEqual(6);
  expect(right(button)).toBeLessThanOrEqual(clock.x);
  for (const other of [title, clock]) expect(Math.abs(button.y + 13 - (other.y + other.height / 2))).toBeLessThan(1.5);
  expect(right(clock)).toBeLessThanOrEqual(right(card));
  // The card is as tall as it would be with no (i), and the page as it was.
  const heights = await cardHeights(page);
  expect(heights.withIt).toBe(heights.without);
  expect(await fits(page)).toBe(true);

  // A mouse on the (i) shows the words, under it and inside the card's sides, over the scene.
  await info(page).hover();
  await expect(panel(page)).toBeVisible();
  await expect(info(page)).toHaveAttribute("aria-expanded", "true");
  await expect(bold(page)).toHaveText(["inteligencia artificial"]);
  await readable(page);
  const words = await box(page, "#card-info-words");
  expect(Math.round(words.x - card.x)).toBe(12);
  expect(Math.round(right(card) - right(words))).toBe(12);
  expect(Math.round(words.y - bottom(button))).toBe(9);
  expect(bottom(words)).toBeLessThanOrEqual(height);
  expect((await box(page, "#avatar-card")).height).toBe(heights.withIt);
  expect(await fits(page)).toBe(true);
  // It comes in 120 ms, and at once for who asks for less motion.
  await expect(panel(page)).toHaveCSS("transition-duration", "0.12s");
  await expect(panel(page)).toHaveCSS("opacity", "1");
  // The words stay while the mouse is on them, and go when it leaves.
  await page.mouse.move(words.x + words.width / 2, words.y + words.height / 2, { steps: 8 });
  await expect(panel(page)).toBeVisible();
  await page.mouse.move(10, 10, { steps: 4 });
  await expect(panel(page)).toBeHidden();
  await expect(info(page)).toHaveAttribute("aria-expanded", "false");
  // A click of the mouse that holds them open leaves them so.
  await info(page).click();
  await expect(panel(page)).toBeVisible();
  await page.mouse.move(10, 10, { steps: 4 });
  await expect(panel(page)).toBeHidden();

  // The keyboard reaches the (i) after the title: its focus shows the words; Escape, Enter and moving on put them away.
  await page.locator("#session-title").focus();
  await page.keyboard.press("Tab");
  await expect(info(page)).toBeFocused();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(info(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  await page.keyboard.press("Space");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(info(page)).not.toBeFocused();
  await expect(panel(page)).toBeHidden();
  // The pictures are of a page no one is on with the keyboard: what the Tab reached shows no outline in them.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await info(page).hover();
  await expect(panel(page)).toHaveCSS("opacity", "1");
  await capture(page, testInfo, "card-info-1280x720-introduction-open");
  await page.mouse.move(10, 10, { steps: 4 });

  // Aule says its notices: they take the introduction's place behind the (i), which gives way whole.
  // That it talks is a badge under its face, with no words to see (D85), and the card is no taller.
  await tutorIs(page, "speaking");
  await expect(page.locator("#tutor-state")).toHaveAttribute("data-cue", "speaking");
  await expect(page.locator("#avatar-card").getByRole("status").filter({ hasText: "Hablando" })).toHaveCount(1);
  const badge = await box(page, "#tutor-state");
  expect([badge.width, badge.height].map(Math.round)).toEqual([36, 36]);
  expect(Math.abs(badge.x + badge.width / 2 - (card.x + card.width / 2))).toBeLessThan(1.5);
  expect((await box(page, "#avatar-card")).height).toBe(heights.withIt);
  await says(page, HELLO);
  await tells(page, WHO);
  await says(page, WHO);
  await expect(lines(page)).toHaveText([WHO]);
  // A screen reader is told of each once, as it comes, in a status no one sees.
  await expect(page.locator("#card-info-said")).toHaveText(WHO);
  await expect(page.locator("#card-info-said")).toHaveAttribute("role", "status");
  await tells(page, MAY);
  await says(page, MAY);
  await expect(lines(page)).toHaveText([WHO, MAY_WRITTEN]);
  await expect(page.locator("#card-info-said")).toHaveText(MAY);
  await says(page, ASKS);
  // The greeting and the question are the conversation; the notices are not in it, nor on the card.
  await expect(conversation(page)).toHaveText([FIRST, HELLO, ASKS]);
  await expect(page.locator("#tutor-line")).toHaveText(ASKS);
  await expect(page.locator("#session-intro")).toHaveText("");
  expect(await paragraphsOnTheCard(page)).toEqual([]);
  await expect(panel(page)).toBeHidden();
  for (const notice of [WHO, MAY_WRITTEN]) await expect(lines(page).filter({ hasText: notice }).filter({ visible: true })).toHaveCount(0);
  // «Reportar» goes under each line of the conversation, and under no line that is not in it (D57).
  await expect(page.locator("#transcript li.report-line:visible")).toHaveCount(3);
  expect((await box(page, "#avatar-card")).height).toBe(heights.withIt);
  await capture(page, testInfo, "card-info-1280x720-closed");

  // The (i) shows them: what Aule is and the words a line names are in bold, without the marks.
  await info(page).hover();
  await expect(lines(page).filter({ visible: true })).toHaveText([WHO, MAY_WRITTEN]);
  await expect(bold(page)).toHaveText(["inteligencia artificial", "una palabra inventada", "otra más"]);
  await readable(page);
  const told = await box(page, "#card-info-words");
  expect(Math.round(told.x - card.x)).toBe(12);
  expect(Math.round(right(card) - right(told))).toBe(12);
  expect(bottom(told)).toBeLessThanOrEqual(height);
  expect(await fits(page)).toBe(true);
  await expect(panel(page)).toHaveCSS("opacity", "1");
  await capture(page, testInfo, "card-info-1280x720-open");
  await page.mouse.move(10, 10, { steps: 4 });
  await expect(panel(page)).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await info(page).hover();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveCSS("transition-duration", "0s");
  await expect(info(page)).toHaveCSS("transition-duration", "0s");

  // The same session at the other widths a change to a screen is looked at (CONTRIBUTING.md): a tablet
  // upright, where the card is a strip, and two more laptops. The words show whole, inside the card's sides.
  for (const [wide, tall] of [[768, 1024], [1024, 768], [1440, 900]]) {
    await page.mouse.move(10, 10, { steps: 4 });
    await expect(panel(page)).toBeHidden();
    await page.setViewportSize({ width: wide, height: tall });
    await info(page).hover();
    await expect(lines(page).filter({ visible: true })).toHaveText([WHO, MAY_WRITTEN]);
    const [around, at, shown] = await Promise.all(["#avatar-card", "#card-info", "#card-info-words"].map((id) => box(page, id)));
    // On one column the card is a strip, and the words hang under it (D85); on two, under the (i).
    const side = wide <= 900 ? 8 : 12;
    expect(Math.round(shown.x - around.x)).toBe(side);
    expect(Math.round(right(around) - right(shown))).toBe(side);
    expect(Math.round(shown.y - bottom(wide <= 900 ? around : at))).toBe(9);
    expect(bottom(shown)).toBeLessThanOrEqual(tall);
    expect(await fits(page)).toBe(true);
    await capture(page, testInfo, `card-info-${wide}x${tall}-open`);
  }
});

test.describe("under a finger", () => {
  test.use({ hasTouch: true });

  test("on a phone the (i) is under the clock, a tap shows its words under the strip and the next one puts them away", async ({ page }, testInfo) => {
    const [width, height] = [375, 667];
    await session(page, { firstRun: true, width, height });
    expect(await paragraphsOnTheCard(page)).toEqual([]);
    await expect(page.locator("#session-intro")).toHaveText("");
    for (const line of OWN) await expect(page.getByText(line, { exact: true }).filter({ visible: true })).toHaveCount(0);
    await expect(info(page)).toBeVisible();
    await expect(panel(page)).toBeHidden();
    // Under the clock, at the end of the strip the card is on one column (D85); the strip is no taller for it.
    const [card, button, clock, talk] = await Promise.all(["#avatar-card", "#card-info", "#clock", "#talk"].map((id) => box(page, id)));
    expect([button.width, button.height].map(Math.round)).toEqual([24, 24]);
    expect(button.y).toBeGreaterThanOrEqual(bottom(clock));
    expect(button.y - bottom(clock)).toBeLessThanOrEqual(4);
    expect(right(button)).toBeLessThanOrEqual(right(card));
    expect(right(clock)).toBeLessThanOrEqual(right(card));
    expect(bottom(button)).toBeLessThanOrEqual(bottom(card));
    const heights = await cardHeights(page);
    expect(heights.withIt).toBe(heights.without);
    expect(heights.withIt).toBeLessThanOrEqual(82);
    expect(bottom(talk)).toBeLessThanOrEqual(height);
    expect(await fits(page)).toBe(true);
    // Under a finger it is 44 px, with no more to see, all of it inside the strip: 14 px more
    // towards the line and 6 towards the strip's end, 10 over it and 10 under.
    const middle = { x: button.x + 12, y: button.y + 12 };
    const answers = await page.evaluate(({ x, y }) =>
      [[-25, 0], [17, 0], [0, -21], [0, 21], [-25, 21], [17, -21]].map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest("#card-info") !== null && document.elementFromPoint(x + dx, y + dy) !== null),
    middle);
    expect(answers).toEqual([true, true, true, true, true, true]);

    // A tap shows the words: under the strip, 8 px from its sides, whole on the screen and clear of the bar to talk.
    await info(page).tap();
    await expect(panel(page)).toBeVisible();
    await expect(info(page)).toHaveAttribute("aria-expanded", "true");
    await expect(lines(page).filter({ visible: true })).toHaveText(OWN);
    await expect(bold(page)).toHaveText(["inteligencia artificial"]);
    await readable(page);
    const words = await box(page, "#card-info-words");
    expect(Math.round(words.x - card.x)).toBe(8);
    expect(Math.round(right(card) - right(words))).toBe(8);
    expect(Math.round(words.y - bottom(card))).toBe(9);
    expect(bottom(words)).toBeLessThanOrEqual(talk.y);
    expect((await box(page, "#avatar-card")).height).toBe(heights.withIt);
    // The panel is on the screen, not in the page: it follows the strip when the window changes.
    await page.setViewportSize({ width: 390, height });
    await expect(panel(page)).toBeVisible();
    const [wider, followed] = await Promise.all(["#avatar-card", "#card-info-words"].map((id) => box(page, id)));
    expect(Math.round(followed.x - wider.x)).toBe(8);
    expect(Math.round(right(wider) - right(followed))).toBe(8);
    expect(Math.round(followed.y - bottom(wider))).toBe(9);
    await page.setViewportSize({ width, height });
    await expect(panel(page)).toBeVisible();
    expect(await fits(page)).toBe(true);
    await expect(panel(page)).toHaveCSS("opacity", "1");
    await capture(page, testInfo, "card-info-375x667-introduction-open");
    // A tap on the words keeps them; the next tap on the (i) puts them away.
    await page.touchscreen.tap(words.x + words.width / 2, words.y + words.height / 2);
    await expect(panel(page)).toBeVisible();
    await info(page).tap();
    await expect(panel(page)).toBeHidden();
    await expect(info(page)).toHaveAttribute("aria-expanded", "false");
    // And so does a tap anywhere else: here beside the words, on what the panel covers no more than with its margin.
    await info(page).tap();
    await expect(panel(page)).toBeVisible();
    await page.touchscreen.tap(words.x - 4, words.y + words.height / 2);
    await expect(panel(page)).toBeHidden();
    await info(page).tap();
    await expect(panel(page)).toBeVisible();
    await page.touchscreen.tap(card.x + 30, card.y + 14);
    await expect(panel(page)).toBeHidden();
    // And a tap on the box to type in: the words are away before a phone's keyboard comes up over the page.
    await info(page).tap();
    await expect(panel(page)).toBeVisible();
    await page.locator("#typed").tap();
    await expect(panel(page)).toBeHidden();
    await expect(page.locator("#typed")).toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    // The notices Aule says take the introduction's place, and are no lines of the conversation or of the strip.
    await tutorIs(page, "speaking");
    await says(page, HELLO);
    await tells(page, WHO);
    await says(page, WHO);
    await tells(page, MAY);
    await says(page, MAY);
    await says(page, ASKS);
    await expect(lines(page)).toHaveText([WHO, MAY_WRITTEN]);
    await expect(conversation(page)).toHaveText([FIRST, HELLO, ASKS]);
    // Beside Aule's face, a copy of the conversation's latest line: never a notice.
    await expect(page.locator("#tutor-line")).toHaveText(ASKS);
    await expect(page.locator("#session-intro")).toHaveText("");
    expect(await paragraphsOnTheCard(page)).toEqual([]);
    await expect(panel(page)).toBeHidden();
    expect(await fits(page)).toBe(true);
    await capture(page, testInfo, "card-info-375x667-closed");
    const strip = await box(page, "#avatar-card");
    await info(page).tap();
    await expect(lines(page).filter({ visible: true })).toHaveText([WHO, MAY_WRITTEN]);
    await expect(bold(page)).toHaveText(["inteligencia artificial", "una palabra inventada", "otra más"]);
    await readable(page);
    const told = await box(page, "#card-info-words");
    expect(Math.round(told.x - strip.x)).toBe(8);
    expect(Math.round(right(strip) - right(told))).toBe(8);
    expect(Math.round(told.y - bottom(strip))).toBe(9);
    expect(bottom(told)).toBeLessThanOrEqual((await box(page, "#talk")).y);
    expect(await box(page, "#avatar-card")).toEqual(strip);
    expect(bottom(await box(page, "#talk"))).toBeLessThanOrEqual(height);
    expect(await fits(page)).toBe(true);
    await expect(panel(page)).toHaveCSS("opacity", "1");
    await capture(page, testInfo, "card-info-375x667-open");
    await info(page).tap();
    await expect(panel(page)).toBeHidden();

    // A question of three lines is whole beside Aule's face (D85), and the strip no taller. That
    // Aule talks is a badge on the corner of its tile: the words are there for a screen reader.
    await says(page, ASKS_MORE);
    await expect(page.locator("#tutor-line")).toHaveText(ASKS_MORE);
    const rows = () =>
      page.locator("#tutor-line").evaluate((line: HTMLElement) => {
        const tall = parseFloat(getComputedStyle(line).lineHeight);
        return [Math.round(line.getBoundingClientRect().height / tall), line.scrollHeight <= line.clientHeight + 1];
      });
    expect(await rows()).toEqual([3, true]);
    await expect(page.locator("#tutor-line")).toHaveCSS("font-size", "16px");
    expect(near(await box(page, "#avatar-card"), strip)).toBe(true);
    await expect(page.locator("#tutor-state")).toHaveAttribute("data-cue", "speaking");
    await expect(page.locator("#avatar-card").getByRole("status").filter({ hasText: "Hablando" })).toHaveCount(1);
    const [badge, face, asked] = await Promise.all(["#tutor-state", ".tutor-landscape", "#tutor-line"].map((id) => box(page, id)));
    expect([badge.width, badge.height].map(Math.round)).toEqual([26, 26]);
    expect(right(badge)).toBeGreaterThan(right(face));
    expect(right(badge)).toBeLessThanOrEqual(asked.x);
    expect(bottom(badge)).toBeGreaterThan(bottom(face));
    expect(bottom(badge)).toBeLessThanOrEqual(bottom(strip));
    expect(await fits(page)).toBe(true);
    await capture(page, testInfo, "card-strip-375x667-three-lines");
    // While it thinks the badge has the other icon, and nothing moved.
    await tutorIs(page, "thinking");
    await expect(page.locator("#tutor-state")).toHaveAttribute("data-cue", "thinking");
    await expect(page.locator("#avatar-card").getByRole("status").filter({ hasText: "Pensando" })).toHaveCount(1);
    expect(near(await box(page, "#tutor-state"), badge)).toBe(true);
    expect(near(await box(page, "#avatar-card"), strip)).toBe(true);
    await capture(page, testInfo, "card-strip-375x667-thinking");
    // Back to the student: «Tu turno» is a bubble over the face for a moment, and the question keeps its three lines.
    await tutorIs(page, "listening");
    await expect(page.locator("#tutor-state")).toHaveText("Tu turno");
    expect(await rows()).toEqual([3, true]);
    expect(near(await box(page, "#tutor-line"), asked)).toBe(true);
    expect(near(await box(page, "#avatar-card"), strip)).toBe(true);
    const turn = await box(page, "#tutor-state");
    expect(right(turn)).toBeLessThanOrEqual(asked.x);
    expect(bottom(turn)).toBeLessThanOrEqual(bottom(strip));
  });
});

test("on a short phone a notice goes behind the (i) only if its panel holds it whole on the screen", async ({ page }) => {
  const [width, height] = [375, 553];
  await session(page, { firstRun: true, width, height });
  // As long as the contract lets a notice be: more than a panel that does not scroll can show here.
  const long = `Aviso sintético largo: ${"palabras inventadas que ocupan muchas líneas del panel. ".repeat(20)}`.trim();
  expect(long.length).toBeLessThanOrEqual(1200);
  await tells(page, WHO);
  await says(page, WHO);
  await tells(page, long);
  await says(page, long);
  await says(page, ASKS);
  await expect(conversation(page).last()).toHaveText(ASKS);
  // The long one is a line of the conversation, as it was before; the first is behind the (i), alone.
  await expect(conversation(page).filter({ hasText: "Aviso sintético largo" })).toHaveCount(1);
  await expect(lines(page)).toHaveText([WHO]);
  // Asking whether it fits left nothing behind: the panel is closed, and the page does not scroll.
  await expect(panel(page)).toBeHidden();
  await expect(info(page)).toHaveAttribute("aria-expanded", "false");
  expect(await fits(page)).toBe(true);
  const talk = await box(page, "#talk");
  expect(bottom(talk)).toBeLessThanOrEqual(height);
  // What is behind the (i) shows whole.
  await info(page).click();
  await expect(panel(page)).toBeVisible();
  expect(bottom(await box(page, "#card-info-words"))).toBeLessThanOrEqual(height - 8);
});

test("a later room of the first meeting, with the short card, has no (i) until Aule says a notice", async ({ page }) => {
  await session(page);
  await page.mouse.move(10, 10);
  await expect(page.locator("#avatar-card")).toHaveAttribute("data-brief", "");
  await expect(info(page)).toBeHidden();
  await expect(page.locator("#avatar-card")).not.toHaveAttribute("data-info");
  const before = await Promise.all(["#avatar-card", "#clock", "#whiteboard"].map((id) => box(page, id)));
  await tells(page, WHO);
  await says(page, WHO);
  await says(page, ASKS);
  await expect(info(page)).toBeVisible();
  await expect(lines(page)).toHaveText([WHO]);
  await expect(page.locator("#session-intro")).toHaveText("");
  await expect(conversation(page)).toHaveText([FIRST, ASKS]);
  // The card shows no title here: the (i) is at the start of the row the clock ends, and nothing moved for it.
  expect(await Promise.all(["#avatar-card", "#clock", "#whiteboard"].map((id) => box(page, id)))).toEqual(before);
  const [card, button, clock] = await Promise.all(["#avatar-card", "#card-info", "#clock"].map((id) => box(page, id)));
  expect(button.x - card.x).toBeLessThan(24);
  expect(Math.abs(button.y + 13 - (clock.y + clock.height / 2))).toBeLessThan(1.5);
  await info(page).hover();
  await expect(lines(page).filter({ visible: true })).toHaveText([WHO]);
  const words = await box(page, "#card-info-words");
  expect(Math.round(words.x - card.x)).toBe(12);
  expect(Math.round(words.y - bottom(button))).toBe(9);
});

test("a line the tutor does not call a notice is conversation, as it always was, and so is a third notice", async ({ page }) => {
  await session(page, { firstRun: true });
  // A tutor that sends no message, or one nobody but the tutor may send: the (i) keeps the card's own introduction.
  await says(page, WHO);
  await expect(conversation(page)).toHaveText([FIRST, WHO]);
  await expect(lines(page)).toHaveText(OWN);
  await expect(page.locator("#session-intro")).toHaveText("");
  // Two notices have a place behind the (i); a third is a line of the conversation.
  const third = "Otro aviso sintético, el tercero.";
  for (const notice of [WHO, MAY, third]) {
    await tells(page, notice);
    await says(page, notice);
  }
  await expect(lines(page)).toHaveText([WHO, MAY_WRITTEN]);
  await expect(conversation(page)).toHaveText([FIRST, WHO, third]);
});
