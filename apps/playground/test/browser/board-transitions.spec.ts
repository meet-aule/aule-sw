// The board from one drawing to the next, in a session with the stand-in room: every kind the
// contract has after every neighbour of its own, what a student going back over a step sees once
// they ask, a board the tutor clears, and practice handed back to the tutor. The drawings are the
// contract's examples or invented. Once, in Chromium.
import { readdirSync, readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";
import type { Visual } from "../../web/src/board-types.ts";
import { session } from "./live-session.ts";

const contracts = new URL("../../../../contracts/", import.meta.url);
const LINE = { kind: "number_line", from: 0, to: 2, step: 0.5, respond: { mode: "point", snapDivisions: 2 } };
const QUESTION = { kind: "exercise", lines: ["25 + 17 = ?"] };
const NEXT = { kind: "exercise", lines: ["64 − 28 = ?"] };
const CIRCLE = { kind: "fraction_circle", title: "Tres octavos", fractions: [{ numerator: 3, denominator: 8, labelled: false }] };

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
test.describe.configure({ timeout: 120_000 });

/** Every example of the contract as a screen gets it: never with what only the tutor knows. */
function examples() {
  const read = (folder: string) => readdirSync(new URL(folder, contracts)).filter((name) => name.endsWith(".json")).sort()
    .map((name) => ({ name, content: JSON.parse(readFileSync(new URL(folder + name, contracts), "utf8")) }));
  return [
    ...read("visuals/examples/").map(({ name, content }) => ({ name, visual: content })),
    ...read("board/answers/").map(({ name, content }) => ({ name: `answers/${name}`, visual: content.visual })),
  ].map(({ name, visual }) => {
    const { answer: _answer, ...shown } = visual;
    return { name, visual: shown as Visual };
  });
}

/** The tutor reads the board and puts `visual` up, as the agent does at a turn. */
const puts = (page: Page, visual: object) =>
  page.evaluate(async (drawing) => {
    const { view } = await window.standIn.board({ read: true });
    return window.standIn.board({ expect: view?.revision, replace: drawing });
  }, visual);
const clears = (page: Page) =>
  page.evaluate(async () => {
    const { view } = await window.standIn.board({ read: true });
    return window.standIn.board({ expect: view?.revision, clear: true });
  });
const drawing = (page: Page) => page.locator("#board-drawing");

/** Opens the steps with «Repetir», on the newest one, and goes `steps` back from it. */
async function goesBack(page: Page, steps = 0) {
  await page.locator("#tools-tab").click();
  await page.locator('#tools [data-tool="replay"]').click();
  await expect(page.locator("#board-live")).toBeVisible();
  for (let i = 0; i < steps; i++) await page.locator("#board-prev").click();
}

/** Asks by typing: the student's turn, as the talk button's press is. */
async function asks(page: Page, text: string) {
  await page.locator("#typed").fill(text);
  await page.locator("#typed").press("Enter");
  await expect(page.locator('#transcript li[data-who="you"]').last()).toHaveText(text);
}

for (const [size, width, height] of [["a laptop", 1280, 800], ["a phone", 375, 812]] as const) {
  test(`every kind of drawing leaves nothing of the one before it, on ${size}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await session(page, { width, height });
    const all = examples();
    /** All the board holds for a drawing, without the ids each render makes. */
    const held = () => page.evaluate(() => {
      const board = document.getElementById("board-drawing")!;
      const figure = document.getElementById("board")!;
      const box = (board.querySelector("svg") ?? board.firstElementChild)?.getBoundingClientRect();
      return {
        html: board.innerHTML.replace(/\b(id|for|name|href|aria-[a-z]+|clip-path|mask|fill|marker-end)="[^"]*"/g, "$1"),
        slider: !document.getElementById("board-adjust")!.hidden,
        done: figure.querySelectorAll(".board-answer-done").length,
        notes: figure.querySelectorAll(".board-answer-note").length,
        answering: document.documentElement.hasAttribute("data-answering"),
        broken: /NaN|undefined|Infinity|\[object/.test(board.innerHTML),
        cut: [...board.querySelectorAll(".board-arrange-note")].some((note) => note.getBoundingClientRect().bottom > board.getBoundingClientRect().bottom + 1),
        shows: document.getElementById("stage")!.dataset.shows,
        width: Math.round(box?.width ?? 0), height: Math.round(box?.height ?? 0),
      };
    });
    const seen = new Map<string, Awaited<ReturnType<typeof held>>>();
    const wrong: string[] = [];
    for (const order of [all, [...all].reverse()]) {
      for (const { name, visual } of order) {
        const { applied } = await puts(page, visual);
        const now = await held();
        if (!applied) wrong.push(`${name}: not taken`);
        if (now.shows !== "drawing" || now.width < 100 || now.height < 30) wrong.push(`${name}: not in sight (${now.shows}, ${now.width} × ${now.height})`);
        if (now.cut) wrong.push(`${name}: the line that says how to answer is cut`);
        if (now.broken) wrong.push(`${name}: a value that is none`);
        if (now.done > 1 || now.notes !== now.done || now.answering !== (now.done === 1)) {
          wrong.push(`${name}: ${now.done} «Listo», ${now.notes} notes, answering ${now.answering}`);
        }
        if (now.slider !== ((visual as { kind: string }).kind === "perimeter")) wrong.push(`${name}: slider ${now.slider}`);
        const before = seen.get(name);
        const changed = before ? (Object.keys(now) as (keyof typeof now)[]).filter((key) => before[key] !== now[key]) : [];
        for (const key of changed) wrong.push(`${name}: another ${key} after another neighbour${key === "html" ? "" : `, ${before?.[key]} and ${now[key]}`}`);
        seen.set(name, now);
        if (process.env.BOARD_SHOTS && !before) {
          await page.screenshot({ path: `${process.env.BOARD_SHOTS}/${width}-${name.replace(/\W+/g, "-")}.png` });
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(errors).toEqual([]);
  });
}

// A drawing with no parts to point at (an exercise, a line, a clock) cannot be taken up again as the
// tutor's current one. The board stayed on it and refused every drawing until «Volver al directo».
for (const { name, engine } of [{ name: "tutor's", engine: false }, { name: "engine's", engine: true }]) {
  test(`asking while going back over a step lets the ${name} next drawing through`, async ({ page }) => {
    await session(page, engine ? { step: () => ({ stage: "offer", card: null }) } : {});
    await puts(page, QUESTION);
    await puts(page, CIRCLE);
    await goesBack(page, 1);
    await expect(drawing(page)).toContainText("25 + 17");
    // Only reading: what they are reading stays.
    expect((await puts(page, NEXT)).applied).toBe(false);
    await expect(drawing(page)).toContainText("25 + 17");
    await asks(page, "¿Por qué da 42?");
    // What they ask about stays in sight until the answer brings a drawing.
    await expect(drawing(page)).toContainText("25 + 17");
    expect((await puts(page, NEXT)).applied).toBe(true);
    await expect(drawing(page)).toContainText("64 − 28");
    await expect(page.locator("#board-live")).toBeHidden();
  });
}

test("the tutor clears a question that is over, with its answer, and the steps stay to go back to", async ({ page }) => {
  await session(page);
  await puts(page, LINE);
  await expect(page.locator(".board-answer-done")).toBeVisible();
  // Not on a revision that is no longer the board's.
  const late = await page.evaluate(() => window.standIn.board({ expect: "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f", clear: true }));
  expect(late.applied).toBe(false);
  await expect(page.locator(".board-answer-done")).toBeVisible();
  expect((await clears(page)).applied).toBe(true);
  await expect(page.locator("#board")).toBeHidden();
  await expect(page.locator(".board-answer-done")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-answering");
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "face");
  // «Actualizar pizarra» does not bring it back, and the step is still there to see.
  await page.locator("#board-reload").click();
  await expect(page.locator("#board")).toBeHidden();
  await goesBack(page);
  await expect(drawing(page).locator("svg")).toBeVisible();
  await page.locator("#board-live").click();
  await expect(page.locator("#board")).toBeHidden();
  expect((await puts(page, NEXT)).applied).toBe(true);
  await expect(drawing(page)).toContainText("64 − 28");
});

test("once practice hands the room back, the tutor's drawings can be answered on the board", async ({ page }) => {
  let step: object = { stage: "question", card: { mode: "practica", statement: QUESTION.lines[0], visual: QUESTION, asks_answer: false } };
  await session(page, { step: () => step });
  await puts(page, QUESTION);
  // The card has the words of the engine's exercise, and the board does not write them again.
  await expect(page.locator("#card-statement")).toHaveText("25 + 17 = ?");
  const options = () => page.evaluate(async () => (await window.standIn.board({ read: true }) as { exerciseOptions?: boolean }).exerciseOptions);
  expect(await options()).toBe(false);
  step = { stage: "released", card: null };
  await expect(page.locator("#card")).toBeHidden({ timeout: 10_000 });
  await expect(page.locator("#board")).toBeHidden();
  expect(await options()).toBe(true);
  await puts(page, LINE);
  await expect(page.locator(".board-answer-done")).toBeVisible();
});
