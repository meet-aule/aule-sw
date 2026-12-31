// The board used with a finger on a phone, in a session (FIGMA.md D58). Every handle a widget
// drags (a number line's point and an inequality's, a coordinate plane's point, a plot's bar, the
// cards of a sorter, an orderer, a categorizer and a matcher, the ruler and the protractor's arm)
// follows the finger to where it stops, and the browser never takes the drag for a pan
// (`pointercancel`). On phones in both orientations, «Listo» is in sight as each widget
// shows, and the field a keypad writes in stays in sight while its lower keys are pressed; the
// steps' strip of «Repetir» has targets of 44 px and «Volver al directo» in sight. Where a board is
// too short for the field under its drawing, a finger on the drawing's box takes the field and
// brings the keys.
// Regression: #603, a drag that started on a board's handle was cancelled by the phone after a few
// pixels, and «Listo» was under the board's edge in most widgets, including on a phone on its side.
// Chromium as an Android phone: the touches go through CDP's Input.dispatchTouchEvent, the
// browser's own gesture path, which a mouse and dispatched pointer events skip. The page is the
// built one; the room is the eval's stand-in (evals/board/stand-in-room.ts), moved by hand, and
// the account, the session and the drawings are invented. Once, in Chromium: Playwright drags by
// touch nowhere else.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, newContext, test, type Browser, type CDPSession, type Page } from "./playwright.ts";
import { toTheStart } from "./lobby.ts";

// The stand-in for session-client.js, its types stripped as the eval strips them.
const standIn = readFile(new URL("../../evals/board/stand-in-room.ts", import.meta.url), "utf8").then((source) => stripTypeScriptTypes(source));

const SESSION = { session_id: "00000000-0000-4000-8000-0000000000f1", serverUrl: "wss://stand-in.invalid", token: "stand-in", engine: false, expiresInSeconds: 1200 };
const ANDROID = { width: 360, height: 740 };
// An iPhone 13's page, under Safari's bars.
const IPHONE = { width: 390, height: 664 };

const LINE = { kind: "number_line", from: 0, to: 2, step: 0.5, respond: { mode: "point", snapDivisions: 2 } };
const INEQUALITY = { kind: "number_line", title: "x < 3", from: 0, to: 6, step: 1, respond: { mode: "inequality" } };
const PLANE = { kind: "coordinate_plane", plane: { range: [[-5, 5], [-5, 5]] }, figures: [], respond: { mode: "linear" } };
const BARS = {
  kind: "plot", title: "Libros leídos", chart: "bar", categories: ["Lun", "Mar", "Mié"], values: [0, 0, 0],
  maxY: 8, scaleY: 2, xLabel: "Día", yLabel: "Libros", respond: { mode: "values" },
};
const ARRANGE = { mode: "arrange" };
const SORTER = { kind: "sorter", cards: ["3/4", "1/2", "5/8", "1/4"], legend: { startLabel: "menor", endLabel: "mayor" }, respond: ARRANGE };
const ORDERER = { kind: "orderer", cards: ["12", "×", "+", "3", "=", "4"], respond: ARRANGE };
const CATEGORIZER = { kind: "categorizer", cards: ["14", "7", "20", "33"], bins: ["pares", "impares"], respond: ARRANGE };
const MATCHER = { kind: "matcher", headings: ["Fracción", "Decimal"], left: ["1/2", "1/4", "3/4"], right: ["0,75", "0,5", "0,25"], respond: ARRANGE };
const TRIANGLE = { kind: "polygon", points: [[0, 0], [6, 0], [2, 4]], unit: "cm", labels: ["?", "", ""], ruler: { length: 7, unit: "cm" } };
const CLOCK = { kind: "clock", hour: 2, protractor: {} };
const CIRCLE = { kind: "fraction_circle", title: "Tres octavos", fractions: [{ numerator: 3, denominator: 8, labelled: false }] };

// Every family that takes an answer with «Listo», as each first shows.
const FAMILIES: [string, object][] = [
  ["number_line.point", LINE],
  ["number_line.inequality", INEQUALITY],
  ["coordinate_plane.linear", PLANE],
  ["plot.values", BARS],
  ["sorter.arrange", SORTER],
  ["orderer.arrange", ORDERER],
  ["categorizer.arrange", CATEGORIZER],
  ["matcher.arrange", MATCHER],
  ["numeric_input.typed", { kind: "numeric_input", lines: ["1/2 + 1/4"], prefix: "=", labelText: "la suma", size: "small", respond: { mode: "typed" } }],
  ["expression.typed", { kind: "expression", lines: ["(x + 1)(x + 2)"], prefix: "=", extraKeys: ["x"], respond: { mode: "typed" } }],
  ["table.cells", { kind: "table", headers: ["Kilos", "Precio (S/)"], cells: [["1", "4"], ["2", "?"], ["3", "?"]], respond: { mode: "cells" } }],
  ["label_image.label", {
    kind: "label_image",
    shapes: [{ shape: "ellipse", points: [[15, 15], [85, 85]] }, { shape: "line", points: [[50, 50], [85, 50]] }],
    markers: [{ x: 50, y: 50, label: "el centro" }, { x: 70, y: 50, label: "la línea al borde" }],
    choices: ["centro", "radio", "diámetro"],
    respond: { mode: "label" },
  }],
  ["graded_group.choice", { kind: "graded_group", questions: [{ text: "¿2 + 2?", options: ["3", "4"] }, { text: "¿3 × 3?", options: ["6", "9"] }], respond: { mode: "choice" } }],
  ["exercise.choices", { kind: "exercise", lines: ["¿Cuáles son iguales a 1/2?"], options: ["2/4", "3/5", "4/8", "5/9"], respond: { mode: "choices" } }],
  ["exercise.blanks", {
    kind: "exercise", title: "Completa",
    lines: ["3/4 [[1]] 2/3", "El doble de 6 es [[2]].", "Un triángulo tiene [[3]] lados y un cuadrado [[4]]."],
    blanks: [{ choices: ["<", ">", "="] }, { typed: "number" }, {}, {}],
    tiles: ["dos", "tres", "cuatro"],
    respond: { mode: "blanks" },
  }],
];

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
// Each test opens a session through the lobby, as a student does: that alone is most of its time.
test.describe.configure({ timeout: 120_000 });

type Point = { x: number; y: number };
type Answer = { kind: string; mode: string; state: Record<string, unknown> };
type Watch = { cancelled: string[]; answered: Answer[]; fails?: boolean };

/** A session with its tutor in and one line said, on a phone held upright, as session-screen.spec.ts opens one. */
async function session(page: Page) {
  await page.addInitScript(() => {
    // A microphone that hears nothing, for A05 to check and the session to publish.
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", { value: async () => new AudioContext().createMediaStreamDestination().stream });
  });
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/step", (route) => route.fulfill({ status: 409, json: { error: "not_engine" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: SESSION }));
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { signed_in: true, team: false, students: [{ id: "synthetic", name: "Prueba", language: "es" }] } }),
  );
  await page.route(/\/session-client\.js(\?|$)/, async (route) => route.fulfill({ contentType: "text/javascript", body: await standIn }));
  await page.goto("./", { waitUntil: "load" });
  await page.locator(".student-go").first().click();
  await toTheStart(page);
  await page.locator("#join:enabled").waitFor();
  // The microphone answered: the practice's talk button can be held (D66).
  await page.locator("#lobby-talk:enabled").waitFor();
  // A05 ignores taps for 1.2 s after it shows (D20); its faces keep moving, so the button is pressed as a keyboard does.
  await page.waitForTimeout(1300);
  await page.evaluate(() => document.getElementById("join")?.click());
  await page.waitForFunction(() => document.documentElement.dataset.screen === "session" && "standIn" in window);
  await page.evaluate(() => window.standIn.tutorJoins({ "aule.turns": "manual", "aule.photos": "stream" }));
  await page.locator("#talk:not([hidden])").waitFor();
  await page.waitForTimeout(500);
  await page.evaluate(() => window.standIn.says("Mira la pizarra."));
  await page.locator('#transcript li[data-who="tutor"]').waitFor();
  // Every `pointercancel`, and every answer sent to the tutor, who takes each.
  await page.evaluate(() => {
    const watch: Watch = { cancelled: [], answered: [] };
    Object.assign(window, { watch });
    document.addEventListener("pointercancel", (event) => {
      watch.cancelled.push((event.target as Element | null)?.getAttribute?.("class") ?? "?");
    }, { capture: true, passive: true });
    type Call = { method: string; payload: string };
    const room = (window.standIn as unknown as { localParticipant: { performRpc(call: Call): Promise<string> } }).localParticipant;
    const call = room.performRpc;
    room.performRpc = async (asked: Call) => {
      if (asked.method !== "board_answer") return call(asked);
      // An answer that does not reach the tutor, when a test asks for one.
      if (watch.fails) throw new Error("no answer");
      watch.answered.push(JSON.parse(asked.payload));
      return JSON.stringify({ accepted: true, open: true });
    };
  });
}

/** Chrome on Android: a finger for a pointer, and the page at three device pixels a CSS pixel. */
async function phone(browser: Browser, baseURL: string | undefined, viewport = ANDROID) {
  const context = await newContext(browser, { baseURL, viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await session(page);
  return { context, page, cdp: await context.newCDPSession(page) };
}

const shows = async (page: Page, visual: object) => {
  await page.evaluate((drawing) => window.standIn.shows(drawing as never), visual);
  await page.waitForFunction(() => document.getElementById("stage")?.dataset.shows === "drawing");
  // As the board first shows a drawing: at the top of its page.
  await page.evaluate(() => {
    document.querySelector(".work")!.scrollTop = 0;
  });
  await frame(page);
};
const frame = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const watch = (page: Page) => page.evaluate(() => (window as unknown as { watch: Watch }).watch);
const cancelled = (page: Page) => page.evaluate(() => (window as unknown as { watch: Watch }).watch.cancelled.splice(0));
const scrolled = (page: Page) => page.evaluate(() => document.querySelector(".work")!.scrollTop + document.getElementById("board-drawing")!.scrollTop);

/** A finger pressed at `from`, moved to `to` over a few frames, and lifted, through the browser's own touch input. */
async function touchDrag(cdp: CDPSession, page: Page, from: Point, to: Point, steps = 12) {
  const at = (t: number) => [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / steps) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await frame(page);
}

async function touchTap(cdp: CDPSession, page: Page, at: Point) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await frame(page);
}

/** A point of the drawing, in its 800 × 480 units, on the screen. */
const screenAt = (page: Page, x: number, y: number) =>
  page.evaluate(([bx, by]) => {
    const m = document.querySelector<SVGSVGElement>("#board-drawing svg")!.getScreenCTM()!;
    return { x: m.a * bx + m.c * by + m.e, y: m.b * bx + m.d * by + m.f };
  }, [x, y] as const);

const middle = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** Where a number is on a number line: at its tick, read off the drawing, on the line. */
async function onLine(page: Page, value: number, { from, step }: { from: number; step: number }) {
  const ticks = await page.locator("#board-drawing [data-ticks] line").evaluateAll((lines) =>
    lines.map((line) => ({ x: Number(line.getAttribute("x1")), y: (Number(line.getAttribute("y1")) + Number(line.getAttribute("y2"))) / 2 })).sort((a, b) => a.x - b.x));
  const at = (value - from) / step;
  const [a, b] = [ticks[Math.floor(at)], ticks[Math.min(ticks.length - 1, Math.floor(at) + 1)]];
  return screenAt(page, a.x + (b.x - a.x) * (at - Math.floor(at)), a.y);
}

/** Where a place (x, y) of a plane from −5 to 5 is, from the plane's own paper. */
async function onPlane(page: Page, [x, y]: [number, number]) {
  const paper = await page.locator("#board-drawing .plane-paper").evaluate((rect) =>
    ["x", "y", "width", "height"].map((name) => Number(rect.getAttribute(name))));
  return screenAt(page, paper[0] + ((x + 5) / 10) * paper[2], paper[1] + paper[3] - ((y + 5) / 10) * paper[3]);
}

/** Whether `selector` is whole in the board's frame and on the screen, with nothing over its middle. */
const inSight = (page: Page, selector: string) =>
  page.evaluate((query) => {
    const element = document.querySelector(query);
    const work = document.querySelector(".work");
    if (!element || !work) return false;
    const box = element.getBoundingClientRect(), frame = work.getBoundingClientRect();
    if (box.width === 0 || box.top < frame.top - 0.5 || box.bottom > frame.bottom + 0.5 || box.bottom > innerHeight) return false;
    const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    return hit !== null && (hit === element || element.contains(hit));
  }, selector);

/** «Listo», pressed as the widget's own button is: what the tutor was sent last. */
async function sent(page: Page) {
  await page.locator(".board-answer-done").evaluate((done) => (done as HTMLButtonElement).click());
  await expect.poll(async () => (await watch(page)).answered.length).toBeGreaterThan(0);
  return (await watch(page)).answered.at(-1)!;
}

test("a finger folds the board down to read the chat and brings the same drawing back", async ({ browser }, info) => {
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL, { width: 320, height: 568 });
  await shows(page, CIRCLE);
  // The cue for tapping a part stays readable above the frame, including on a short phone.
  expect(await page.locator("#board-drawing figcaption").evaluate((caption) => {
    const text = document.createRange();
    text.selectNodeContents(caption);
    return text.getBoundingClientRect().bottom <= caption.closest(".work")!.getBoundingClientRect().bottom;
  })).toBe(true);
  await page.evaluate(() => window.standIn.says("Mira las ocho partes. ¿Cuántas están pintadas?"));
  const latest = page.locator('#transcript li[data-who="tutor"]').last();
  await expect(latest).toContainText("¿Cuántas");
  await expect.poll(() => latest.evaluate((line) => {
    const text = document.createRange();
    text.selectNodeContents(line);
    return text.getBoundingClientRect().top >= line.closest("#transcript")!.getBoundingClientRect().top;
  })).toBe(true);
  const handle = page.locator("#board-handle"), talk = page.locator("#talk");
  const chat = async () => (await page.locator("#transcript").boundingBox())!.height;
  const before = await chat(), mic = await talk.boundingBox(), from = await middle(page, "#board-handle");
  const drawing = page.locator("#board-drawing svg");
  const original = await drawing.elementHandle();
  await expect(handle).toHaveAccessibleName("Minimizar la pizarra");
  expect((await handle.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  // 38 px to the eye, and a finger's 44 to the press.
  const { x, y, width } = (await handle.boundingBox())!;
  expect(await page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest("button")?.id, [x + width / 2, y + 43.5])).toBe("board-handle");
  // A short pull must not turn into a tap. A longer pull keeps following outside the tab.
  await touchDrag(cdp, page, from, { x: from.x, y: from.y + 18 });
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#whiteboard")).toHaveCSS("transform", "none");
  await touchDrag(cdp, page, from, { x: from.x - 30, y: from.y + 120 });
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  await expect(handle).toHaveAccessibleName("Ver pizarra");
  await expect(handle).toBeInViewport({ ratio: 1 });
  expect(await cancelled(page)).toEqual([]);
  expect(await chat()).toBeGreaterThan(before + 150);
  expect(await talk.boundingBox()).toEqual(mic);
  await expect(page.locator("#typed")).toBeInViewport();
  await expect(page.locator(".work")).toHaveAttribute("inert", "");
  await expect(drawing).toBeVisible();
  await expect(page.locator("#tools-tab")).toHaveAccessibleName("Herramientas");
  await expect(page.locator("#whiteboard")).toHaveCSS("transform", "none");
  const thumbnail = await middle(page, "#board-drawing svg");
  await touchDrag(cdp, page, thumbnail, { x: thumbnail.x, y: thumbnail.y - 100 });
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  expect(await original.evaluate((node) => node === document.querySelector("#board-drawing svg"))).toBe(true);
  // While the board settles, the conversation still fills the space behind it.
  await expect.poll(chat).toEqual(before);
  expect((await watch(page)).answered).toEqual([]);
  await context.close();
});

test("a new question opens the board and a half-written answer survives reading the chat", async ({ browser }, info) => {
  const { context, page } = await phone(browser, info.project.use.baseURL, { width: 360, height: 584 });
  const handle = page.locator("#board-handle");
  await handle.tap();
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  await shows(page, FAMILIES.find(([family]) => family === "numeric_input.typed")![1]);
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  await page.locator("#board-drawing svg [data-input]").first().tap();
  await page.locator('.keypad-key[data-key="7"]').tap();
  const field = page.locator(".board-answer > .keypad-field");
  await expect(field).toHaveValue("7");
  const position = await scrolled(page);
  await handle.tap();
  await expect(field).toBeHidden();
  // A second tap can come immediately. The target must not travel over the composer.
  expect(await page.locator("#whiteboard").evaluate((board) => board.getAnimations().length)).toBe(0);
  await handle.tap();
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("7");
  expect(await scrolled(page)).toBe(position);
  await expect(field).toBeInViewport();
  expect((await watch(page)).answered).toEqual([]);
  await context.close();
});

test("a number line's point and an inequality's follow a finger along the line, and a finger that drifts up keeps the point", async ({ browser }, info) => {
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL);
  await shows(page, LINE);
  const slider = page.locator(".board-answer-line");
  await touchDrag(cdp, page, await onLine(page, 0.5, LINE), await onLine(page, 1.5, LINE));
  expect(await cancelled(page)).toEqual([]);
  await expect(slider).toHaveAttribute("aria-valuenow", "1.5");
  const start = await onLine(page, 1.5, LINE), end = await onLine(page, 0.5, LINE);
  await touchDrag(cdp, page, start, { x: end.x, y: end.y - 25 });
  expect(await cancelled(page)).toEqual([]);
  await expect(slider).toHaveAttribute("aria-valuenow", "0.5");
  expect((await sent(page)).state).toEqual({ value: 0.5 });

  await shows(page, INEQUALITY);
  await touchDrag(cdp, page, await onLine(page, 3, INEQUALITY), await onLine(page, 5, INEQUALITY));
  expect(await cancelled(page)).toEqual([]);
  await expect(slider).toHaveAttribute("aria-valuenow", "5");
  expect((await sent(page)).state).toEqual({ value: 5, rel: "ge" });
  await context.close();
});

test("a coordinate plane's point is put down with a tap and dragged on with a finger", async ({ browser }, info) => {
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL);
  await shows(page, PLANE);
  await touchTap(cdp, page, await onPlane(page, [-2, -1]));
  await touchTap(cdp, page, await onPlane(page, [2, 3]));
  await touchDrag(cdp, page, await onPlane(page, [2, 3]), await onPlane(page, [4, 1]));
  expect(await cancelled(page)).toEqual([]);
  expect((await sent(page)).state).toEqual({ coords: [[-2, -1], [4, 1]] });
  await context.close();
});

test("a plot's bar is dragged up its column by a finger, and the board does not scroll for it", async ({ browser }, info) => {
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL);
  await shows(page, BARS);
  // The plot's band: from 16 units over its top to 24 under its axis (widgets/plot-values.ts).
  const band = await page.locator(".board-answer-plot .board-hit").evaluate((rect) =>
    ["x", "y", "width", "height"].map((name) => Number(rect.getAttribute(name))));
  const top = band[1] + 16, base = band[1] + band[3] - 24;
  const column = band[0] + (band[2] / 3) * 1.5;
  const before = await scrolled(page);
  await touchDrag(cdp, page, await screenAt(page, column, base - (0.3 / 8) * (base - top)), await screenAt(page, column, base - (6 / 8) * (base - top)));
  expect(await cancelled(page)).toEqual([]);
  await expect(page.locator(".board-answer-plot [role=slider]").nth(1)).toHaveAttribute("aria-valuenow", "6");
  expect(await scrolled(page)).toBe(before);
  expect((await sent(page)).state).toEqual({ values: [0, 6, 0] });
  await context.close();
});

test("a sorter's, an orderer's, a categorizer's and a matcher's cards are dragged by a finger", async ({ browser }, info) => {
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL);
  const spot = (id: string) => middle(page, `[data-spot="${id}"] .board-hit`);
  const drags: [object, string, string, Record<string, unknown>][] = [
    // «1/4» to the front, the others closing up behind it.
    [SORTER, "p3", "p0", { cards: ["1/4", "3/4", "1/2", "5/8"] }],
    // The bank's first card to the row's first place.
    [ORDERER, "b0", "r0", { cards: ["12"] }],
    // «20» into «pares».
    [CATEGORIZER, "c2", "x0", { bins: [["20"], []] }],
    // The bottom row's second card onto its first: the two change places.
    [MATCHER, "u1", "u0", { right: ["0,5", "0,75", "0,25"] }],
  ];
  for (const [visual, from, to, state] of drags) {
    await shows(page, visual);
    await touchDrag(cdp, page, await spot(from), await spot(to), 16);
    expect(await cancelled(page), JSON.stringify(visual)).toEqual([]);
    expect((await sent(page)).state, JSON.stringify(visual)).toEqual(state);
  }
  await context.close();
});

test("the ruler follows a finger, and the protractor's arm is swung round by one", async ({ browser }, info) => {
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL);
  await shows(page, TRIANGLE);
  const zero = () => page.locator('[data-tool="ruler"] line[data-mark="0"]').evaluate((line) => ({ x: Number(line.getAttribute("x1")), y: Number(line.getAttribute("y1")) }));
  const scale = await page.evaluate(() => document.querySelector<SVGSVGElement>("#board-drawing svg")!.getScreenCTM()!.a);
  const was = await zero();
  const body = await middle(page, '[data-tool="ruler"] [data-grip="move"]');
  await touchDrag(cdp, page, body, { x: body.x + 30, y: body.y - 40 });
  expect(await cancelled(page)).toEqual([]);
  const now = await zero();
  // Its 0 moved as far as the finger, in the drawing's units.
  expect(Math.abs(now.x - was.x - 30 / scale)).toBeLessThan(2);
  expect(Math.abs(now.y - was.y + 40 / scale)).toBeLessThan(2);

  await shows(page, CLOCK);
  const arm = page.locator(".board-arm");
  await expect(arm).toHaveAttribute("aria-valuenow", "0");
  const [cx, cy, tx, ty] = await page.locator(".board-arm line[data-arm]").evaluate((line) =>
    ["x1", "y1", "x2", "y2"].map((name) => Number(line.getAttribute(name))));
  // Anticlockwise from its 0, a radius out from the centre, as the protractor's scale reads 60°.
  const radius = Math.hypot(tx - cx, ty - cy) - 16, zeroAt = Math.atan2(ty - cy, tx - cx), sixty = zeroAt - Math.PI / 3;
  await touchDrag(cdp, page, await screenAt(page, tx, ty), await screenAt(page, cx + Math.cos(sixty) * radius, cy + Math.sin(sixty) * radius));
  expect(await cancelled(page)).toEqual([]);
  await expect(arm).toHaveAttribute("aria-valuenow", "60");
  await context.close();
});

for (const [name, viewport] of [
  ["a 360 × 740 phone", ANDROID], ["a 390 × 664 phone", IPHONE],
  ["a 667 × 375 phone", { width: 667, height: 375 }], ["a 560 × 320 phone", { width: 560, height: 320 }],
  ["a 901 × 640 touch screen", { width: 901, height: 640 }],
] as const) {
  test(`on ${name}, «Listo» is in sight as each widget shows, and the field a keypad writes in stays in sight`, async ({ browser }, info) => {
    const { context, page } = await phone(browser, info.project.use.baseURL, viewport);
    const hidden: string[] = [];
    for (const [family, visual] of FAMILIES) {
      await shows(page, visual);
      await page.locator(".board-answer-done").waitFor();
      if (await scrolled(page)) hidden.push(`the start of ${family}`);
      if (!(await inSight(page, ".board-answer-done"))) hidden.push(`«Listo» of ${family}`);
      if (!family.endsWith(".typed")) continue;
      const field = page.locator(".keypad-field");
      if (viewport.width === 901 && !(await inSight(page, '.keypad-key[data-key="7"]'))) hidden.push(`the first key of ${family}`);
      await page.locator('.keypad-key[data-key="7"]').tap({ timeout: 5000 });
      await expect(field).toHaveValue("7");
      // At the foot of the keypad the field must remain readable and the last key tappable.
      await page.locator("#board-drawing").evaluate((drawing) => { drawing.scrollTop = drawing.scrollHeight; });
      await frame(page);
      if (!(await inSight(page, '.keypad-key[data-key="back"]'))) hidden.push(`the last key of ${family}`);
      if (!(await inSight(page, ".keypad-field"))) hidden.push(`the field of ${family}, by the lower keys`);
      if (!(await inSight(page, ".board-answer-done"))) hidden.push(`«Listo» of ${family}, by the lower keys`);
      await page.locator('.keypad-key[data-key="back"]').tap({ timeout: 5000 });
      await expect(field).toHaveValue("");
    }
    expect(hidden).toEqual([]);
    // The page itself never scrolls: the board does, inside its frame.
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
    await context.close();
  });
}

// Regression: a board too short to show the field under its drawing (a 360 × 640 phone under its
// address bar) left a child with the drawing's box, which took no tap, and no key in sight; and in
// a laptop's short window (1366 × 768 under a browser's bars) nothing of the field or the keys
// showed under the drawing either.
test("on a short phone a finger on the drawing's box takes the field and brings the keys, a tablet's brings the last of them, and a laptop's short window shows them under the drawing", async ({ browser }, info) => {
  const typed = FAMILIES.find(([family]) => family === "numeric_input.typed")![1];
  const cells = FAMILIES.find(([family]) => family === "table.cells")![1];
  const box = "#board-drawing svg [data-input]", field = ".board-answer > .keypad-field";
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL, { width: 360, height: 584 });
  await shows(page, typed);
  await page.locator(".board-answer-done").waitFor();
  // As it shows: the drawing with its box, and «Listo». The board has no room for the field under them.
  expect(await inSight(page, ".board-answer-done")).toBe(true);
  expect(await inSight(page, box)).toBe(true);
  expect(await inSight(page, field)).toBe(false);
  await touchTap(cdp, page, await middle(page, box));
  await expect(page.locator(field)).toBeFocused();
  expect(await inSight(page, field)).toBe(true);
  for (const key of ["7", "8", "9", "4", "5", "6"]) expect(await inSight(page, `.keypad-key[data-key="${key}"]`), key).toBe(true);
  // The keys write under a finger with the field in sight, down to the fraction's bar, and «Listo» sends it.
  for (const key of ["3", "over", "4"]) {
    await page.locator(`.keypad-key[data-key="${key}"]`).scrollIntoViewIfNeeded();
    await touchTap(cdp, page, await middle(page, `.keypad-key[data-key="${key}"]`));
    expect(await inSight(page, field), key).toBe(true);
  }
  await expect(page.locator(field)).toHaveValue("3/4");
  expect(await inSight(page, ".board-answer-done")).toBe(true);
  // A send that fails says so over «Listo», in sight: at the panel's end it was under the keys.
  await page.evaluate(() => { (window as unknown as { watch: Watch }).watch.fails = true; });
  await touchTap(cdp, page, await middle(page, ".board-answer-done"));
  await expect(page.locator(".board-answer-note")).toHaveText(/Listo/);
  expect(await inSight(page, ".board-answer-note")).toBe(true);
  expect(await inSight(page, ".board-answer-done")).toBe(true);
  await page.evaluate(() => { (window as unknown as { watch: Watch }).watch.fails = false; });
  expect((await sent(page)).state).toEqual({ text: "3/4" });
  // A table: a finger on its second box takes that box's field, with a key under it.
  await shows(page, cells);
  await page.locator(".board-answer-done").waitFor();
  await touchTap(cdp, page, await middle(page, `${box}[data-blank="1"]`));
  await expect(page.locator(".answer-cells .keypad-field").nth(1)).toBeFocused();
  expect(await inSight(page, ".answer-cells input.keypad-field:nth-of-type(2)")).toBe(true);
  expect(await inSight(page, '.keypad-key[data-key="7"]')).toBe(true);
  expect(await cancelled(page)).toEqual([]);
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
  await context.close();

  // A tablet held upright: the drawing leaves the field and the digits room under it as it comes,
  // and a finger brings the rest of the keys, down to the one that erases, with the box still in sight.
  const tablet = await phone(browser, info.project.use.baseURL, { width: 768, height: 1024 });
  await shows(tablet.page, typed);
  await tablet.page.locator(".board-answer-done").waitFor();
  for (const one of [box, field, ...["7", "4", "1", "0"].map((key) => `.keypad-key[data-key="${key}"]`), ".board-answer-done"]) expect(await inSight(tablet.page, one), one).toBe(true);
  expect(await inSight(tablet.page, '.keypad-key[data-key="back"]')).toBe(false);
  await touchTap(tablet.cdp, tablet.page, await middle(tablet.page, box));
  await expect(tablet.page.locator(field)).toBeFocused();
  for (const one of [box, field, ...["7", "over", "back"].map((key) => `.keypad-key[data-key="${key}"]`), ".board-answer-done"]) expect(await inSight(tablet.page, one), one).toBe(true);
  await tablet.context.close();

  // A laptop's short window: the field and the first row of keys show under the drawing as it comes.
  const desk = await newContext(browser, { baseURL: info.project.use.baseURL, viewport: { width: 1366, height: 625 } });
  const wide = await desk.newPage();
  await session(wide);
  await shows(wide, typed);
  await wide.locator(".board-answer-done").waitFor();
  for (const one of [field, '.keypad-key[data-key="7"]', ".board-answer-done", box]) expect(await inSight(wide, one), one).toBe(true);
  // A click on the drawing's box takes the field and moves nothing: a mouse has a keyboard beside it.
  // The mouse itself, at the box's middle: a locator's click that finds the drawing still coming in
  // tries again after scrolling the board to it, and that scroll of its own would be counted here.
  const at = await middle(wide, box);
  await wide.mouse.click(at.x, at.y);
  await expect(wide.locator(field)).toBeFocused();
  expect(await scrolled(wide)).toBe(0);
  await wide.keyboard.type("0,75");
  await expect(wide.locator(field)).toHaveValue("0,75");
  await desk.close();
});

test("on a phone, the steps' strip of «Repetir» has targets of 44 px, and «Volver al directo» is in sight and goes back", async ({ browser }, info) => {
  const { context, page, cdp } = await phone(browser, info.project.use.baseURL, IPHONE);
  await shows(page, CIRCLE);
  await shows(page, LINE);
  await touchTap(cdp, page, await middle(page, "#tools-tab"));
  await touchTap(cdp, page, await middle(page, '#tools [data-tool="replay"]'));
  await expect(page.locator("#board-controls")).toBeVisible();
  const small = await page.locator("#board-controls").evaluate((strip) =>
    [...strip.querySelectorAll<HTMLElement>("button, select")].flatMap((control) => {
      const { width, height } = control.getBoundingClientRect();
      return width > 0 && (width < 44 || height < 44) ? [`#${control.id} ${Math.round(width)}×${Math.round(height)}`] : [];
    }));
  expect(small).toEqual([]);
  expect(await inSight(page, "#board-live")).toBe(true);
  await touchTap(cdp, page, await middle(page, "#board-live"));
  await expect(page.locator("#board-controls")).toBeHidden();
  await expect(page.locator(".board-answer-line")).toBeVisible();
  await context.close();
});
