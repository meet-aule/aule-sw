// The conversation's answers to tap, in a session (FIGMA.md D82): tiles with a colour and a shape
// by their place, what a press, a choice and an answer on its way look like, the option that
// skips the question as quiet words after them, how they hold with forced colours, more contrast
// and less motion, and a picture of each state for whoever reviews the look (captures.ts). The page is the built one, served by the tests' server; the room is the
// eval's stand-in (evals/board/stand-in-room.ts), moved by hand, and the account, the session and
// the words are invented. Once, in Chromium: the tiles' layout in every browser is
// session-layout.spec.ts.
import { expect, test, type Page } from "@playwright/test";

import { capture } from "./captures.ts";
import { session } from "./live-session.ts";

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
// Each test opens a session through the lobby, as a student does: that alone is most of its time.
test.describe.configure({ timeout: 120_000 });

// The page's four colours by place (Theme.module.css): fill, tint and edge.
const PLACES = [
  { fill: "rgb(233, 173, 109)", tint: "rgb(255, 240, 218)", edge: "rgb(196, 135, 63)" },
  { fill: "rgb(148, 189, 225)", tint: "rgb(232, 242, 252)", edge: "rgb(99, 148, 194)" },
  { fill: "rgb(153, 190, 142)", tint: "rgb(234, 243, 227)", edge: "rgb(111, 154, 99)" },
  { fill: "rgb(228, 161, 176)", tint: "rgb(252, 235, 236)", edge: "rgb(198, 122, 140)" },
];
const INK = "rgb(72, 46, 37)";
const PAPER = "rgb(251, 250, 246)";
const QUIET = "rgb(107, 107, 107)";

const NOTHING = "rgba(0, 0, 0, 0)";
const CHECK = "16.17L4.83";
// The same cut out of a round, on a tile (Ink.module.css).
const ROUND = "14.17l7.59";

const tiles = (page: Page) => page.locator("#transcript .choice-option:not(.choice-skip)");
const skipping = (page: Page) => page.locator("#transcript .choice-skip");

/**
 * Aule says `question` and then offers `options` to tap, as the tutor does: the page draws them
 * under its line. `skip` is the place of the option that skips the question, as the contract has it.
 */
async function asks(page: Page, question: string, options: string[], { multiple = false, skip }: { multiple?: boolean; skip?: number } = {}): Promise<void> {
  await page.evaluate((line) => window.standIn.says(line), question);
  await expect(page.locator('#transcript li[data-who="tutor"]').last()).toContainText(question);
  await page.evaluate((choices) => window.standIn.offers(choices), skip === undefined ? { options, multiple } : { options, multiple, skip });
  await expect(tiles(page)).toHaveText(options.filter((_, place) => place !== skip));
  if (skip !== undefined) await expect(skipping(page)).toHaveText(options[skip]);
  else await expect(skipping(page)).toHaveCount(0);
  // The page brings its newest answers into sight (app.ts, showChoices).
  await expect(page.locator("#transcript .choice-option").last()).toBeInViewport({ ratio: 0.99 });
}

/** From now on what the student sends stays on its way until `delivered`. */
const holdsWhatIsSent = (page: Page) => page.evaluate(() => {
  const held = Object.assign(window, { deliver: () => {} });
  (window.standIn as unknown as { localParticipant: { sendText(): Promise<void> } }).localParticipant.sendText = () =>
    new Promise<void>((resolve) => {
      held.deliver = resolve;
    });
});
const delivered = (page: Page) => page.evaluate(() => (window as unknown as { deliver(): void }).deliver());

type Place = { x: number; y: number; width: number; height: number; lines: number; spills: boolean };

/** Where each answer is, the lines its words take, and whether any runs out of its tile. */
const placesOf = (page: Page) => tiles(page).evaluateAll((buttons) => buttons.map((button): Place => {
  const { x, y, width, height } = button.getBoundingClientRect();
  const words = document.createRange();
  words.selectNodeContents(button);
  const rows = [...words.getClientRects()];
  return {
    x, y, width, height,
    lines: new Set(rows.map((row) => Math.round(row.top))).size,
    spills: button.scrollWidth > button.clientWidth + 1 || rows.some((row) => row.left < x - 0.5 || row.right > x + width + 0.5),
  };
}));

/** Nothing is wider than the screen, and the box to type in and the bar to talk are still on it. */
async function fits(page: Page, width: number, height: number, what: string): Promise<void> {
  const screen = await page.evaluate(() => {
    const list = document.getElementById("transcript") as HTMLElement;
    const foot = (id: string) => (document.getElementById(id) as HTMLElement).getBoundingClientRect().bottom;
    return { page: document.documentElement.scrollWidth, spill: list.scrollWidth - list.clientWidth, typed: foot("type"), talk: foot("talk") };
  });
  expect(screen.page, `${what}: the page is no wider than the screen`).toBeLessThanOrEqual(width);
  expect(screen.spill, `${what}: the conversation does not scroll sideways`).toBeLessThanOrEqual(0);
  expect(screen.typed, `${what}: the box to type in is on the screen`).toBeLessThanOrEqual(height);
  expect(screen.talk, `${what}: the bar is on the screen`).toBeLessThanOrEqual(height);
  await expect(page.locator("#type")).toBeInViewport({ ratio: 0.99 });
}

test("while the board's drawing has coloured bars the answers are white, and coloured again when it changes or goes (D93)", async ({ page }, info) => {
  await session(page, { width: 375, height: 667 });
  const fills = () => tiles(page).evaluateAll((all) => all.map((one) => getComputedStyle(one).backgroundColor));
  const coloured = PLACES.map(({ fill }) => fill), white = Array(4).fill(PAPER);
  const days = ["Lunes", "Martes", "Miércoles", "Jueves"];
  const bars = { kind: "bar_chart" as const, bars: days.map((label, i) => ({ label, value: [12, 9, 15, 6][i] })) };
  const shows = (visual: object) => page.evaluate((drawing) => window.standIn.shows(drawing as never), visual);
  // The answers were there first: they follow each drawing that comes.
  await asks(page, "¿Qué día se prestaron más libros?", days);
  expect(await fills()).toEqual(coloured);
  await shows(bars);
  await expect.poll(fills).toEqual(white);
  await shows({ kind: "number_line", from: 0, to: 14, step: 2, marks: [12] });
  await expect.poll(fills).toEqual(coloured);
  await shows(bars);
  await expect.poll(fills).toEqual(white);
  await capture(page, info, "options-session-bars");
  // Chosen, and on its way: a copper ring, and the rest flat and quiet.
  await holdsWhatIsSent(page);
  await tiles(page).nth(2).click();
  await expect(tiles(page).nth(2)).toHaveCSS("box-shadow", "rgb(154, 91, 46) 0px 4px 0px 0px, rgb(154, 91, 46) 0px 0px 0px 3px inset");
  await expect.poll(fills).toEqual(["rgb(245, 242, 234)", "rgb(245, 242, 234)", PAPER, "rgb(245, 242, 234)"]);
  await capture(page, info, "options-session-bars-chosen");
  await delivered(page);
  // The board is cleared: the next answers have their colours.
  await page.evaluate(async () => {
    const { view } = await window.standIn.board({ read: true });
    return window.standIn.board({ expect: view?.revision, clear: true });
  });
  await asks(page, "¿Seguimos?", days);
  expect(await fills()).toEqual(coloured);
});

const near = (a: number, b: number) => Math.abs(a - b) <= 0.6;

// A phone's screen and a laptop's: the conversation under the board, 325 px wide, and beside it,
// some 303 px wide, where a tile is a point tighter (LiveSession.module.css).
for (const [width, height, narrow] of [[375, 667, false], [1280, 720, true]] as const) {
  const size = `${width}x${height}`;

  test(`at ${width} × ${height} the answers are tiles that go down under a press, stay down when chosen and leave with the answer`, async ({ page }, info) => {
    await session(page);
    await page.setViewportSize({ width, height });

    // Four answers: two columns of tiles of one size, each its place's colour.
    await asks(page, "¿Qué color te gusta más?", ["Rojo", "Azul", "Verde", "Rosa"]);
    const four = await placesOf(page);
    expect([near(four[0].y, four[1].y), near(four[2].y, four[3].y), near(four[0].x, four[2].x), near(four[1].x, four[3].x)]).toEqual([true, true, true, true]);
    expect(near(four[1].x - (four[0].x + four[0].width), 8) && near(four[2].y - (four[0].y + four[0].height), 12)).toBe(true);
    for (const [place, one] of four.entries()) {
      expect(near(one.width, four[0].width) && near(one.height, four[0].height), `answer ${place + 1} is the first's size`).toBe(true);
      expect(one.height).toBeGreaterThanOrEqual(54);
      expect([one.lines, one.spills]).toEqual([1, false]);
      await expect(tiles(page).nth(place)).toHaveCSS("background-color", PLACES[place].fill);
      await expect(tiles(page).nth(place)).toHaveCSS("color", INK);
      await expect(tiles(page).nth(place)).toHaveCSS("font-size", narrow ? "16px" : "17px");
      await expect(tiles(page).nth(place)).toHaveCSS("border-top-width", "0px");
    }
    await fits(page, width, height, "four answers");
    await capture(page, info, `options-session-${size}-01-four`);

    // Pressed: 3 px down, on 1 px of its edge. Let go away from it, nothing is answered.
    const pressed = tiles(page).nth(3);
    const at = (await pressed.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await expect(pressed).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 3)");
    await expect.poll(() => pressed.evaluate((button) => getComputedStyle(button).boxShadow)).toContain(`${PLACES[3].edge} 0px 1px 0px 0px`);
    await capture(page, info, `options-session-${size}-02-pressed`);
    await page.mouse.move(2, 2);
    await page.mouse.up();
    await expect(pressed).toHaveCSS("transform", "none");
    await expect(tiles(page)).toHaveCount(4);
    await expect(pressed).toBeEnabled();

    // Tapped, and the answer on its way: the chosen one is back up with a line and a check, the rest are
    // their colour's tint, flat and quiet, and none can be pressed.
    await holdsWhatIsSent(page);
    await tiles(page).nth(2).click();
    await expect(tiles(page).nth(2)).toHaveAttribute("aria-pressed", "true");
    for (const place of [0, 1, 2, 3]) await expect(tiles(page).nth(place)).toBeDisabled();
    await page.mouse.move(2, 2);
    await expect(tiles(page).nth(2)).toHaveCSS("transform", "none");
    await expect(tiles(page).nth(2)).toHaveCSS("background-color", PLACES[2].fill);
    await expect(tiles(page).nth(2)).toHaveCSS("box-shadow", `${PLACES[2].edge} 0px 4px 0px 0px, ${PLACES[2].edge} 0px 0px 0px 3px inset`);
    expect(await tiles(page).nth(2).evaluate((button) => getComputedStyle(button, "::before").getPropertyValue("-webkit-mask-image"))).toContain(ROUND);
    for (const place of [0, 1, 3]) {
      await expect(tiles(page).nth(place)).toHaveAttribute("aria-pressed", "false");
      await expect(tiles(page).nth(place)).toHaveCSS("background-color", PLACES[place].tint);
      await expect(tiles(page).nth(place)).toHaveCSS("color", QUIET);
      await expect(tiles(page).nth(place)).toHaveCSS("box-shadow", "none");
      await expect(tiles(page).nth(place)).toHaveCSS("border-top-style", "none");
    }
    await capture(page, info, `options-session-${size}-03-chosen`);

    // The same moment where more contrast is asked for: an ink line round every tile, the chosen
    // one in ink with paper words, the rest dashed. And with forced colours: a line round each,
    // the shapes and the check still drawn.
    await page.emulateMedia({ contrast: "more" });
    await expect(tiles(page).nth(2)).toHaveCSS("background-color", INK);
    await expect(tiles(page).nth(2)).toHaveCSS("color", PAPER);
    await expect(tiles(page).nth(0)).toHaveCSS("border-top-style", "dashed");
    await expect(tiles(page).nth(0)).toHaveCSS("border-top-color", INK);
    await expect(tiles(page).nth(0)).toHaveCSS("color", INK);
    await capture(page, info, `options-session-${size}-03-chosen-more-contrast`);
    await page.emulateMedia({ contrast: "no-preference", forcedColors: "active" });
    await expect(tiles(page).nth(0)).toHaveCSS("border-top-style", "dashed");
    await expect(tiles(page).nth(0)).toHaveCSS("border-top-width", "2px");
    await expect(tiles(page).nth(2)).toHaveCSS("border-top-style", "solid");
    // What was chosen keeps its words: the page names its colours, and the browser, which would
    // put a plate of the page's colour under them, forces none.
    await expect(tiles(page).nth(2)).toHaveCSS("forced-color-adjust", "none");
    const [words, face] = await tiles(page).nth(2).evaluate((button) => [getComputedStyle(button).color, getComputedStyle(button).backgroundColor]);
    expect(words).not.toBe(face);
    await capture(page, info, `options-session-${size}-03-chosen-forced-colours`);
    await page.emulateMedia({ forcedColors: "none" });

    // It went: the tiles leave the conversation, and the student's own line says what was chosen.
    await delivered(page);
    await expect(page.locator('#transcript li[data-who="you"]').last()).toHaveText("Verde");
    await expect(tiles(page)).toHaveCount(0);
    await fits(page, width, height, "answered");
  });

  test(`at ${width} × ${height} two answers, three and the one that skips, long ones and several to mark fit the conversation, and a keyboard and other colours find them`, async ({ page }, info) => {
    await session(page);
    await page.setViewportSize({ width, height });

    await asks(page, "¿Empezamos?", ["Sí", "No"]);
    const two = await placesOf(page);
    expect([near(two[0].y, two[1].y), near(two[0].width, two[1].width), two[0].spills || two[1].spills]).toEqual([true, true, false]);
    await fits(page, width, height, "two answers");
    await capture(page, info, `options-session-${size}-04-two`);

    // Three answers and the one that skips the question (contracts/choices `skip`): three tiles,
    // and quiet words under a line in the place a fourth would take. Not a tile: no fill, no edge, no shape.
    await asks(page, "¿Qué haces con estos dos números?", ["Sumar", "Restar", "Multiplicar", "Otra pregunta"], { skip: 3 });
    const three = await placesOf(page);
    expect(three.every((one) => near(one.width, three[0].width) && near(one.height, three[0].height) && !one.spills)).toBe(true);
    for (const place of [0, 1, 2]) await expect(tiles(page).nth(place)).toHaveCSS("background-color", PLACES[place].fill);
    const skip = skipping(page);
    await expect(skip).toHaveCSS("background-color", NOTHING);
    await expect(skip).toHaveCSS("box-shadow", "none");
    await expect(skip).toHaveCSS("color", QUIET);
    await expect(skip).toHaveCSS("font-size", "16px");
    await expect(skip).toHaveCSS("text-decoration-line", "underline");
    expect(await skip.evaluate((button) => getComputedStyle(button, "::before").content)).toBe("none");
    const free = (await skip.boundingBox())!;
    expect([near(free.x, three[1].x), near(free.y, three[2].y), near(free.width, three[2].width), free.height >= 44]).toEqual([true, true, true, true]);
    await fits(page, width, height, "three answers and the one that skips");
    await capture(page, info, `options-session-${size}-05-three-and-skip`);
    // A keyboard reaches it after the answers, with the page's ring.
    await tiles(page).nth(2).focus();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toHaveCSS("outline-style", "solid");
    await expect(skip).toHaveCSS("outline-color", INK);
    // Tapped, it is the student's turn like any answer: ink with a check while it is on its way,
    // the answers passed over, and then its words in the student's own line.
    await holdsWhatIsSent(page);
    await skip.click();
    await expect(skip).toHaveAttribute("aria-pressed", "true");
    await expect(skip).toBeDisabled();
    await page.mouse.move(2, 2);
    await expect(skip).toHaveCSS("color", INK);
    await expect(skip).toHaveCSS("text-decoration-line", "none");
    await expect(skip).toHaveCSS("background-color", NOTHING);
    expect(await skip.evaluate((button) => getComputedStyle(button, "::before").getPropertyValue("-webkit-mask-image"))).toContain(CHECK);
    for (const place of [0, 1, 2]) {
      await expect(tiles(page).nth(place)).toBeDisabled();
      await expect(tiles(page).nth(place)).toHaveCSS("background-color", PLACES[place].tint);
    }
    await capture(page, info, `options-session-${size}-06-skip-chosen`);
    await delivered(page);
    await expect(page.locator('#transcript li[data-who="you"]').last()).toHaveText("Otra pregunta");
    await expect(page.locator("#transcript li.choices")).toHaveCount(0);

    // Two answers and the one that skips: it has a row of its own under them, as wide as they are.
    await asks(page, "¿Tienes tu cuaderno?", ["Sí", "No", "Otra pregunta"], { skip: 2 });
    const pair = await placesOf(page);
    const under = (await skipping(page).boundingBox())!;
    expect([near(pair[0].y, pair[1].y), near(under.x, pair[0].x), near(under.x + under.width, pair[1].x + pair[1].width), near(under.height, 44)]).toEqual([true, true, true, true]);
    expect(under.y).toBeGreaterThanOrEqual(pair[0].y + pair[0].height + 8);
    await fits(page, width, height, "two answers and the one that skips");
    await capture(page, info, `options-session-${size}-07-two-and-skip`);

    // Long answers: on a phone two columns, their words on two lines or three; in a laptop's
    // narrower column one under another, each on one line. The same size all, and nothing cut.
    await asks(page, "¿Cuánta torta queda?", ["La mitad de la torta", "Tres cuartos de la torta", "Toda la torta entera", "Ninguna de las tres"]);
    const long = await placesOf(page);
    expect(long.every((one) => near(one.width, long[0].width) && near(one.height, long[0].height) && !one.spills)).toBe(true);
    expect(new Set(long.map((one) => Math.round(one.x))).size, "columns").toBe(narrow ? 1 : 2);
    expect(Math.max(...long.map((one) => one.lines)) > 1, "more than one line").toBe(!narrow);
    await fits(page, width, height, "long answers");
    await capture(page, info, `options-session-${size}-08-long`);

    // A word that half the column cannot hold takes the whole column, unbroken.
    await asks(page, "¿Qué figura es?", ["Paralelogramo", "Trapecio"]);
    const worded = await placesOf(page);
    expect([new Set(worded.map((one) => Math.round(one.x))).size, worded.map((one) => one.lines)]).toEqual([1, [1, 1]]);
    await capture(page, info, `options-session-${size}-09-long-word`);

    // Several to mark, and «Listo»: a marked one is down with its check, and a tap takes it back.
    await asks(page, "¿Cuáles son colores?", ["Rojo", "Mesa", "Verde"], { multiple: true });
    await tiles(page).nth(0).click();
    await tiles(page).nth(2).click();
    await tiles(page).nth(1).click();
    await tiles(page).nth(1).click();
    await expect(tiles(page).nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(tiles(page).nth(1)).toHaveAttribute("aria-pressed", "false");
    await expect(tiles(page).nth(0)).toHaveCSS("background-color", PLACES[0].fill);
    await page.mouse.move(2, 2);
    await expect(tiles(page).nth(0)).toHaveCSS("box-shadow", `${PLACES[0].edge} 0px 4px 0px 0px, ${PLACES[0].edge} 0px 0px 0px 3px inset`);
    await expect(tiles(page).nth(0)).toHaveCSS("transform", "none");
    await expect(tiles(page).nth(1)).toHaveCSS("transform", "none");
    await expect(page.locator("#transcript .choices-done")).toBeEnabled();
    await fits(page, width, height, "several to mark");
    await capture(page, info, `options-session-${size}-10-several`);

    // A keyboard's place on a tile is the page's ring, in ink and 3 px out.
    await tiles(page).nth(0).focus();
    await page.keyboard.press("Tab");
    await expect(tiles(page).nth(1)).toBeFocused();
    await expect(tiles(page).nth(1)).toHaveCSS("outline-style", "solid");
    await expect(tiles(page).nth(1)).toHaveCSS("outline-width", "3px");
    await expect(tiles(page).nth(1)).toHaveCSS("outline-color", INK);
    await expect(tiles(page).nth(1)).toHaveCSS("outline-offset", "3px");
    await capture(page, info, `options-session-${size}-11-keyboard`);

    // More contrast asked for: the tint, with an ink line round each tile and its edge in ink.
    await page.emulateMedia({ contrast: "more" });
    await expect(tiles(page).nth(1)).toHaveCSS("background-color", PLACES[1].tint);
    await expect(tiles(page).nth(1)).toHaveCSS("border-top-color", INK);
    await expect(tiles(page).nth(1)).toHaveCSS("border-top-width", "2px");
    await expect(tiles(page).nth(1)).toHaveCSS("box-shadow", /^rgb\(72, 46, 37\) 0px 4px 0px 0px/);
    await expect(tiles(page).nth(0)).toHaveCSS("background-color", INK);
    await capture(page, info, `options-session-${size}-12-more-contrast`);
    // Forced colours: a line round each tile, and its shape still drawn before its words.
    await page.emulateMedia({ contrast: "no-preference", forcedColors: "active" });
    await expect(tiles(page).nth(1)).toHaveCSS("border-top-style", "solid");
    await expect(tiles(page).nth(1)).toHaveCSS("border-top-width", "2px");
    const shape = await tiles(page).nth(1).evaluate((button) => {
      const before = getComputedStyle(button, "::before");
      return { wide: before.width, kept: before.getPropertyValue("forced-color-adjust"), drawn: before.getPropertyValue("-webkit-mask-image") };
    });
    expect([shape.wide, shape.kept, shape.drawn.includes("19.5h-17z")]).toEqual([narrow ? "18px" : "20px", "none", true]);
    await capture(page, info, `options-session-${size}-13-forced-colours`);
    // Less motion asked for: a marked tile keeps its check and does not move.
    await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
    await expect(tiles(page).nth(0)).toHaveCSS("transform", "none");
    await expect(tiles(page).nth(0)).toHaveAttribute("aria-pressed", "true");
  });
}
