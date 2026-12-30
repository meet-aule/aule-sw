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

// Regression #675: the board squeezed the first visit's family notice out of Aule's card.
test("the first visit keeps both notices and the talk bar in view on short phones", async ({ page }) => {
  await openSession(page);
  await page.evaluate(([title, intro, parent]) => {
    document.getElementById("session-title")!.textContent = title;
    document.getElementById("session-intro")!.textContent = intro;
    document.getElementById("session-parent")!.textContent = parent;
  }, ["intro_title", "intro_line", "intro_parent"].map((key) => words(key, "es")));
  for (const [width, height] of [[320, 568], [375, 553], [375, 667]]) {
    await page.setViewportSize({ width, height });
    const [intro, parent, card, board, typed, talk] = await Promise.all(
      ["#session-intro", "#session-parent", "#avatar-card", "#whiteboard", "#typed", "#talk"].map((id) => box(page, id)),
    );
    expect(bottom(intro)).toBeLessThanOrEqual(parent.y);
    expect(bottom(parent)).toBeLessThanOrEqual(bottom(card));
    expect(bottom(card)).toBeLessThanOrEqual(board.y);
    expect(bottom(typed)).toBeLessThanOrEqual(talk.y);
    expect(bottom(talk)).toBeLessThanOrEqual(height);
  }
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
  // the row above it, and read as crowded. That row holds the chip and the clock now: the line
  // starts under both and ends inside the card.
  await page.evaluate(() => {
    (document.getElementById("tutor-line") as HTMLElement).textContent = "Pinté tres de las ocho partes. ¿Qué fracción del círculo está pintada?";
    (document.getElementById("avatar-card") as HTMLElement).setAttribute("data-said", "");
  });
  const [line, clock, chip] = await Promise.all(["#tutor-line", "#clock", "#tutor-state"].map((selector) => box(page, selector)));
  expect(line.y).toBeGreaterThanOrEqual(bottom(clock));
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
    for (const [place, tile] of tiles.entries()) {
      const what = `${name}: answer ${place + 1}`;
      // Every answer the same size, a finger's height and more, with its words whole inside it.
      expect(near(tile.width, tiles[0].width) && near(tile.height, tiles[0].height), `${what} is the first's size`).toBe(true);
      expect(tile.height, what).toBeGreaterThanOrEqual(54);
      expect(tile.width, what).toBeGreaterThanOrEqual(44);
      expect([tile.lines, tile.spills], what).toEqual([1, false]);
      // Its place's fill, no border, the edge under it and the light line inside its top.
      expect([tile.fill, tile.line, tile.radius, tile.moved], what).toEqual([PLACES[place].fill, 0, "14px", "none"]);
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

  // Chosen: down for good, no edge under it, a check where its shape was. The rest: their
  // colour's tint, flat, with quiet words and no dashes.
  await offer(page, ["Rojo", "Azul", "Verde", "Rosa"], { chosen: 1 });
  const answered = await tilesOf(page);
  for (const [place, one] of answered.entries()) {
    if (place === 1) {
      expect([one.fill, one.ink, one.moved, one.line], "chosen").toEqual([PLACES[1].fill, INK, "matrix(1, 0, 0, 1, 0, 4)", 0]);
      expect(one.shadow, "chosen").toBe(`${PLACES[1].edge} 0px 3px 0px 0px inset`);
      expect(one.shape.drawn, "chosen").toContain(CHECK);
    } else {
      expect([one.fill, one.ink, one.shadow, one.moved, one.line], `answer ${place + 1}`).toEqual([PLACES[place].tint, QUIET, "none", "none", 0]);
      expect([one.shape.ink, one.shape.drawn.includes(PLACES[place].shape)], `answer ${place + 1}`).toEqual([QUIET, true]);
    }
  }
  await capture(page, info, "options-375x667-chosen");
  // Less motion asked for: chosen keeps its check and stays where it was.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("#transcript .choice-option").nth(1)).toHaveCSS("transform", "none");
  expect((await tilesOf(page))[1].shape.drawn).toContain(CHECK);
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
  expect((await tilesOf(page))[0].shape.drawn).toContain(CHECK);
});
