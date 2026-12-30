// The session's layout in each browser of playwright.config.ts (AUL-9, FIGMA.md D58): the
// whiteboard first, one wide bar to talk under it, Aule's card and the conversation beside
// them on a wide screen, with the box to type in on the bar's row; on a phone Aule's card, the
// board, the conversation and the bar, in that order; and a bar that turns copper while it is
// held, on a screen drawn flat. A session needs a platform and a tutor, so the markup's session
// screen is shown as screens.js would show it, with held turns on; session-screen.spec.ts runs
// a session against a stand-in room, in Chromium.
import { createRequire } from "node:module";

import { expect, test, type Page } from "@playwright/test";

const { words } = createRequire(import.meta.url)("../../web/src/first-steps.ts") as typeof import("../../web/src/first-steps.ts");

type Box = { x: number; y: number; width: number; height: number };

async function openSession(page: Page): Promise<void> {
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { google_client_id: null, providers: ["email"], signed_in: false } }),
  );
  await page.goto("./");
  await expect(page.locator('section[data-screen="p01"]')).toBeVisible();
  await page.evaluate(() => {
    for (const section of document.querySelectorAll<HTMLElement>("section[data-screen]")) {
      section.hidden = section.dataset.screen !== "session";
    }
    document.documentElement.dataset.screen = "session";
    document.documentElement.dataset.surface = "ink";
    document.querySelector("main")?.classList.add("push-to-talk");
    for (const id of ["talk", "clock"]) (document.getElementById(id) as HTMLElement).hidden = false;
    (document.getElementById("clock") as HTMLElement).textContent = "18:42";
  });
  await expect(page.locator("#talk")).toBeVisible();
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).boundingBox();
  expect(found, selector).not.toBeNull();
  return found as Box;
}

const bottom = (one: Box) => one.y + one.height;
const right = (one: Box) => one.x + one.width;

/**
 * The card's (i) as card-info.ts shows it once the card has words about Aule (FIGMA.md D84). The
 * page is in no session here, so the test puts the words behind it; what answers a mouse, a tap
 * and Escape is the page's own script.
 */
async function showInfo(page: Page, lines: readonly string[]): Promise<void> {
  await page.evaluate((written) => {
    const card = document.getElementById("avatar-card")!, button = document.getElementById("card-info")!;
    document.getElementById("card-info-words")!.replaceChildren(
      ...written.map((text) => Object.assign(document.createElement("p"), { textContent: text })),
    );
    button.hidden = written.length === 0;
    card.toggleAttribute("data-info", written.length > 0);
  }, lines);
}

const FIRST_VISIT = ["intro_line", "intro_parent"].map((key) => words(key, "es"));

// Regression #675: the board squeezed the first visit's family notice out of Aule's card. The
// card's introduction is behind its (i) now (D84), in no paragraph of the card: the strip is as
// tall as without it, and the words show whole under the strip.
test("the first visit's introduction is behind the card's (i): the strip is no taller, and the talk bar stays in view on short phones", async ({ page }) => {
  await openSession(page);
  await page.evaluate(([title, state]) => {
    document.getElementById("session-title")!.textContent = title;
    // The line over the title while Aule is on its way: a long one has less room beside the clock.
    document.getElementById("tutor-state")!.textContent = state;
  }, [words("intro_title", "es"), words("state_waiting", "es")]);
  const parts = ["#avatar-card", "#whiteboard", "#tutor-state", "#session-title", "#typed", "#talk"];
  for (const [width, height] of [[320, 568], [375, 553], [375, 667]]) {
    await page.setViewportSize({ width, height });
    await showInfo(page, []);
    const bare = await Promise.all(parts.map((id) => box(page, id)));
    await showInfo(page, FIRST_VISIT);
    const [card, board, , , typed, talk] = await Promise.all(parts.map((id) => box(page, id)));
    // Nothing moved for the (i): the card, the board, the line over the title, the title and the bar.
    expect(await Promise.all(parts.map((id) => box(page, id)))).toEqual(bare);
    await expect(page.locator("#session-intro")).toHaveText("");
    // It is under the clock, at the strip's end: 24 px, the two in the middle of the face's height.
    const [info, clock, face] = await Promise.all(["#card-info", "#clock", ".tutor-landscape"].map((id) => box(page, id)));
    expect([info.width, info.height].map(Math.round)).toEqual([24, 24]);
    expect(info.y).toBeGreaterThanOrEqual(bottom(clock) - 0.5);
    expect(info.y - bottom(clock)).toBeLessThanOrEqual(4);
    expect(Math.abs((clock.y + bottom(info)) / 2 - (face.y + face.height / 2))).toBeLessThan(1.5);
    expect(right(info)).toBeLessThanOrEqual(right(card));
    expect(right(clock)).toBeLessThanOrEqual(right(card));
    expect(bottom(info)).toBeLessThanOrEqual(bottom(card));
    expect(card.height).toBeLessThanOrEqual(82);
    expect(bottom(card)).toBeLessThanOrEqual(board.y);
    expect(bottom(typed)).toBeLessThanOrEqual(talk.y);
    expect(bottom(talk)).toBeLessThanOrEqual(height);
    // Its words show under the strip, 8 px from its sides, whole on the screen, clear of the bar
    // to talk and at a size to read (TY02).
    await page.locator("#card-info").click();
    await expect(page.locator("#card-info-panel")).toBeVisible();
    await expect(page.locator("#card-info")).toHaveAttribute("aria-expanded", "true");
    const shown = await box(page, "#card-info-words");
    expect(Math.abs(shown.x - card.x - 8)).toBeLessThan(0.75);
    expect(Math.abs(right(card) - right(shown) - 8)).toBeLessThan(0.75);
    expect(Math.abs(shown.y - bottom(card) - 9)).toBeLessThan(0.75);
    expect(bottom(shown)).toBeLessThanOrEqual(talk.y);
    for (const line of await page.locator("#card-info-words p").all()) {
      expect(parseFloat(await line.evaluate((written) => getComputedStyle(written).fontSize))).toBeGreaterThanOrEqual(14);
    }
    // The panel is over the page, not in it: the card and the board are where they were, and nothing scrolls.
    expect([await box(page, "#avatar-card"), await box(page, "#whiteboard")]).toEqual([card, board]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Placed on the screen, it goes with the strip when the page moves under it, as a phone moves
    // a page to bring what is typed in over its keyboard. Opened as a finger's tap leaves it, with
    // no mouse on the (i): a mouse there is no longer on it once the page moves, and its leaving
    // puts the words away, which is the mouse's rule and not this one.
    await page.mouse.move(1, 1);
    await page.keyboard.press("Escape");
    await expect(page.locator("#card-info-panel")).toBeHidden();
    await page.locator("#card-info").dispatchEvent("click");
    await expect(page.locator("#card-info-panel")).toBeVisible();
    const under = async () => Math.round((await box(page, "#card-info-words")).y - bottom(await box(page, "#avatar-card")));
    expect(await under()).toBe(9);
    await page.evaluate(() => {
      document.body.style.paddingBottom = "200px";
      scrollTo(0, 40);
    });
    await expect.poll(async () => Math.round((await box(page, "#avatar-card")).y - card.y)).toBe(-40);
    await expect.poll(under).toBe(9);
    await page.evaluate(() => {
      scrollTo(0, 0);
      document.body.style.removeProperty("padding-bottom");
    });
    await expect.poll(under).toBe(9);
    expect([await box(page, "#avatar-card"), await box(page, "#whiteboard")]).toEqual([card, board]);
    await page.keyboard.press("Escape");
    await expect(page.locator("#card-info-panel")).toBeHidden();
  }
});

/** The state under Aule's face as app.ts leaves it: the tutor's state, the cue and its words. */
async function showState(page: Page, state: string, cue: string, text: string): Promise<void> {
  await page.evaluate(([tutor, key, written]) => {
    document.getElementById("tutor")!.dataset.state = tutor;
    const line = document.getElementById("tutor-state")!;
    line.dataset.cue = key;
    line.textContent = written;
  }, [state, cue, text]);
}

/** Aule's latest line beside its face, as session-tools.ts copies it from the conversation. */
async function showLine(page: Page, text: string): Promise<void> {
  await page.evaluate((written) => {
    document.getElementById("tutor-line")!.textContent = written;
    document.getElementById("avatar-card")!.toggleAttribute("data-said", written !== "");
  }, text);
}

/** How many lines of Aule's line the strip shows, how many it has, and its size. */
const lineShown = (page: Page) =>
  page.locator("#tutor-line").evaluate((line: HTMLElement) => {
    const tall = parseFloat(getComputedStyle(line).lineHeight);
    const shown = Math.round(line.getBoundingClientRect().height / tall);
    // The whole line, measured with nothing cut and put back at once.
    line.style.display = "block";
    const all = Math.round(line.getBoundingClientRect().height / tall);
    line.style.removeProperty("display");
    return { shown, all, size: getComputedStyle(line).fontSize };
  });

/** Whether the words of the state under Aule's face are in sight: inside the element, which cuts what is outside it. */
const stateWords = (page: Page) =>
  page.locator("#tutor-state").evaluate((state: HTMLElement) => {
    const range = document.createRange();
    range.selectNodeContents(state);
    const text = range.getBoundingClientRect(), own = state.getBoundingClientRect();
    return {
      inside: text.left >= own.left - 1 && text.right <= own.right + 1 && text.top >= own.top - 1 && text.bottom <= own.bottom + 1,
      past: text.left >= own.right - 1,
      cuts: getComputedStyle(state).overflowX,
    };
  });

// Invented lines: of two lines, of three and of more in the strip of a 375 px phone.
const TWO = "¿Cuánto es doce más ocho, y cómo lo sabes?";
const THREE = "Pinté tres de las ocho partes. ¿Qué parte del círculo está pintada?";
const LONG = `${THREE} Dímelo con tus palabras y después lo escribimos en la pizarra.`;

// The owner, 30 Dec: on a 375 × 667 phone the strip cut Aule's question to one line with an ellipsis.
test("on a 375 × 667 phone the strip shows Aule's line whole, up to three lines, on the card's own surface (D85)", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openSession(page);
  await showInfo(page, FIRST_VISIT);
  await showState(page, "speaking", "speaking", words("state_speaking", "es"));
  await showLine(page, TWO);
  const [card, face, line, clock, info, board] = await Promise.all(
    ["#avatar-card", ".tutor-landscape", "#tutor-line", "#clock", "#card-info", "#whiteboard"].map((id) => box(page, id)),
  );
  // A question of two lines is whole, at the body's size, and the strip is no taller than the mock's 82 px.
  expect(await lineShown(page)).toEqual({ shown: 2, all: 2, size: "16px" });
  expect(card.height).toBeLessThanOrEqual(82);
  // Aule's face in its tile at the left, the line beside it in the middle of its height, and at the
  // right the clock over the (i).
  expect(Math.round(face.width)).toBe(64);
  expect(right(face)).toBeLessThanOrEqual(line.x);
  expect(Math.abs(line.y + line.height / 2 - (face.y + face.height / 2))).toBeLessThan(1.5);
  expect(right(line)).toBeLessThanOrEqual(clock.x);
  expect(right(line)).toBeLessThanOrEqual(info.x);
  expect(bottom(clock)).toBeLessThanOrEqual(info.y + 0.5);
  expect(bottom(card)).toBeLessThanOrEqual(board.y);
  // The strip is on the surface and the line the conversation's card has, and its line is in the page's ink.
  const look = (selector: string) => page.locator(selector).evaluate((one) => [getComputedStyle(one).backgroundColor, getComputedStyle(one).borderTopColor, getComputedStyle(one).borderTopWidth]);
  expect(await look("#avatar-card")).toEqual(await look(".session-chat"));
  await expect(page.locator("#tutor-line")).toHaveCSS("color", "rgb(20, 20, 20)");
  await expect(page.locator("#tutor-line")).toHaveCSS("font-weight", "500");
  for (const quiet of ["#clock", "#card-info"]) await expect(page.locator(quiet)).toHaveCSS("color", "rgb(107, 107, 107)");
  await expect(page.locator("#clock")).toHaveCSS("font-size", "14px");
  // Three lines are whole too, and the strip is as tall: nothing under it moves as Aule's line changes.
  await showLine(page, THREE);
  expect(await lineShown(page)).toEqual({ shown: 3, all: 3, size: "16px" });
  const three = await box(page, "#avatar-card");
  expect(Math.abs(three.height - card.height)).toBeLessThan(0.5);
  expect(bottom(three)).toBeLessThanOrEqual((await box(page, "#whiteboard")).y);
  // A longer one keeps three: the whole of it is in the conversation.
  await showLine(page, LONG);
  const long = await lineShown(page);
  expect(long.shown).toBe(3);
  expect(long.all).toBeGreaterThan(3);
  expect(Math.abs((await box(page, "#avatar-card")).height - three.height)).toBeLessThan(0.5);
  expect(bottom(await box(page, "#talk"))).toBeLessThanOrEqual(667);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  // Where the screen is short the strip is as tall as it was, 70 px, with the same tile and two lines.
  await page.setViewportSize({ width: 375, height: 553 });
  expect((await lineShown(page)).shown).toBe(2);
  const [shortCard, shortFace] = await Promise.all(["#avatar-card", ".tutor-landscape"].map((id) => box(page, id)));
  expect(Math.round(shortFace.width)).toBe(64);
  expect(Math.round(shortCard.height)).toBe(70);
  expect(shortFace.y).toBeGreaterThan(shortCard.y);
  expect(bottom(shortFace)).toBeLessThan(bottom(shortCard));
  expect(right(shortFace)).toBeLessThan((await box(page, "#tutor-line")).x);
  const shortBadge = await box(page, "#tutor-state");
  expect(right(shortBadge)).toBeGreaterThan(right(shortFace));
  expect(bottom(shortBadge)).toBeLessThanOrEqual(bottom(shortCard));
  // The line starts where it does on a taller phone, so the hint of every turn ends before it here too.
  await showState(page, "listening", "your_turn", words("state_your_turn", "en"));
  expect(right(await box(page, "#tutor-state"))).toBeLessThanOrEqual((await box(page, "#tutor-line")).x + 0.5);
  expect(bottom(await box(page, "#talk"))).toBeLessThanOrEqual(553);
});

test("that Aule listens, thinks or talks is a badge with no words to see, which a screen reader still has (D85)", async ({ page, isMobile }) => {
  await openSession(page);
  for (const [width, height, side] of [[375, 667, 26], [1280, 720, 36]] as const) {
    if (isMobile === true && width > 900) continue;
    await page.setViewportSize({ width, height });
    await showLine(page, TWO);
    // A state written in words first, to compare with: where its bubble is, and how tall the card is with it.
    await showState(page, "reconnecting", "reconnecting", words("state_reconnecting", "es"));
    const [worded, bubble] = await Promise.all(["#avatar-card", "#tutor-state"].map((id) => box(page, id)));
    for (const state of ["listening", "thinking", "speaking"]) {
      const name = `${width} × ${height}: ${state}`;
      const said = words(`state_${state}`, "es");
      await showState(page, state, state, said);
      const [card, badge] = await Promise.all(["#avatar-card", "#tutor-state"].map((id) => box(page, id)));
      // A round with the icon alone: the words start past its edge, which cuts them.
      expect([badge.width, badge.height].map(Math.round), name).toEqual([side, side]);
      expect(await stateWords(page), name).toEqual({ inside: false, past: true, cuts: "hidden" });
      await expect(page.locator("#tutor-state")).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(page.locator("#tutor-state")).toHaveCSS("border-top-left-radius", "50%");
      // They are still the element's, and nothing takes it from a screen reader: a status that says them.
      await expect(page.locator("#tutor-state"), name).toHaveText(said);
      await expect(page.locator("#tutor-state"), name).toBeVisible();
      await expect(page.locator("#tutor-state"), name).toHaveAttribute("role", "status");
      await expect(page.locator("#avatar-card").getByRole("status").filter({ hasText: said }), name).toHaveCount(1);
      expect(await page.locator("#tutor").ariaSnapshot(), name).toContain(said);
      if (width <= 900) {
        // On the lower corner of the face's tile, a little over its edge, inside the strip and short of the line.
        const face = await box(page, ".tutor-landscape");
        expect(right(badge) - right(face), name).toBeGreaterThan(2);
        expect(right(badge) - right(face), name).toBeLessThan(10);
        expect(bottom(badge) - bottom(face), name).toBeGreaterThan(1);
        expect(bottom(badge), name).toBeLessThanOrEqual(bottom(card));
        expect(right(badge), name).toBeLessThanOrEqual((await box(page, "#tutor-line")).x + 0.5);
      } else {
        // Under Aule's face, in the middle of the place the bubble has.
        expect(Math.abs(badge.x + badge.width / 2 - (bubble.x + bubble.width / 2)), name).toBeLessThan(1.5);
        expect(Math.abs(badge.y + badge.height / 2 - (bubble.y + bubble.height / 2)), name).toBeLessThan(1.5);
      }
      // The card is as tall as with a state written in words: nothing moves as the state changes.
      expect(Math.abs(card.height - worded.height), name).toBeLessThan(0.5);
    }
  }
});

test("every other state keeps its words in sight, and the strip is no taller for it (D85)", async ({ page, isMobile }) => {
  await openSession(page);
  // The tutor's state, the cue under its face, its words and Aule's line meanwhile. Those that last,
  // and those of a moment: two of these fade by themselves, so each comes after one that does not.
  const ONE = "Mira la pizarra.";
  const CUES = [
    ["waiting", "waiting", words("state_waiting", "es"), TWO],
    ["listening", "your_turn", words("state_your_turn", "es"), THREE],
    ["initializing", "initializing", words("state_initializing", "es"), ONE],
    ["listening", "ready_to_read", words("state_ready_to_read", "es"), TWO],
    ["reconnecting", "reconnecting", words("state_reconnecting", "es"), THREE],
    ["listening", "started", "La sesión empezó.", TWO],
    ["left", "left", words("state_left", "es"), TWO],
    ["listening", "teacher_back", words("teacher_back", "es"), TWO],
  ];
  for (const [width, height] of [[375, 667], [1280, 720]]) {
    if (isMobile === true && width > 900) continue;
    await page.setViewportSize({ width, height });
    await showLine(page, TWO);
    await showState(page, "speaking", "speaking", words("state_speaking", "es"));
    const badge = await box(page, "#avatar-card");
    for (const [state, cue, said, line] of CUES) {
      const name = `${width} × ${height}: ${cue}`;
      expect(said, name).not.toBe("");
      await showLine(page, line);
      await showState(page, state, cue, said);
      await expect(page.locator("#tutor-state"), name).toBeVisible();
      await expect(page.locator("#tutor-state"), name).toHaveCSS("opacity", "1");
      const shown = await stateWords(page);
      expect([shown.inside, shown.past, shown.cuts], name).toEqual([true, false, "visible"]);
      const [card, chip] = await Promise.all(["#avatar-card", "#tutor-state"].map((id) => box(page, id)));
      expect(chip.x, name).toBeGreaterThanOrEqual(card.x);
      expect(right(chip), name).toBeLessThanOrEqual(right(card));
      expect(chip.y, name).toBeGreaterThanOrEqual(card.y);
      expect(bottom(chip), name).toBeLessThanOrEqual(bottom(card));
      expect(parseFloat(await page.locator("#tutor-state").evaluate((one) => getComputedStyle(one).fontSize)), name).toBeGreaterThanOrEqual(14);
      // The card is as tall as with the badge.
      expect(Math.abs(card.height - badge.height), name).toBeLessThan(0.5);
      if (width > 900) continue;
      const [beside, face] = await Promise.all(["#tutor-line", ".tutor-landscape"].map((id) => box(page, id)));
      const rows = (await lineShown(page)).shown;
      if (state === cue) {
        // One that lasts is plain words over Aule's line, which has up to two rows under it.
        expect(chip.x, name).toBeGreaterThanOrEqual(right(face));
        expect(bottom(chip), name).toBeLessThanOrEqual(beside.y + 0.5);
        expect(rows, name).toBe(line === ONE ? 1 : 2);
        await expect(page.locator("#tutor-state"), name).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      } else {
        // One of a moment is a bubble from the tile's lower corner, over the face: Aule's line is
        // where it was, with every row it has.
        expect(chip.x, name).toBeLessThan(face.x);
        expect(bottom(chip) - bottom(face), name).toBeGreaterThan(1);
        expect(rows, name).toBe(line === THREE ? 3 : 2);
        await expect(page.locator("#tutor-state"), name).toHaveCSS("background-color", "rgb(255, 255, 255)");
        // «Tu turno», the one of every turn, ends where the line starts, and so does "Your turn".
        if (cue === "your_turn") {
          expect(right(chip), name).toBeLessThanOrEqual(beside.x + 0.5);
          await showState(page, state, cue, words("state_your_turn", "en"));
          expect(right(await box(page, "#tutor-state")), name).toBeLessThanOrEqual(beside.x + 0.5);
        }
      }
    }
    // With no title and no line yet, a later room's card says its state in plain words beside the face.
    if (width > 900) continue;
    await showLine(page, "");
    await page.evaluate(() => document.getElementById("avatar-card")!.setAttribute("data-brief", ""));
    const alone = await box(page, "#avatar-card");
    for (const [state, cue, said] of CUES) {
      await showState(page, state, cue, said);
      const [card, chip, face] = await Promise.all(["#avatar-card", "#tutor-state", ".tutor-landscape"].map((id) => box(page, id)));
      expect(chip.x, `alone: ${cue}`).toBeGreaterThanOrEqual(right(face));
      expect(Math.abs(chip.y + chip.height / 2 - (face.y + face.height / 2)), `alone: ${cue}`).toBeLessThan(1.5);
      expect(Math.abs(card.height - alone.height), `alone: ${cue}`).toBeLessThan(0.5);
    }
    await page.evaluate(() => document.getElementById("avatar-card")!.removeAttribute("data-brief"));
    // On the strip a state is its words or its icon, not both: the longest words keep to one row
    // beside the face of a 360 px phone, over a title of two, and the strip is no taller meanwhile.
    await page.setViewportSize({ width: 360, height: 640 });
    const titled = await page.evaluate((title) => {
      const own = document.getElementById("session-title")!, was = own.textContent;
      own.textContent = title;
      return was;
    }, words("intro_title", "es"));
    await showState(page, "speaking", "speaking", words("state_speaking", "es"));
    const narrow = await box(page, "#avatar-card");
    for (const [state, said] of [["initializing", words("state_initializing", "es")], ["waiting", words("state_waiting", "es")]]) {
      await showState(page, state, state, said);
      const [card, chip, face] = await Promise.all(["#avatar-card", "#tutor-state", ".tutor-landscape"].map((id) => box(page, id)));
      expect(chip.height, `360: ${state}`).toBeLessThan(24);
      expect(chip.x, `360: ${state}`).toBeGreaterThanOrEqual(right(face));
      expect(Math.abs(card.height - narrow.height), `360: ${state}`).toBeLessThan(0.5);
      expect(await page.locator("#tutor-state").evaluate((one) => getComputedStyle(one, "::before").display), `360: ${state}`).toBe("none");
    }
    await page.evaluate((title) => {
      document.getElementById("session-title")!.textContent = title;
    }, titled);
  }
});

test("on a wide screen the (i) is after the card's title, on its row, and its words show under it inside the card's sides", async ({ page, isMobile }) => {
  test.skip(isMobile === true, "the phone's strip is the test above");
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSession(page);
  await page.evaluate((title) => {
    document.getElementById("session-title")!.textContent = title;
  }, words("intro_title", "es"));
  const parts = ["#avatar-card", "#session-title", "#clock", "#whiteboard", ".session-chat"];
  const bare = await Promise.all(parts.map((id) => box(page, id)));
  await showInfo(page, FIRST_VISIT);
  await page.mouse.move(10, 10);
  const [card, title, clock] = await Promise.all(parts.map((id) => box(page, id)));
  // The card is as tall as without it, and nothing in it or beside it moved.
  expect(await Promise.all(parts.map((id) => box(page, id)))).toEqual(bare);
  const info = await box(page, "#card-info");
  expect([info.width, info.height].map(Math.round)).toEqual([26, 26]);
  expect(info.x).toBeGreaterThanOrEqual(right(title));
  expect(info.x - right(title)).toBeLessThanOrEqual(6);
  expect(right(info)).toBeLessThanOrEqual(clock.x);
  for (const other of [title, clock]) expect(Math.abs(info.y + 13 - (other.y + other.height / 2))).toBeLessThan(1.5);
  // In the title's ink: white over the night's sky, until it has its light ground.
  await expect(page.locator("#card-info")).toHaveCSS("color", "rgb(20, 20, 20)");
  await page.locator("#avatar-card").evaluate((element) => element.setAttribute("data-landscape", "night"));
  await expect(page.locator("#card-info")).toHaveCSS("color", "rgb(255, 255, 255)");
  await page.locator("#card-info").hover();
  await expect(page.locator("#card-info-panel")).toBeVisible();
  await expect(page.locator("#card-info")).toHaveCSS("color", "rgb(20, 20, 20)");
  // Its words: under it, 12 px inside the card's sides, over the scene, and the page as it was.
  const shown = await box(page, "#card-info-words");
  expect(Math.abs(shown.x - card.x - 12)).toBeLessThan(0.75);
  expect(Math.abs(right(card) - right(shown) - 12)).toBeLessThan(0.75);
  expect(Math.abs(shown.y - bottom(info) - 9)).toBeLessThan(0.75);
  expect(await Promise.all(parts.map((id) => box(page, id)))).toEqual(bare);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.mouse.move(10, 10);
  await expect(page.locator("#card-info-panel")).toBeHidden();
  // A session that is no first run shows no title: the (i) is at the row's start, and the row is as tall.
  await page.locator("#avatar-card").evaluate((element) => element.setAttribute("data-brief", ""));
  const brief = await box(page, "#card-info");
  expect(brief.x - card.x).toBeLessThan(24);
  expect(brief.x).toBeGreaterThan(card.x);
  expect(await box(page, "#avatar-card")).toEqual(card);
  expect(await box(page, "#clock")).toEqual(clock);
});

test("one landscape at a time fills the same space behind Aule", async ({ page }) => {
  await openSession(page);
  const card = page.locator("#avatar-card");
  const before = await card.boundingBox();
  for (const name of ["dawn", "forest", "river", "night", "mountains"]) {
    await card.evaluate((element, scene) => {
      if (scene === "mountains") element.removeAttribute("data-landscape");
      else element.setAttribute("data-landscape", scene);
    }, name);
    await expect(card.locator(".tutor-landscape > g:visible")).toHaveClass(`tutor-${name}`);
    expect(await card.boundingBox()).toEqual(before);
  }
});

test("a brief hint clears without moving the clock or the board, and reconnection stays visible", async ({ page }) => {
  await openSession(page);
  const line = page.locator("#tutor-state");
  await page.locator("#avatar-card").evaluate((card) => card.setAttribute("data-brief", ""));
  await expect(page.locator("#session-title")).toHaveCSS("opacity", "0");
  const frame = () => Promise.all(["#avatar-card", "#clock", "#whiteboard"].map((id) => box(page, id)));
  const before = await frame();
  await line.evaluate((element) => {
    element.setAttribute("data-cue", "ready_to_read");
    element.textContent = "Puedes escribirme";
  });
  await expect(line).toHaveCSS("opacity", "0", { timeout: 8000 });
  await expect(line).toHaveAttribute("role", "status");
  expect(await frame()).toEqual(before);
  await line.evaluate((element) => element.setAttribute("data-cue", "reconnecting"));
  await expect(line).toHaveCSS("opacity", "1");
  await expect(page.locator("#clock")).toBeVisible();
});

test("on a wide screen the whiteboard takes most of it, the bar to talk is under it, and Aule's card and the conversation are on the right", async ({ page, isMobile }) => {
  test.skip(isMobile === true, "the phone's layout is the next test");
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSession(page);
  const [board, surface, card, chat, talk, tab, clock, title] = await Promise.all(
    ["#whiteboard", ".work", "#avatar-card", ".session-chat", "#talk", "#tools-tab", "#clock", "#session-title"].map((selector) => box(page, selector)),
  );
  expect(right(board)).toBeLessThanOrEqual(chat.x);
  expect(board.width).toBeGreaterThan(chat.width * 1.5);
  expect(board.height).toBeGreaterThan(400);
  // The board's frame is 8 px all round its surface.
  expect([surface.x - board.x, surface.y - board.y, right(board) - right(surface), bottom(board) - bottom(surface)].map(Math.round)).toEqual([8, 8, 8, 8]);
  // One bar, as wide as the board and under it, with the tab hanging from the frame between them,
  // in the board's middle.
  expect(talk.y).toBeGreaterThanOrEqual(bottom(board));
  expect(Math.abs(talk.x - board.x)).toBeLessThan(2);
  expect(Math.abs(talk.width - board.width)).toBeLessThan(2);
  expect(talk.height).toBe(56);
  expect(tab.y).toBeLessThan(bottom(board));
  expect(bottom(tab)).toBeGreaterThan(bottom(board));
  expect(bottom(tab)).toBeLessThanOrEqual(talk.y);
  expect(tab.height).toBe(34);
  expect(Math.abs(tab.x + tab.width / 2 - (board.x + board.width / 2))).toBeLessThan(1.5);
  // Aule's card over the conversation: the title at the start of its first row and the clock at
  // its end. «Terminar» is in the page and not on the screen: «Salir», among the tools, presses it.
  expect(bottom(card)).toBeLessThanOrEqual(chat.y);
  expect(Math.abs(card.x - chat.x)).toBeLessThan(2);
  expect(clock.y).toBeGreaterThanOrEqual(card.y);
  expect(bottom(clock)).toBeLessThanOrEqual(bottom(card));
  expect(right(clock)).toBeLessThanOrEqual(right(card));
  expect(clock.x).toBeGreaterThan(card.x + card.width / 2);
  expect(right(title)).toBeLessThanOrEqual(clock.x);
  expect(Math.abs(title.y + title.height / 2 - (clock.y + clock.height / 2))).toBeLessThan(1.5);
  const face = await box(page, "#tutor > :is(.mascot, .orb):visible");
  expect(face.y).toBeGreaterThanOrEqual(bottom(title));
  await expect(page.locator(".tutor-landscape")).toHaveCSS("pointer-events", "none");
  await expect(page.locator("#end")).toBeHidden();
  // The box to type to Aule is at the foot of the conversation's card, inside it, on the bar's row
  // and as tall as the bar; the arrow that sends is in it, at its end.
  const [typed, send] = await Promise.all(["#type", "#type-send"].map((selector) => box(page, selector)));
  expect(bottom(typed)).toBeGreaterThan(bottom(chat) - 20);
  expect(bottom(typed)).toBeLessThan(bottom(chat));
  expect(typed.x).toBeGreaterThan(chat.x);
  expect(right(typed)).toBeLessThan(right(chat));
  expect(Math.abs(typed.y - talk.y)).toBeLessThan(1);
  expect(Math.abs(typed.height - talk.height)).toBeLessThan(1);
  expect([send.width, send.height]).toEqual([40, 40]);
  expect(send.x).toBeGreaterThan(typed.x + typed.width / 2);
  expect(right(send)).toBeLessThan(right(typed));
  expect(Math.abs(send.y + send.height / 2 - (typed.y + typed.height / 2))).toBeLessThan(1.5);
  // The whole screen, and no more.
  const page_ = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth, tall: document.documentElement.scrollHeight }));
  expect(page_.wide).toBeLessThanOrEqual(1280);
  expect(page_.tall).toBeLessThanOrEqual(800);
});

test("on a 375 px phone Aule's card, the board, the conversation and the bar to talk stack, with nothing wider than the screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSession(page);
  const [card, board, stage, chat, talk, typed, tab] = await Promise.all(
    ["#avatar-card", "#whiteboard", "#stage", ".session-chat", "#talk", "#type", "#tools-tab"].map((selector) => box(page, selector)),
  );
  expect(bottom(card)).toBeLessThanOrEqual(board.y);
  expect(bottom(board)).toBeLessThanOrEqual(chat.y);
  expect(bottom(chat)).toBeLessThanOrEqual(talk.y);
  // The board has the screen's width, less the page's edge, the frame and its fillet, at 800 × 480's shape.
  expect(stage.width).toBeGreaterThanOrEqual(375 - 34 - 1);
  expect(stage.height).toBeGreaterThanOrEqual(Math.floor((375 - 34) * 0.6));
  // The box to type in is at the foot of the conversation, over the bar; the bar is 64 px, on the
  // first screen; and the tab is a finger's height where a finger is the pointer.
  expect(bottom(typed)).toBeLessThanOrEqual(bottom(chat));
  expect(bottom(typed)).toBeLessThanOrEqual(talk.y);
  expect(talk.height).toBe(64);
  expect(talk.width).toBeGreaterThanOrEqual(300);
  expect(right(talk)).toBeLessThanOrEqual(375);
  expect(bottom(talk)).toBeLessThanOrEqual(812);
  expect(tab.height).toBe((await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) ? 44 : 34);
  expect(bottom(tab)).toBeLessThanOrEqual(chat.y);
  // Even on a phone, a talk tip floats on the board without taking a row from the chat.
  const tip = page.locator("#talk-coach");
  await tip.evaluate((line) => { line.textContent = "Déjalo pulsado mientras hablas."; });
  const hint = await box(page, "#talk-coach");
  expect(Math.round(hint.y - board.y)).toBe(12);
  expect(hint.x).toBeGreaterThanOrEqual(board.x + 15);
  expect(right(hint)).toBeLessThanOrEqual(right(board) - 15);
  expect(await box(page, ".session-chat")).toEqual(chat);
  expect(await box(page, "#talk")).toEqual(talk);
  // «Terminar» is not on the screen: «Salir», among the tools, presses it.
  await expect(page.locator("#end")).toBeHidden();
  // Regression: #587, Aule's latest line started a pixel under «Terminar», which was drawn over
  // the row above it, and read as crowded. The line is beside Aule's face now (D85): under the
  // state while it is written in words, short of the clock, and inside the card.
  await page.evaluate(() => {
    (document.getElementById("tutor-line") as HTMLElement).textContent = "Pinté tres de las ocho partes. ¿Qué fracción del círculo está pintada?";
    (document.getElementById("avatar-card") as HTMLElement).setAttribute("data-said", "");
  });
  const [line, clock, chip] = await Promise.all(["#tutor-line", "#clock", "#tutor-state"].map((selector) => box(page, selector)));
  expect(right(line)).toBeLessThanOrEqual(clock.x);
  expect(line.y).toBeGreaterThanOrEqual(bottom(chip));
  const landscape = await box(page, ".tutor-landscape");
  expect(right(landscape)).toBeLessThanOrEqual(Math.min(line.x, chip.x));
  expect(landscape.y).toBeGreaterThanOrEqual(card.y);
  expect(bottom(landscape)).toBeLessThanOrEqual(bottom(await box(page, "#avatar-card")));
  expect(right(chip)).toBeLessThanOrEqual(clock.x);
  expect(right(clock)).toBeLessThanOrEqual(right(card));
  expect(bottom(line)).toBeLessThanOrEqual(bottom(await box(page, "#avatar-card")));
  const widths = await page.evaluate(() => {
    const surface = document.querySelector(".work") as HTMLElement;
    return { page: document.documentElement.scrollWidth, surface: surface.scrollWidth - surface.clientWidth };
  });
  expect(widths.page).toBeLessThanOrEqual(375);
  expect(widths.surface).toBeLessThanOrEqual(0);
});

// A temporary patch (app.ts, refreshBoard): "Actualizar pizarra" hangs from the board's frame at its
// left, as the tab hangs in its middle, and covers nothing at any size a session is used at.
test("Actualizar pizarra hangs under the board's left corner, clear of the tab, the surface, the bar and the conversation", async ({ page }) => {
  await openSession(page);
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const apart = (a: Box, b: Box) => right(a) <= b.x + 0.5 || right(b) <= a.x + 0.5 || bottom(a) <= b.y + 0.5 || bottom(b) <= a.y + 0.5;
  const sizes = [[320, 568, false], [360, 584, false], [375, 553, false], [740, 360, false], [768, 1024, true], [1024, 768, true], [1280, 800, true], [1440, 900, true]] as const;
  for (const [width, height, worded] of sizes) {
    const name = `${width} × ${height}`;
    await page.setViewportSize({ width, height });
    const [board, surface, reload, tab, talk, chat, card] = await Promise.all(
      ["#whiteboard", ".work", "#board-reload", "#tools-tab", "#talk", ".session-chat", "#avatar-card"].map((selector) => box(page, selector)),
    );
    // In the frame's left corner, hanging from its bottom edge beside the tab and as tall.
    expect(reload.x, name).toBeGreaterThanOrEqual(board.x);
    expect(reload.x - board.x, name).toBeLessThanOrEqual(8);
    expect(Math.abs(reload.y - tab.y), name).toBeLessThan(1);
    expect(Math.abs(reload.height - tab.height), name).toBeLessThan(1);
    // Clear of the tab by 8 px at the least, and of the surface, the bar, the conversation and Aule's card.
    expect(right(reload) + 8, name).toBeLessThanOrEqual(tab.x);
    for (const [other, what] of [[surface, "the surface"], [talk, "the bar"], [chat, "the conversation"], [card, "Aule's card"]] as const) {
      expect(apart(reload, other), `${name}: ${what}`).toBe(true);
    }
    // A finger's target: 44 px wide, and 44 px tall where a finger is the pointer, as the tab is.
    expect(reload.width, name).toBeGreaterThanOrEqual(44);
    if (coarse) expect(reload.height, name).toBeGreaterThanOrEqual(44);
    const hit = await page.evaluate(() => {
      const { left, top, width: wide, height: tall } = document.getElementById("board-reload")!.getBoundingClientRect();
      return document.elementFromPoint(left + wide / 2, top + tall / 2)?.closest("button")?.id;
    });
    expect(hit, `${name}: nothing over it`).toBe("board-reload");
    // Its words where the board has room for them beside the tab, its icon alone on a phone; named either way.
    await expect(page.locator("#board-reload-label"), name).toBeVisible({ visible: worded });
    await expect(page.locator("#board-reload"), name).toHaveAccessibleName(/^(Actualizar pizarra|Refresh board)$/);
  }
});

test("held, the bar is copper with its level inside it, and the screen's parts are drawn flat", async ({ page }) => {
  await openSession(page);
  const talk = page.locator("#talk");
  await expect(talk).toHaveCSS("background-color", "rgb(20, 20, 20)");
  await page.evaluate(() => document.getElementById("talk")?.setAttribute("aria-pressed", "true"));
  await expect(talk).toHaveCSS("background-color", "rgb(154, 91, 46)");
  const [bar, level] = await Promise.all(["#talk", "#talk .talk-level"].map((selector) => box(page, selector)));
  expect(level.height).toBe(4);
  expect(level.x).toBeGreaterThan(bar.x);
  expect(right(level)).toBeLessThan(right(bar));
  expect(level.y).toBeGreaterThan(bar.y + bar.height / 2);
  expect(bottom(level)).toBeLessThan(bottom(bar));
  // A bar that cannot be pressed is the line's grey.
  await page.evaluate(() => {
    const button = document.getElementById("talk") as HTMLButtonElement;
    button.setAttribute("aria-pressed", "false");
    button.disabled = true;
  });
  await expect(talk).toHaveCSS("background-color", "rgb(201, 195, 180)");
  // No gradient on the board's frame, its surface, its tab, the bar, the two cards or the box to
  // type in and its arrow (FIGMA.md D58); nor on "Actualizar pizarra", in the tab's own grey and
  // without a shadow of its own.
  for (const selector of ["#whiteboard", ".work", "#tools-tab", "#board-reload", "#talk", "#avatar-card", ".session-chat", "#type", "#type-send"]) {
    await expect(page.locator(selector), selector).toHaveCSS("background-image", "none");
  }
  const tabColor = await page.locator("#tools-tab").evaluate((tab) => getComputedStyle(tab).backgroundColor);
  await expect(page.locator("#board-reload")).toHaveCSS("background-color", tabColor);
  await expect(page.locator("#board-reload")).toHaveCSS("box-shadow", "none");
});
