// The session's layout in each browser of playwright.config.ts (AUL-9, FIGMA.md D58): the
// whiteboard first, one wide bar to talk under it, Aule's card and the conversation beside
// them on a wide screen, with the box to type in on the bar's row; on a phone Aule's card, the
// board, the conversation and the bar, in that order; and a bar that turns copper while it is
// held, on a screen drawn flat; and the conversation's answers to tap, tiles in two columns with
// a colour and a shape each, and the one that skips the question, quiet words after them (D82),
// with a picture of each for whoever reviews the look (captures.ts). A session needs a platform and a tutor, so the markup's session
// screen is shown as screens.js would show it, with held turns on; session-screen.spec.ts and
// answer-tiles.spec.ts run a session against a stand-in room, in Chromium.
import { createRequire } from "node:module";

import { expect, test, type Page } from "@playwright/test";

import { capture } from "./captures.ts";
import { radius } from "./corners.ts";

const { words } = createRequire(import.meta.url)("../../web/src/first-steps.ts") as typeof import("../../web/src/first-steps.ts");
const { layoutOf } = createRequire(import.meta.url)("../../web/src/choices.ts") as typeof import("../../web/src/choices.ts");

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
const apart = (one: Box, other: Box) => right(one) <= other.x || right(other) <= one.x || bottom(one) <= other.y || bottom(other) <= one.y;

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
// card's introduction is behind its (i) now (D84), in no paragraph of the card: the scene is as
// tall as without it, and the words show whole under it.
test("the first visit's introduction is behind the card's (i): the scene is no taller, and the talk bar stays in view on short phones", async ({ page }) => {
  await openSession(page);
  const parts = ["#avatar-card", "#whiteboard", "#typed", "#talk"];
  for (const [width, height] of [[320, 568], [375, 553], [375, 667]]) {
    await page.setViewportSize({ width, height });
    await showInfo(page, []);
    const bare = await Promise.all(parts.map((id) => box(page, id)));
    await showInfo(page, FIRST_VISIT);
    const [card, board, typed, talk] = await Promise.all(parts.map((id) => box(page, id)));
    // Nothing moved for the (i): the card, the board, the box to type in and the bar.
    expect(await Promise.all(parts.map((id) => box(page, id)))).toEqual(bare);
    await expect(page.locator("#session-intro")).toHaveText("");
    // It is after the clock, on its row, at the scene's end.
    const [info, clock] = await Promise.all(["#card-info", "#clock"].map((id) => box(page, id)));
    expect([info.width, info.height].map(Math.round)).toEqual([22, 22]);
    expect(info.x).toBeGreaterThanOrEqual(right(clock) + 4);
    expect(Math.abs(info.y + info.height / 2 - (clock.y + clock.height / 2))).toBeLessThan(1.5);
    expect(right(info)).toBeLessThanOrEqual(right(card));
    expect(bottom(info)).toBeLessThanOrEqual(bottom(card));
    expect(card.height).toBeLessThanOrEqual(82);
    expect(bottom(card)).toBeLessThanOrEqual(board.y);
    expect(bottom(typed)).toBeLessThanOrEqual(talk.y);
    expect(bottom(talk)).toBeLessThanOrEqual(height);
    // Its words show under the scene, 8 px from its sides, whole on the screen, clear of the bar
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
    // Placed on the screen, it goes with the card when the page moves under it, as a phone moves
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

/** Aule as setTutorState leaves it for the scene: whether it strolls, and whether the bar to talk is where to answer. */
async function stroll(page: Page, strolls: boolean, turn: boolean): Promise<void> {
  await page.evaluate(([walks, glows]) => {
    document.getElementById("tutor")!.toggleAttribute("data-strolls", walks);
    document.getElementById("talk")!.toggleAttribute("data-turn", glows);
  }, [strolls, turn]);
}

/** Aule's walk put at a moment of it and stopped there. */
const walkAt = (page: Page, share: number) =>
  page.locator(".tutor-walk").evaluate((walk, at) => {
    const [animation] = walk.getAnimations();
    animation.pause();
    animation.currentTime = at * 14_000;
  }, share);

const animationOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((one) => [getComputedStyle(one).animationName, getComputedStyle(one).animationPlayState]);

// The owner, 30 Dec: the strip was crowded with words. The card is a landscape Aule walks in, as a watch's face is.
test("on one column Aule's card is a scene with no words on it: the landscape fills it, Aule walks clear of the clock, and the clock and the (i) are on one row (D90)", async ({ page }, testInfo) => {
  // The first size is the page's from the start: WebKit on a phone keeps its height's media queries when only the height changes.
  await page.setViewportSize({ width: 390, height: 844 });
  await openSession(page);
  await showInfo(page, FIRST_VISIT);
  await showState(page, "listening", "your_turn", words("state_your_turn", "es"));
  await stroll(page, true, true);
  // The character's place, whether or not this browser can draw one.
  await page.evaluate(() => document.getElementById("tutor")!.classList.add("has-mascot"));
  // The clock's digits are the page's own, in the scene's squares.
  expect(await page.evaluate(async () => (await document.fonts.load('16px "Aule Pixel"', "0123456789:+")).length)).toBe(1);
  for (const [width, height, tall, side] of [[390, 844, 96, 90], [375, 667, 82, 76], [360, 640, 82, 76], [375, 553, 70, 66], [320, 568, 70, 66], [768, 1024, 128, 120], [740, 360, 70, 66]] as const) {
    const name = `${width} × ${height}`;
    await page.setViewportSize({ width, height });
    await expect.poll(async () => Math.round((await box(page, "#avatar-card")).height), { message: name }).toBe(tall);
    const [card, scene, clock, info] = await Promise.all(["#avatar-card", ".tutor-landscape", "#clock", "#card-info"].map((id) => box(page, id)));
    // From side to side inside the card's line, and past its top and its foot: no ground of the card's own shows.
    expect(scene.x - card.x, name).toBeLessThanOrEqual(1.5);
    expect(right(card) - right(scene), name).toBeLessThanOrEqual(1.5);
    expect(scene.y, name).toBeLessThanOrEqual(card.y);
    expect(bottom(scene), name).toBeGreaterThanOrEqual(bottom(card));
    // Neither the title nor the state is on it: each is one px, cut, and a screen reader has it.
    for (const said of ["#session-title", "#tutor-state"]) {
      const one = await box(page, said);
      expect([one.width, one.height].map(Math.round), `${name}: ${said}`).toEqual([1, 1]);
      await expect(page.locator(said), `${name}: ${said}`).toHaveCSS("clip", "rect(0px, 0px, 0px, 0px)");
    }
    // The clock, 14 px tall at the least, and the (i) after it, their middles on one line.
    await expect(page.locator("#clock"), name).toHaveCSS("font-size", "16px");
    expect(Math.abs(info.y + info.height / 2 - (clock.y + clock.height / 2)), name).toBeLessThan(1.5);
    expect(info.x, name).toBeGreaterThanOrEqual(right(clock) + 4);
    expect(right(info), name).toBeLessThanOrEqual(right(card) - 8);
    const pause = await box(page, "#tutor [data-scenery-control] button");
    expect([pause.width, pause.height], name).toEqual([44, 44]);
    expect(pause.y >= bottom(clock) || right(pause) <= clock.x, name).toBe(true);
    // The (i) is 44 px under a finger, all of it inside the scene (whose corner is round).
    const answers = await page.evaluate(({ x, y }) =>
      [[-20, 0], [20, 0], [0, -20], [0, 20], [-20, 20], [20, 20]].map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest("#card-info") != null),
    { x: info.x + 11, y: info.y + 11 });
    expect(answers, name).toEqual([true, true, true, true, true, true]);
    // Aule fills the scene's height, and at each end of its walk it is inside the card, clear of the clock.
    const places = [];
    for (const share of [0, 0.48]) {
      await walkAt(page, share);
      const face = await box(page, ".tutor-walk > .mascot");
      expect(Math.round(face.width), name).toBe(side);
      expect(face.x, name).toBeGreaterThanOrEqual(card.x);
      expect(face.y, name).toBeGreaterThanOrEqual(card.y - 4);
      expect(bottom(face), name).toBeLessThanOrEqual(bottom(card));
      expect(right(face), name).toBeLessThanOrEqual(clock.x - 8);
      places.push(face.x);
    }
    expect(places[1] - places[0], `${name}: it walks`).toBeGreaterThan(60);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
    await walkAt(page, 0.2);
    await capture(page, testInfo, `session-scene-${width}x${height}`);
  }
});

test("on the scene Aule strolls on the student's turn and while it thinks, stands otherwise, and the bar to talk glows on their turn (D90)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSession(page);
  const dots = page.locator(".thinking-dots");
  for (const [state, cue, strolls, turn] of [["listening", "your_turn", true, true], ["listening", "listening", false, false], ["thinking", "thinking", true, false], ["speaking", "speaking", false, false]] as const) {
    await showState(page, state, cue, words(`state_${cue}`, "es"));
    await stroll(page, strolls, turn);
    expect(await animationOf(page, ".tutor-walk"), cue).toEqual(["tutor-stroll", strolls ? "running" : "paused"]);
    expect((await animationOf(page, ".tutor-walk > .mascot"))[0], cue).toBe(strolls ? "tutor-turn, tutor-step" : "tutor-turn");
    expect((await animationOf(page, "#talk"))[0], cue).toBe(turn ? "turn-glow" : "none");
    // What it thinks is three dots by its head, and only then.
    await expect(dots, cue).toBeVisible({ visible: state === "thinking" });
    // The words of the state are a status all the same.
    await expect(page.locator("#avatar-card").getByRole("status").filter({ hasText: words(`state_${cue}`, "es") }), cue).toHaveCount(1);
  }
  // Held, the bar has its own copper and no glow.
  await stroll(page, false, true);
  await page.evaluate(() => document.getElementById("talk")!.setAttribute("aria-pressed", "true"));
  expect((await animationOf(page, "#talk"))[0]).toBe("none");
  await page.evaluate(() => document.getElementById("talk")!.setAttribute("aria-pressed", "false"));
  // For who asks for less motion Aule stands, and the bar's glow is a ring that stays.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stroll(page, true, true);
  for (const still of [".tutor-walk", ".tutor-walk > .mascot", "#talk"]) expect((await animationOf(page, still))[0], still).toBe("none");
  await expect(page.locator("#talk")).not.toHaveCSS("box-shadow", "none");
});

test("on the scene, that Aule is not here is written on it only when there is no bar to talk to say it, and that it did not arrive, under it (D90)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openSession(page);
  const state = page.locator("#tutor-state"), card = await box(page, "#avatar-card");
  for (const away of ["waiting", "initializing", "reconnecting", "left"]) {
    await showState(page, away, away, words(`state_${away}`, "es"));
    await page.evaluate(() => document.querySelector("main")!.classList.add("push-to-talk"));
    expect(Math.round((await box(page, "#tutor-state")).width), away).toBe(1);
    await page.evaluate(() => document.querySelector("main")!.classList.remove("push-to-talk"));
    const chip = await box(page, "#tutor-state"), clock = await box(page, "#clock");
    expect(chip.width, away).toBeGreaterThan(80);
    expect(chip.x, away).toBeGreaterThanOrEqual(card.x);
    expect(right(chip), away).toBeLessThanOrEqual(right(card));
    expect(chip.y, away).toBeGreaterThanOrEqual(bottom(clock));
    expect(bottom(chip), away).toBeLessThanOrEqual(bottom(card));
    expect(parseFloat(await state.evaluate((one) => getComputedStyle(one).fontSize)), away).toBeGreaterThanOrEqual(14);
    expect((await box(page, "#avatar-card")).height, away).toBe(card.height);
  }
  await showState(page, "missing", "", "");
  await page.evaluate(() => {
    document.getElementById("avatar-card")!.setAttribute("data-late", "");
    document.getElementById("session-title")!.textContent = "Aule no pudo llegar";
    document.getElementById("session-intro")!.textContent = "No es tu culpa.";
    for (const [id, hidden] of [["retry-session", false], ["clock", true]] as const) document.getElementById(id)!.hidden = hidden;
  });
  const [late, title, line, retry, board] = await Promise.all(["#avatar-card", "#session-title", "#session-intro", "#retry-session", "#whiteboard"].map((id) => box(page, id)));
  const foot = late.y + card.height;
  expect(title.y).toBeGreaterThanOrEqual(foot - 2);
  expect(line.y).toBeGreaterThanOrEqual(bottom(title) - 0.5);
  expect(retry.y).toBeGreaterThanOrEqual(bottom(line) - 0.5);
  expect(bottom(retry)).toBeLessThanOrEqual(bottom(late));
  expect(bottom(late)).toBeLessThanOrEqual(board.y);
  for (const one of [title, line, retry]) expect(one.x - late.x).toBeLessThan(16);
});

test("on two columns, that Aule listens, thinks or talks is a badge with no words to see, which a screen reader still has (D85)", async ({ page, isMobile }) => {
  test.skip(isMobile === true, "on a phone the card is a scene");
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSession(page);
  // A state written in words first, to compare with: where its bubble is, and how tall the card is with it.
  await showState(page, "reconnecting", "reconnecting", words("state_reconnecting", "es"));
  const [worded, bubble] = await Promise.all(["#avatar-card", "#tutor-state"].map((id) => box(page, id)));
  for (const state of ["listening", "thinking", "speaking"]) {
    const said = words(`state_${state}`, "es");
    await showState(page, state, state, said);
    await stroll(page, state === "thinking", false);
    const [card, badge] = await Promise.all(["#avatar-card", "#tutor-state"].map((id) => box(page, id)));
    // A round with the icon alone: the words start past its edge, which cuts them.
    expect([badge.width, badge.height].map(Math.round), state).toEqual([36, 36]);
    expect(await stateWords(page), state).toEqual({ inside: false, past: true, cuts: "hidden" });
    await expect(page.locator("#tutor-state")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(page.locator("#tutor-state")).toHaveCSS("border-top-left-radius", "50%");
    // They are still the element's, and nothing takes it from a screen reader: a status that says them.
    await expect(page.locator("#tutor-state"), state).toHaveText(said);
    await expect(page.locator("#tutor-state"), state).toBeVisible();
    await expect(page.locator("#avatar-card").getByRole("status").filter({ hasText: said }), state).toHaveCount(1);
    expect(await page.locator("#tutor").ariaSnapshot(), state).toContain(said);
    // Under Aule's face, in the middle of the place the bubble has.
    expect(Math.abs(badge.x + badge.width / 2 - (bubble.x + bubble.width / 2)), state).toBeLessThan(1.5);
    expect(Math.abs(badge.y + badge.height / 2 - (bubble.y + bubble.height / 2)), state).toBeLessThan(1.5);
    // The card is as tall as with a state written in words: nothing moves as the state changes.
    expect(Math.abs(card.height - worded.height), state).toBeLessThan(0.5);
    // The scene's walk and its dots are of one column: here Aule stands in the middle.
    expect((await animationOf(page, "#tutor .mascot"))[0], state).toBe("none");
    await expect(page.locator(".thinking-dots"), state).toBeHidden();
  }
});

test("on two columns every other state keeps its words in sight, and the card is no taller for it (D85)", async ({ page, isMobile }) => {
  test.skip(isMobile === true, "on a phone the card is a scene");
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSession(page);
  // The tutor's state, the cue under its face and its words. Two of these fade by themselves, so
  // each comes after one that does not.
  const CUES = [
    ["waiting", "waiting", words("state_waiting", "es")],
    ["listening", "your_turn", words("state_your_turn", "es")],
    ["initializing", "initializing", words("state_initializing", "es")],
    ["listening", "ready_to_read", words("state_ready_to_read", "es")],
    ["reconnecting", "reconnecting", words("state_reconnecting", "es")],
    ["listening", "started", "La sesión empezó."],
    ["left", "left", words("state_left", "es")],
    ["listening", "teacher_back", words("teacher_back", "es")],
  ];
  await showState(page, "speaking", "speaking", words("state_speaking", "es"));
  const badge = await box(page, "#avatar-card");
  for (const [state, cue, said] of CUES) {
    expect(said, cue).not.toBe("");
    await showState(page, state, cue, said);
    await expect(page.locator("#tutor-state"), cue).toBeVisible();
    await expect(page.locator("#tutor-state"), cue).toHaveCSS("opacity", "1");
    const shown = await stateWords(page);
    expect([shown.inside, shown.past, shown.cuts], cue).toEqual([true, false, "visible"]);
    const [card, chip] = await Promise.all(["#avatar-card", "#tutor-state"].map((id) => box(page, id)));
    expect(chip.x, cue).toBeGreaterThanOrEqual(card.x);
    expect(right(chip), cue).toBeLessThanOrEqual(right(card));
    expect(chip.y, cue).toBeGreaterThanOrEqual(card.y);
    expect(bottom(chip), cue).toBeLessThanOrEqual(bottom(card));
    expect(parseFloat(await page.locator("#tutor-state").evaluate((one) => getComputedStyle(one).fontSize)), cue).toBeGreaterThanOrEqual(14);
    // The card is as tall as with the badge.
    expect(Math.abs(card.height - badge.height), cue).toBeLessThan(0.5);
  }
});

test("on a wide screen the (i) is after the card's title, on its row, and its words show under it inside the card's sides", async ({ page, isMobile }) => {
  test.skip(isMobile === true, "on a phone the card is a scene");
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

// The owner, 30 Dec: the laptop kept a white pill with an icon, and "19:08" read as "1 9:08" at every size.
test("the clock's digits are as wide as each other, with the 1 in the middle of its own room (D100)", async ({ page }) => {
  await openSession(page);
  // What each digit inks, column by column, at 10 px a square: a browser draws a glyph from its left bearing, not from where it was drawn.
  const digits = await page.evaluate(async () => {
    await document.fonts.load('80px "Aule Pixel"', "0123456789");
    const pen = Object.assign(document.createElement("canvas"), { width: 60, height: 80 }).getContext("2d")!;
    pen.font = '80px "Aule Pixel"';
    return [..."0123456789"].map((digit) => {
      pen.clearRect(0, 0, 60, 80);
      pen.fillText(digit, 0, 70);
      const { data } = pen.getImageData(0, 0, 60, 80);
      const inked = [...Array(60).keys()].filter((x) => [...Array(80).keys()].some((y) => data[(y * 60 + x) * 4 + 3] > 127));
      return [Math.round(pen.measureText(digit).width), inked[0], inked.at(-1)! + 1];
    });
  });
  expect(digits).toEqual([..."0123456789"].map((digit) => (digit === "1" ? [60, 10, 40] : [60, 0, 50])));
});

test("on a wide screen the clock is the scene's own, straight on the sky by day and by night, clear of the title and the (i); a docent's card keeps its own (D100)", async ({ page, isMobile }, info) => {
  test.skip(isMobile === true, "on a phone the card is a scene, measured above");
  await openSession(page);
  const card = page.locator("#avatar-card"), clock = page.locator("#clock");
  // The character's place, whether or not this browser can draw one.
  await page.evaluate(() => document.getElementById("tutor")!.classList.add("has-mascot"));
  const drawn = () => clock.evaluate((one) => {
    const { fontSize, fontFamily, color, backgroundColor, textShadow } = getComputedStyle(one);
    return { fontSize, pixel: fontFamily.includes("Aule Pixel"), color, backgroundColor, halo: textShadow.match(/rgb\([^)]*\)/)?.[0], icon: getComputedStyle(one, "::before").display !== "none" };
  });
  const sky = { fontSize: "24px", pixel: true, backgroundColor: NOTHING, icon: false };
  for (const [width, height] of [[901, 700], [1024, 768], [1366, 768], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    // The longest there is: a first run's title, on two lines on the narrowest cards, with the (i) and the optional minutes' "+".
    for (const [title, left, words_] of [["La sesión empezó.", "19:08", []], [words("intro_title", "es"), "+14:59", FIRST_VISIT]] as const) {
      const name = `${width} × ${height}: ${title} ${left}`;
      await page.evaluate(([said, time]) => {
        document.getElementById("session-title")!.textContent = said;
        document.getElementById("clock")!.textContent = time;
      }, [title, left]);
      await showInfo(page, words_);
      const [whole, said, time] = await Promise.all(["#avatar-card", "#session-title", "#clock"].map((id) => box(page, id)));
      // One row of digits, 24 px tall: a square is 3 px, and so is the outline, which touches nothing.
      expect(Math.round(time.height), name).toBe(24);
      expect(right(time) + 3, name).toBeLessThanOrEqual(right(whole));
      const before = words_.length ? await box(page, "#card-info") : said;
      expect(right(before) + 3, name).toBeLessThanOrEqual(time.x);
      expect(Math.abs(said.y + said.height / 2 - (time.y + time.height / 2)), name).toBeLessThan(1.5);
      // The scenery's pause (D90) is under the clock and its outline, and on nothing else of the card's.
      const pause = await box(page, "#tutor [data-scenery-control] button");
      expect([pause.width, pause.height], name).toEqual([44, 44]);
      expect(pause.y, name).toBeGreaterThanOrEqual(bottom(time) + 3);
      expect(right(pause), name).toBeLessThanOrEqual(right(whole));
      for (const part of ["#session-title", ".tutor-walk > .mascot", "#tutor-state", ...(words_.length ? ["#card-info"] : [])]) {
        expect(apart(pause, await box(page, part)), `${name}: the pause and ${part}`).toBe(true);
      }
      expect(await drawn(), name).toEqual({ ...sky, color: "rgb(23, 58, 68)", halo: "rgb(255, 255, 255)" });
      await capture(card, info, `clock-${width}-${words_.length ? "first-run" : "day"}`);
    }
    await card.evaluate((one) => one.setAttribute("data-landscape", "night"));
    expect(await drawn(), `${width}: night`).toEqual({ ...sky, color: "rgb(255, 255, 255)", halo: "rgb(43, 47, 90)" });
    await capture(card, info, `clock-${width}-night`);
    await card.evaluate((one) => one.removeAttribute("data-landscape"));
  }
  await capture(page, info, "clock-and-frame-1440");
  // With a docent in, the card is theirs and as it was: a small pill with its icon.
  await card.evaluate((one) => one.setAttribute("data-teacher", "active"));
  expect(await drawn()).toEqual({ fontSize: "14px", pixel: false, color: "rgb(41, 70, 91)", backgroundColor: "rgba(255, 255, 255, 0.72)", halo: undefined, icon: true });
});

test("one landscape at a time fills the same space behind Aule", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openSession(page);
  const card = page.locator("#avatar-card");
  const before = await card.boundingBox();
  for (const name of ["dawn", "forest", "river", "night", "mountains"]) {
    await card.evaluate((element, scene) => {
      if (scene === "mountains") element.removeAttribute("data-landscape");
      else element.setAttribute("data-landscape", scene);
    }, name);
    const visible = card.locator(".tutor-landscape > g:visible");
    await expect(visible).toHaveClass(`tutor-${name}`);
    expect(await visible.evaluate(g => g.getAnimations({ subtree: true }).length), name).toBeGreaterThan(0);
    expect(await card.boundingBox()).toEqual(before);
  }
  // A wide strip used to crop the birds out of the picture, even while they were moving.
  await card.evaluate(element => element.setAttribute("data-landscape", "dawn"));
  for (const [width, height] of [[540, 660], [900, 640], [740, 360]]) {
    await page.setViewportSize({ width, height });
    await expect(card.locator(".tutor-dawn .scenery-flock")).toBeInViewport();
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await card.locator(".tutor-landscape").evaluate(svg => svg.getAnimations({ subtree: true }).length)).toBe(0);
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
  // The board's frame is 5 px round its surface (D100), and under it the foot where its tabs stand (D91).
  expect([surface.x - board.x, surface.y - board.y, right(board) - right(surface), bottom(board) - bottom(surface)].map(Math.round)).toEqual([5, 5, 5, 30]);
  // One bar, as wide as the board and under it. The tab stands on the frame's bottom edge, inside the
  // board and under what it holds, in its middle.
  expect(talk.y).toBeGreaterThanOrEqual(bottom(board));
  expect(Math.abs(talk.x - board.x)).toBeLessThan(2);
  expect(Math.abs(talk.width - board.width)).toBeLessThan(2);
  expect(talk.height).toBe(56);
  expect(Math.abs(bottom(tab) - bottom(board))).toBeLessThan(0.5);
  expect(tab.y).toBeGreaterThanOrEqual(bottom(surface) - 0.5);
  expect(tab.height).toBe(30);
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
  const face = await box(page, "#tutor .tutor-walk > :is(.mascot, .orb):visible");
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
  expect(stage.width).toBeGreaterThanOrEqual(375 - 30 - 1);
  expect(stage.height).toBeGreaterThanOrEqual(Math.floor((375 - 30) * 0.6));
  // The box to type in is at the foot of the conversation, over the bar; the bar is 64 px, on the
  // first screen; and the tab is taller where a finger is the pointer.
  expect(bottom(typed)).toBeLessThanOrEqual(bottom(chat));
  expect(bottom(typed)).toBeLessThanOrEqual(talk.y);
  expect(talk.height).toBe(64);
  expect(talk.width).toBeGreaterThanOrEqual(300);
  expect(right(talk)).toBeLessThanOrEqual(375);
  expect(bottom(talk)).toBeLessThanOrEqual(812);
  expect(tab.height).toBe((await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) ? 38 : 30);
  expect(Math.abs(bottom(tab) - bottom(board))).toBeLessThan(0.5);
  expect(tab.y).toBeGreaterThanOrEqual(bottom(stage) - 0.5);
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
  const widths = await page.evaluate(() => {
    const surface = document.querySelector(".work") as HTMLElement;
    return { page: document.documentElement.scrollWidth, surface: surface.scrollWidth - surface.clientWidth };
  });
  expect(widths.page).toBeLessThanOrEqual(375);
  expect(widths.surface).toBeLessThanOrEqual(0);
});

// "Actualizar pizarra" (app.ts, refreshBoard) stands in the board's left corner, as the tab stands in
// its middle (D91), covers nothing at any size a session is used at, and nothing covers it.
test("Actualizar pizarra stands in the board's left corner, clear of the tab, the surface, the bar and the conversation", async ({ page }) => {
  await openSession(page);
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const apart = (a: Box, b: Box) => right(a) <= b.x + 0.5 || right(b) <= a.x + 0.5 || bottom(a) <= b.y + 0.5 || bottom(b) <= a.y + 0.5;
  const sizes = [[320, 568, false], [360, 584, false], [375, 553, false], [390, 664, false], [740, 360, false], [768, 1024, true], [820, 1180, true], [1024, 768, true], [1280, 800, true], [1440, 900, true]] as const;
  // Each tap that reaches it, as the page's own script would hear it.
  await page.evaluate(() => {
    document.getElementById("board-reload")!.addEventListener("click", ({ currentTarget }) => {
      const button = currentTarget as HTMLElement;
      button.dataset.taps = String(Number(button.dataset.taps ?? 0) + 1);
    });
  });
  for (const [at, [width, height, worded]] of sizes.entries()) {
    const name = `${width} × ${height}`;
    await page.setViewportSize({ width, height });
    const [board, surface, reload, tab, talk, chat, card] = await Promise.all(
      ["#whiteboard", ".work", "#board-reload", "#tools-tab", "#talk", ".session-chat", "#avatar-card"].map((selector) => box(page, selector)),
    );
    // In the frame's left corner, on its bottom edge inside it, beside the tab and as tall.
    expect(Math.abs(bottom(reload) - bottom(board)), name).toBeLessThan(0.5);
    expect(reload.x, name).toBeGreaterThanOrEqual(board.x);
    expect(reload.x - board.x, name).toBeLessThanOrEqual(8);
    expect(Math.abs(reload.y - tab.y), name).toBeLessThan(1);
    expect(Math.abs(reload.height - tab.height), name).toBeLessThan(1);
    // Clear of the tab by 8 px at the least, and of the surface, the bar, the conversation and Aule's card.
    expect(right(reload) + 8, name).toBeLessThanOrEqual(tab.x);
    for (const [other, what] of [[surface, "the surface"], [talk, "the bar"], [chat, "the conversation"], [card, "Aule's card"]] as const) {
      expect(apart(reload, other), `${name}: ${what}`).toBe(true);
    }
    // A finger's target: 44 px wide, and 44 px tall where a finger is the pointer, as the tab's is: the
    // last of them under the frame, where nothing else is pressed.
    expect(reload.width, name).toBeGreaterThanOrEqual(44);
    if (coarse) {
      for (const [id, { x, y, width: wide }] of [["board-reload", reload], ["tools-tab", tab]] as const) {
        expect(await page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest("button")?.id, [x + wide / 2, y + 43.5]), `${name}: ${id}`).toBe(id);
      }
    }
    const hit = await page.evaluate(() => {
      const { left, top, width: wide, height: tall } = document.getElementById("board-reload")!.getBoundingClientRect();
      return document.elementFromPoint(left + wide / 2, top + tall / 2)?.closest("button")?.id;
    });
    expect(hit, `${name}: nothing over it`).toBe("board-reload");
    // All of what shows is the button's, a corner too, and a real tap or press reaches it.
    const corners = await page.evaluate(([x, y, wide, tall]) => [[x + 8, y + 4], [x + wide - 4, y + 14], [x + 14, y + tall - 6], [x + wide - 4, y + tall - 4]]
      .map(([left, top]) => document.elementFromPoint(left, top)?.closest("button")?.id), [reload.x, reload.y, reload.width, reload.height]);
    expect(corners, `${name}: its corners`).toEqual(Array(4).fill("board-reload"));
    if (coarse) await page.locator("#board-reload").tap();
    else await page.locator("#board-reload").click();
    await expect(page.locator("#board-reload"), `${name}: a tap`).toHaveAttribute("data-taps", String(at + 1));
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

// ---- The conversation's answers to tap (FIGMA.md D82) -------------------------------------------

// The page's four colours by place (Theme.module.css), and a stroke of each place's own shape.
const PLACES = [
  { fill: "rgb(233, 173, 109)", tint: "rgb(255, 240, 218)", edge: "rgb(196, 135, 63)", shape: "%3Ccircle" },
  { fill: "rgb(148, 189, 225)", tint: "rgb(232, 242, 252)", edge: "rgb(99, 148, 194)", shape: "19.5h-17z" },
  { fill: "rgb(153, 190, 142)", tint: "rgb(234, 243, 227)", edge: "rgb(111, 154, 99)", shape: "%3Crect" },
  { fill: "rgb(228, 161, 176)", tint: "rgb(252, 235, 236)", edge: "rgb(198, 122, 140)", shape: "14.59" },
];
const INK = "rgb(72, 46, 37)";
const CHECK = "16.17L4.83";
// The same cut out of a round, on a tile (Ink.module.css).
const ROUND = "14.17l7.59";

const QUIET = "rgb(107, 107, 107)";
const NOTHING = "rgba(0, 0, 0, 0)";

/**
 * Answers to tap under a line of Aule's, as choices.ts builds them (choicesItem): the item, its
 * group with what `layoutOf` reckons of the answers' words, and a button for each. `skip` is the
 * place of the option that skips the question: it comes after the answers, in their group when
 * they are odd in number and under it when they are even. `chosen` is the place of the one that
 * was tapped, once the answer is on its way: the rest cannot be pressed.
 */
async function offer(page: Page, options: string[], { chosen, skip }: { chosen?: number; skip?: number } = {}): Promise<void> {
  const layout = layoutOf(options.filter((_, place) => place !== skip));
  await page.evaluate(async ({ options, layout, chosen, skip }) => {
    const list = document.getElementById("transcript") as HTMLElement;
    const line = document.createElement("li");
    line.dataset.who = "tutor";
    line.dataset.name = "Aule";
    line.textContent = "Elige una.";
    const item = document.createElement("li");
    item.className = "choices";
    const group = document.createElement("div");
    group.className = "choices-options";
    group.setAttribute("role", "group");
    group.style.setProperty("--tile-word", String(layout.word));
    group.toggleAttribute("data-long", layout.long);
    const buttons = options.map((option, place) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = place === skip ? "choice-option choice-skip" : "choice-option";
      button.textContent = option;
      if (chosen !== undefined) {
        button.disabled = true;
        button.setAttribute("aria-pressed", String(place === chosen));
      }
      return button;
    });
    const answers = buttons.filter((_, place) => place !== skip);
    group.append(...answers);
    item.append(group);
    if (skip !== undefined) (answers.length % 2 === 1 ? group : item).append(buttons[skip]);
    list.replaceChildren(line, item);
    // The words in the page's own font, and the newest item in sight, as app.ts leaves it.
    await Promise.all([document.fonts.load('600 17px "Source Serif 4"'), document.fonts.load('600 16px "Source Serif 4"')]);
    list.scrollTop = list.scrollHeight;
  }, { options, layout, chosen, skip });
}

type Tile = {
  x: number; y: number; width: number; height: number;
  fill: string; ink: string; shadow: string; moved: string; size: number; weight: string; radius: string; line: number; pad: number;
  shape: { size: number; ink: string; drawn: string };
  lines: number; spills: boolean;
};

/** Each answer as it is drawn: its box, its colours, its shape and how its words fit. */
const tilesOf = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("#transcript .choice-option:not(.choice-skip)")].map((button): Tile => {
  const style = getComputedStyle(button);
  const before = getComputedStyle(button, "::before");
  const { x, y, width, height } = button.getBoundingClientRect();
  const words = document.createRange();
  words.selectNodeContents(button);
  const rows = [...words.getClientRects()];
  return {
    x, y, width, height,
    fill: style.backgroundColor, ink: style.color, shadow: style.boxShadow, moved: style.transform,
    size: parseFloat(style.fontSize), weight: style.fontWeight, radius: style.borderTopLeftRadius, line: parseFloat(style.borderTopWidth), pad: parseFloat(style.paddingLeft),
    shape: { size: parseFloat(before.width), ink: before.backgroundColor, drawn: before.getPropertyValue("-webkit-mask-image") || before.getPropertyValue("mask-image") },
    // The lines its words take, and whether any runs out of the tile.
    lines: new Set(rows.map((row) => Math.round(row.top))).size,
    spills: button.scrollWidth > button.clientWidth + 1 || rows.some((row) => row.left < x - 0.5 || row.right > x + width + 0.5),
  };
}));

/** The option that skips the question, as it is drawn: its box, its words and what is before them. */
const skipOf = (page: Page) => page.evaluate(() => {
  const button = document.querySelector<HTMLButtonElement>("#transcript .choice-skip") as HTMLButtonElement;
  const style = getComputedStyle(button);
  const before = getComputedStyle(button, "::before");
  const { x, y, width, height } = button.getBoundingClientRect();
  const words = document.createRange();
  words.selectNodeContents(button);
  const rows = [...words.getClientRects()];
  return {
    x, y, width, height,
    fill: style.backgroundColor, ink: style.color, shadow: style.boxShadow, moved: style.transform,
    size: parseFloat(style.fontSize), weight: style.fontWeight, line: parseFloat(style.borderTopWidth), under: style.textDecorationLine,
    // What stands before its words: nothing, or the check once it is the one chosen.
    before: before.content, drawn: before.getPropertyValue("-webkit-mask-image") || before.getPropertyValue("mask-image"),
    // How far the middle of its words is from its own middle, and whether any runs out of it.
    off: (Math.min(...rows.map((row) => row.left)) + Math.max(...rows.map((row) => row.right))) / 2 - (x + width / 2),
    lines: new Set(rows.map((row) => Math.round(row.top))).size,
    spills: button.scrollWidth > button.clientWidth + 1 || rows.some((row) => row.left < x - 0.5 || row.right > x + width + 0.5),
  };
});

/** The room the conversation's column gives its answers, and what is on the screen with them. */
const columnOf = (page: Page) => page.evaluate(() => {
  const list = document.getElementById("transcript") as HTMLElement;
  const style = getComputedStyle(list);
  const inner = list.getBoundingClientRect();
  const item = (list.querySelector("li.choices") as HTMLElement).getBoundingClientRect();
  return {
    left: inner.left + parseFloat(style.paddingLeft), width: list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    item: { left: item.left, width: item.width },
    spill: list.scrollWidth - list.clientWidth, page: document.documentElement.scrollWidth,
    typed: (document.getElementById("type") as HTMLElement).getBoundingClientRect().bottom,
    talk: (document.getElementById("talk") as HTMLElement).getBoundingClientRect().bottom,
  };
});

const near = (a: number, b: number) => Math.abs(a - b) <= 0.6;
const columns = (tiles: Tile[]) => new Set(tiles.map((tile) => Math.round(tile.x))).size;
// A phone's screen and a tablet's, where the conversation is as wide as the screen; and three
// wider ones, where it is a column beside the board: the narrowest of them, a laptop's and a
// desk's. A phone or a tablet is never as wide as those.
const sizes = (isMobile: boolean | undefined): [number, number][] =>
  isMobile ? [[375, 667], [768, 1024]] : [[375, 667], [768, 1024], [1024, 768], [1280, 720], [1440, 900]];
/** Whether half a column holds a word `ems` wide beside a tile's padding and its shape (LiveSession.module.css). */
const halves = ({ width }: { width: number }, ems: number) => {
  const narrow = width < 320;
  return ems * (narrow ? 16 : 17) + (narrow ? 50 : 57) <= (width - 8) / 2;
};

test("the conversation's answers are tiles in two equal columns, each its place's colour and shape, with nothing off the screen (D82)", async ({ page, isMobile }, info) => {
  await openSession(page);
  for (const [width, height] of sizes(isMobile)) {
    const name = `${width} × ${height}`;
    await page.setViewportSize({ width, height });
    await offer(page, ["Rojo", "Azul", "Verde", "Rosa"]);
    const tiles = await tilesOf(page);
    const column = await columnOf(page);
    // As wide as the conversation's column, in two columns 8 px apart and rows 12 px apart.
    expect(near(column.item.left, column.left) && near(column.item.width, column.width), `${name}: as wide as its column`).toBe(true);
    expect(near(tiles[0].x, column.left) && near(tiles[1].x + tiles[1].width, column.left + column.width), `${name}: from side to side`).toBe(true);
    expect(near(tiles[1].x - (tiles[0].x + tiles[0].width), 8), `${name}: 8 px between columns`).toBe(true);
    expect(near(tiles[2].y - (tiles[0].y + tiles[0].height), 12), `${name}: 12 px between rows`).toBe(true);
    expect([near(tiles[0].y, tiles[1].y), near(tiles[2].y, tiles[3].y), near(tiles[0].x, tiles[2].x), near(tiles[1].x, tiles[3].x)], `${name}: two by two`).toEqual([true, true, true, true]);
    // Under 320 px, a laptop's side column, a tile is a point tighter.
    const narrow = column.width < 320;
    const corner = await radius(page, 14);
    for (const [place, tile] of tiles.entries()) {
      const what = `${name}: answer ${place + 1}`;
      // Every answer the same size, a finger's height and more, with its words whole inside it.
      expect(near(tile.width, tiles[0].width) && near(tile.height, tiles[0].height), `${what} is the first's size`).toBe(true);
      expect(tile.height, what).toBeGreaterThanOrEqual(54);
      expect(tile.width, what).toBeGreaterThanOrEqual(44);
      expect([tile.lines, tile.spills], what).toEqual([1, false]);
      // Its place's fill, no border, the edge under it and the light line inside its top.
      expect([tile.fill, tile.line, tile.radius, tile.moved], what).toEqual([PLACES[place].fill, 0, corner, "none"]);
      expect(tile.shadow, what).toContain(`${PLACES[place].edge} 0px 4px 0px 0px`);
      expect(tile.shadow, what).toMatch(/rgba\(255, 255, 255, 0\.45\) 0px 1px 0px 0px inset/);
      // Its words in the page's ink, 17 px or 16, never under 14; and its place's shape before them, in the same ink.
      expect([tile.ink, tile.weight, tile.size, tile.pad], what).toEqual([INK, "600", narrow ? 16 : 17, narrow ? 12 : 14]);
      expect(tile.size, what).toBeGreaterThanOrEqual(14);
      expect([tile.shape.size, tile.shape.ink], what).toEqual([narrow ? 18 : 20, INK]);
      expect(tile.shape.drawn, what).toContain(PLACES[place].shape);
    }
    // Nothing wider than the column or the screen, and the box to type in and the bar still on it.
    expect(column.spill, `${name}: the conversation does not scroll sideways`).toBeLessThanOrEqual(0);
    expect(column.page, `${name}: the page is no wider than the screen`).toBeLessThanOrEqual(width);
    expect(column.typed, `${name}: the box to type in is on the screen`).toBeLessThanOrEqual(height);
    expect(column.talk, `${name}: the bar is on the screen`).toBeLessThanOrEqual(height);
    await capture(page, info, `options-${width}x${height}-four`);
  }
});

test("no word is drawn wider in a tile than the page reckons it, in the font the page serves (D82)", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || Boolean(isMobile), "measured once, in Chromium");
  await openSession(page);
  // Every character the board's table lists and the font's other letters and signs, each by
  // itself and every pair of them, and words whose letters sit close or apart: as wide as the
  // tiles' weight draws them, and large, so that no pixel's rounding is in the way.
  const alone = [..."abcdefghijklmnñopqrstuvwxyzáéíóúüABCDEFGHIJKLMNÑOPQRSTUVWXYZÁÉÍÓÚÜ0123456789.,:;·!¡?¿'\"()[]/-–—…%$€+−×÷=<>°²³àèìòùâêîôûäëïöçãõÀÈÇÆŒæœß@&#*½¼¾"];
  const words = [
    "Multiplicar", "Paralelogramo", "Hamburguesa", "Anaranjado", "Equivalentes", "AVATAR", "WAVE", "Tomorrow", "illiterally", "Mmmmmmmmmm",
    "WWWWWWWWWW", "¿Cuál?", "¿juegas?", "(golf)", "difícil", "3,1416", "1000000", "50%", "1/2",
  ];
  const drawn = await page.evaluate(async ({ alone, words }) => {
    const served = await document.fonts.load('600 17px "Source Serif 4"');
    const context = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
    context.font = '600 1000px "Source Serif 4"';
    const wide = (text: string) => context.measureText(text).width / 1000;
    return { served: served.length, alone: alone.map(wide), pairs: alone.map((first) => alone.map((second) => wide(first + second))), words: words.map(wide) };
  }, { alone, words });
  expect(drawn.served, "the page's own font").toBeGreaterThan(0);
  const reckoned = alone.map((character) => layoutOf([character]).word);
  const wider = alone.filter((_, place) => !(drawn.alone[place] > 0 && drawn.alone[place] <= reckoned[place]));
  expect(wider, "characters drawn wider than reckoned").toEqual([]);
  // A word is reckoned as the sum of its characters, so no pair may be wider than its two.
  const apart = alone.flatMap((first, a) => alone.filter((_, b) => drawn.pairs[a][b] > reckoned[a] + reckoned[b]).map((second) => first + second));
  expect(apart, "pairs drawn wider than reckoned").toEqual([]);
  expect(words.filter((word, place) => layoutOf([word]).word < drawn.words[place]), "words drawn wider than reckoned").toEqual([]);
  // And little over it: a word reckoned much wider than it is would take a column it does not need.
  expect(words.filter((word, place) => layoutOf([word]).word > drawn.words[place] * 1.15), "words reckoned much wider than drawn").toEqual([]);
});

test("two or three answers keep their columns; long words and long answers take a line each where the column cannot halve them (D82)", async ({ page, isMobile }, info) => {
  await openSession(page);
  for (const [width, height] of sizes(isMobile)) {
    const name = `${width} × ${height}`;
    await page.setViewportSize({ width, height });
    const drawn = async (options: string[]) => {
      await offer(page, options);
      const [tiles, column] = await Promise.all([tilesOf(page), columnOf(page)]);
      // Whatever they say: every answer the same size, its words inside it, and nothing wider than the column.
      for (const tile of tiles) {
        expect(near(tile.width, tiles[0].width) && near(tile.height, tiles[0].height), `${name}: ${options.join(", ")}: one size`).toBe(true);
        expect(tile.spills, `${name}: ${options.join(", ")}: inside the tile`).toBe(false);
        expect(tile.size, name).toBeGreaterThanOrEqual(14);
      }
      expect(column.spill, `${name}: ${options.join(", ")}`).toBeLessThanOrEqual(0);
      expect(column.typed, `${name}: ${options.join(", ")}: the box to type in is on the screen`).toBeLessThanOrEqual(height);
      return { tiles, column, narrow: column.width < 320 };
    };

    const two = await drawn(["Sí", "No"]);
    expect([columns(two.tiles), near(two.tiles[0].y, two.tiles[1].y)], `${name}: two`).toEqual([2, true]);
    expect(near(two.tiles[0].x, two.column.left) && near(two.tiles[1].x + two.tiles[1].width, two.column.left + two.column.width), `${name}: two, from side to side`).toBe(true);
    await capture(page, info, `options-${width}x${height}-two`);

    // The third is under the first and as wide: it does not stretch over the row it has to itself.
    const three = await drawn(["Uno", "Dos", "Tres"]);
    expect([columns(three.tiles), near(three.tiles[2].x, three.tiles[0].x), three.tiles[2].y > three.tiles[0].y], `${name}: three`).toEqual([2, true, true]);

    // A word that half the column holds stays whole in two columns; one it cannot hold takes the
    // whole column, and is not broken there either.
    for (const options of [["Triángulo", "Círculo"], ["Paralelogramo", "Trapecio"]]) {
      const worded = await drawn(options);
      expect(columns(worded.tiles), `${name}: ${options[0]}`).toBe(halves(worded.column, layoutOf(options).word) ? 2 : 1);
      expect(worded.tiles.map((tile) => tile.lines), `${name}: ${options[0]} is not broken`).toEqual([1, 1]);
    }
    if (width === 375) {
      expect(columns((await drawn(["Triángulo", "Círculo"])).tiles), `${name}: a word of nine letters`).toBe(2);
      expect(columns((await drawn(["Paralelogramo", "Trapecio"])).tiles), `${name}: a word of thirteen`).toBe(1);
    }

    // Answers of several words: in two columns, on as many lines as they need; one under another
    // where the column is narrow, each on a line of its own.
    const long = ["La mitad de la torta", "Tres cuartos de la torta", "Toda la torta entera", "Ninguna de las tres"];
    const worded = await drawn(long);
    expect(columns(worded.tiles), `${name}: long answers`).toBe(worded.narrow ? 1 : 2);
    if (worded.narrow) {
      expect(worded.tiles.every((tile) => near(tile.width, worded.column.width) && tile.lines === 1), `${name}: one under another`).toBe(true);
    } else if (width === 375) {
      expect(Math.max(...worded.tiles.map((tile) => tile.lines)), `${name}: on more than one line`).toBeGreaterThan(1);
      expect(worded.tiles[0].height, `${name}: taller for it`).toBeGreaterThan(54);
    }
    await capture(page, info, `options-${width}x${height}-long`);
  }
});

test("the option that skips the question is quiet words after the answers: where an odd number leaves a place free, or under an even number in a row of its own (D82)", async ({ page, isMobile }, info) => {
  await openSession(page);
  for (const [width, height] of sizes(isMobile)) {
    const name = `${width} × ${height}`;
    await page.setViewportSize({ width, height });

    // Three answers and the one that skips: three tiles, and it where a fourth would be.
    await offer(page, ["Sumar", "Restar", "Multiplicar", "Otra pregunta"], { skip: 3 });
    const [three, beside, column] = await Promise.all([tilesOf(page), skipOf(page), columnOf(page)]);
    expect(three.map((tile) => tile.fill), `${name}: three tiles`).toEqual([0, 1, 2].map((place) => PLACES[place].fill));
    expect(three.every((tile) => near(tile.width, three[0].width) && near(tile.height, three[0].height) && !tile.spills), `${name}: one size`).toBe(true);
    // Not a tile: no fill, no edge, no line round it and no shape; quiet words under a line, in the middle of its place.
    expect([beside.fill, beside.shadow, beside.line, beside.before, beside.moved], `${name}: not a tile`).toEqual([NOTHING, "none", 0, "none", "none"]);
    expect([beside.ink, beside.size, beside.weight, beside.under], `${name}: quiet words`).toEqual([QUIET, 16, "600", "underline"]);
    expect([Math.abs(beside.off) <= 1, beside.lines, beside.spills], `${name}: centred, whole`).toEqual([true, 1, false]);
    expect(Math.min(beside.width, beside.height), `${name}: a finger's size`).toBeGreaterThanOrEqual(44);
    const two = halves(column, layoutOf(["Sumar", "Restar", "Multiplicar"]).word);
    expect(columns(three), `${name}: columns`).toBe(two ? 2 : 1);
    if (two) {
      // Beside the third answer, in the place it leaves free, and as large as that place.
      expect([near(beside.x, three[1].x), near(beside.y, three[2].y), near(beside.width, three[2].width), near(beside.height, three[2].height)], `${name}: in the free place`).toEqual([true, true, true, true]);
    } else {
      // One under another: it is the last, as wide as they are.
      expect([near(beside.x, three[2].x), near(beside.y - (three[2].y + three[2].height), 12), near(beside.width, three[2].width)], `${name}: under the last`).toEqual([true, true, true]);
    }
    if (width === 375) expect(two, `${name}: two columns on a phone`).toBe(true);
    expect(column.spill, `${name}: the conversation does not scroll sideways`).toBeLessThanOrEqual(0);
    expect(column.page, `${name}: the page is no wider than the screen`).toBeLessThanOrEqual(width);
    expect(column.typed, `${name}: the box to type in is on the screen`).toBeLessThanOrEqual(height);
    await capture(page, info, `options-${width}x${height}-three-and-skip`);

    // Two answers and the one that skips: a row of its own under them, as wide as they are and a finger tall.
    await offer(page, ["Sí", "No", "Otra pregunta"], { skip: 2 });
    const [pair, under, wide] = await Promise.all([tilesOf(page), skipOf(page), columnOf(page)]);
    expect([columns(pair), near(pair[0].y, pair[1].y)], `${name}: two tiles`).toEqual([2, true]);
    expect([near(under.x, wide.left), near(under.width, wide.width), near(under.height, 44)], `${name}: a row of its own`).toEqual([true, true, true]);
    // Clear of the tiles' edge, which is 4 px under them.
    expect(under.y - (pair[0].y + pair[0].height), `${name}: under the tiles`).toBeGreaterThanOrEqual(8);
    expect([under.fill, under.shadow, under.before, under.ink, under.under, Math.abs(under.off) <= 1], `${name}: quiet words`).toEqual([NOTHING, "none", "none", QUIET, "underline", true]);
    expect(wide.typed, `${name}: the box to type in is on the screen`).toBeLessThanOrEqual(height);
    await capture(page, info, `options-${width}x${height}-two-and-skip`);
  }
});

test("a tile goes down when pressed, stays down with a check when chosen, and the rest go flat and quiet (D82)", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openSession(page);
  await offer(page, ["Rojo", "Azul", "Verde", "Rosa"]);
  const tile = page.locator("#transcript .choice-option").nth(3);
  await tile.scrollIntoViewIfNeeded();
  const at = (await tile.boundingBox()) as Box;
  // Its edge, and the 4 px it travels, are its own to press; the row above is another's.
  const reached = (x: number, y: number) => page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.closest("button")?.textContent ?? "", [x, y]);
  expect(await reached(at.x + at.width / 2, at.y - 3)).toBe("Rosa");
  expect(await reached(at.x + at.width / 2, bottom(at) + 3)).toBe("Rosa");
  expect(await reached(at.x + at.width / 2, at.y - 7)).toBe("");
  // Pressed: 3 px down, on 1 px of edge.
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await expect(tile).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 3)");
  await expect.poll(() => tile.evaluate((button) => getComputedStyle(button).boxShadow)).toContain(`${PLACES[3].edge} 0px 1px 0px 0px`);
  await capture(page, info, "options-375x667-pressed");
  await page.mouse.up();
  await expect(tile).toHaveCSS("transform", "none");

  // Chosen: up again on its edge, a line inside it and a check where its shape was. The rest: their
  // colour's tint, flat, with quiet words and no dashes.
  await offer(page, ["Rojo", "Azul", "Verde", "Rosa"], { chosen: 1 });
  const answered = await tilesOf(page);
  for (const [place, one] of answered.entries()) {
    if (place === 1) {
      expect([one.fill, one.ink, one.moved, one.line], "chosen").toEqual([PLACES[1].fill, INK, "none", 0]);
      expect(one.shadow, "chosen").toBe(`${PLACES[1].edge} 0px 4px 0px 0px, ${PLACES[1].edge} 0px 0px 0px 3px inset`);
      expect(one.shape.drawn, "chosen").toContain(ROUND);
    } else {
      expect([one.fill, one.ink, one.shadow, one.moved, one.line], `answer ${place + 1}`).toEqual([PLACES[place].tint, QUIET, "none", "none", 0]);
      expect([one.shape.ink, one.shape.drawn.includes(PLACES[place].shape)], `answer ${place + 1}`).toEqual([QUIET, true]);
    }
  }
  await capture(page, info, "options-375x667-chosen");
  // Less motion asked for: chosen keeps its check and stays where it was.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("#transcript .choice-option").nth(1)).toHaveCSS("transform", "none");
  expect((await tilesOf(page))[1].shape.drawn).toContain(ROUND);
});

test("the one that skips turns ink under a press, takes a check when chosen, and loses its line when it cannot be pressed (D82)", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openSession(page);
  const options = ["Sumar", "Restar", "Multiplicar", "Otra pregunta"];
  await offer(page, options, { skip: 3 });
  const skip = page.locator("#transcript .choice-skip");
  await skip.scrollIntoViewIfNeeded();
  const at = (await skip.boundingBox()) as Box;
  // Pressed: its words in ink over a heavier line, and it stays where it is: it has no body to go down.
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await expect(skip).toHaveCSS("color", INK);
  await expect(skip).toHaveCSS("text-decoration-thickness", "2px");
  await expect(skip).toHaveCSS("transform", "none");
  await expect(skip).toHaveCSS("box-shadow", "none");
  await page.mouse.up();

  // Chosen: ink, the check before its words, no line under them, and still no tile. The answers
  // are passed over: their colour's tint, flat and quiet.
  await offer(page, options, { skip: 3, chosen: 3 });
  const chosen = await skipOf(page);
  expect([chosen.fill, chosen.shadow, chosen.line, chosen.moved, chosen.ink, chosen.under], "chosen").toEqual([NOTHING, "none", 0, "none", INK, "none"]);
  expect([chosen.before === "none", chosen.drawn.includes(CHECK), chosen.spills], "chosen").toEqual([false, true, false]);
  for (const [place, one] of (await tilesOf(page)).entries()) {
    expect([one.fill, one.ink, one.shadow, one.moved], `answer ${place + 1}`).toEqual([PLACES[place].tint, QUIET, "none", "none"]);
  }
  await capture(page, info, "options-375x667-skip-chosen");

  // An answer was chosen instead: it stays quiet words, with no line under what cannot be pressed.
  await offer(page, options, { skip: 3, chosen: 0 });
  const passed = await skipOf(page);
  expect([passed.fill, passed.shadow, passed.ink, passed.under, passed.before], "passed over").toEqual([NOTHING, "none", QUIET, "none", "none"]);
  expect((await tilesOf(page))[0].shape.drawn).toContain(ROUND);
});
