// The session's screen in a session (FIGMA.md D55): the whiteboard's tab and its tools, each
// reaching the control the page already has for it, the camera on the board, the bar to talk,
// «Terminar» within reach whatever the board shows, «Modo tinta» for the team only, and the
// phone's order with the board at its full size. The page is the built one, served by the
// tests' server; the room is the eval's stand-in (evals/board/stand-in-room.ts), moved by hand,
// and the account, the session and the drawings are invented. Once, in Chromium: the layout in
// every browser is session-layout.spec.ts.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test, type Page } from "@playwright/test";

// The stand-in for session-client.js, its types stripped as the eval strips them.
const standIn = readFile(new URL("../../evals/board/stand-in-room.ts", import.meta.url), "utf8").then((source) => stripTypeScriptTypes(source));

const SESSION = { session_id: "00000000-0000-4000-8000-000000000001", serverUrl: "wss://stand-in.invalid", token: "stand-in", engine: false, expiresInSeconds: 1200 };
const CIRCLE = { kind: "fraction_circle", title: "Tres octavos", fractions: [{ numerator: 3, denominator: 8, labelled: false }] };
const LINE = { kind: "number_line", from: 0, to: 2, step: 0.5, respond: { mode: "point", snapDivisions: 2 } };
// How large the board is drawn on the smallest phone the page supports (PHONE_SCALE, visuals/design.ts).
const PHONE_SCALE = 0.396;

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
// Each test opens a session through the lobby, as a student does: that alone is most of its time.
test.describe.configure({ timeout: 90_000 });

type Options = { language?: string; team?: boolean; tutor?: Record<string, string>; width?: number; height?: number };

/** A session with its tutor in and one line said, at a laptop's size unless another is given. */
async function session(page: Page, { language = "es", team = false, tutor = {}, width = 1280, height = 800 }: Options = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => {
    // A microphone with nothing in it, so A05 lets the session start; and a printer that only counts.
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", { value: async () => new MediaStream() });
    const counted = window as unknown as { printed: number };
    counted.printed = 0;
    window.print = () => {
      counted.printed += 1;
    };
  });
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/step", (route) => route.fulfill({ status: 409, json: { error: "not_engine" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: SESSION }));
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { signed_in: true, team, students: [{ id: "synthetic", name: "Prueba", language }] } }),
  );
  // The server names each of its files with its fingerprint: the stand-in answers for the client's, whatever it is.
  await page.route(/\/session-client\.js(\?|$)/, async (route) => route.fulfill({ contentType: "text/javascript", body: await standIn }));
  await page.goto("./", { waitUntil: "load" });
  await page.locator(".student-go").first().click();
  await page.locator("#join:enabled").waitFor();
  await page.waitForFunction(() => document.getElementById("lobby-mic")?.getAttribute("aria-pressed") === "true");
  // A05 ignores taps for 1.2 s after it shows (D20). Its faces keep moving, which on a slow
  // machine never looks still to a pointer: the button is pressed as a keyboard presses it.
  await page.waitForTimeout(1300);
  await page.evaluate(() => document.getElementById("join")?.click());
  await page.waitForFunction(() => document.documentElement.dataset.screen === "session" && "standIn" in window);
  await page.evaluate((attributes) => window.standIn.tutorJoins(attributes), { "aule.turns": "manual", "aule.photos": "stream", ...tutor });
  await page.locator("#talk:not([hidden])").waitFor();
  // A student's screen ignores taps for a moment after it shows (D20).
  await page.waitForTimeout(500);
  await page.evaluate(() => window.standIn.says("Mira la pizarra."));
  await page.locator('#transcript li[data-who="tutor"]').waitFor();
}

const shows = async (page: Page, visual: object) => {
  await page.evaluate((drawing) => window.standIn.shows(drawing as never), visual);
  await page.waitForFunction(() => document.getElementById("stage")?.dataset.shows === "drawing");
};
const tab = (page: Page) => page.locator("#tools-tab");
const tool = (page: Page, name: string) => page.locator(`#tools [data-tool="${name}"]`);

/** Whether a press on `selector` reaches it: whole on the screen, and nothing over its middle. */
const reached = (page: Page, selector: string) =>
  page.evaluate((query) => {
    const element = document.querySelector(query);
    if (!element) return false;
    const { left, top, right, bottom } = element.getBoundingClientRect();
    if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight || right <= left) return false;
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return hit !== null && (hit === element || element.contains(hit));
  }, selector);

/** The scale at which the board's 800 × 480 is drawn. */
const scale = (page: Page) =>
  page.evaluate(() => {
    const svg = document.querySelector<SVGSVGElement>("#board-drawing svg");
    if (!svg) return 0;
    const { width, height } = svg.getBoundingClientRect();
    return Math.min(width / svg.viewBox.baseVal.width, height / svg.viewBox.baseVal.height);
  });

test("the tab opens the tools over the board, and each tool reaches the control the page already has for it", async ({ page }) => {
  await session(page);
  const panel = page.locator("#tools");
  // A disclosure: the tab names what it opens and says whether it is open.
  await expect(tab(page)).toHaveText("Herramientas");
  await expect(tab(page)).toHaveAttribute("aria-expanded", "false");
  await expect(tab(page)).toHaveAttribute("aria-controls", "tools");
  await expect(panel).toBeHidden();
  await tab(page).click();
  await expect(panel).toBeVisible();
  await expect(tab(page)).toHaveText("Ocultar");
  await expect(tab(page)).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("group", { name: "Herramientas" })).toBeVisible();
  // Six magnets, three to a row, each a button with its word and a small hand's size.
  const magnets = panel.locator(".magnet");
  await expect(magnets).toHaveText(["Cámara", "Subir una foto", "Repetir", "Agrandar", "Imprimir", "Salir"]);
  const boxes = await magnets.evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
  expect(new Set(boxes.slice(0, 3).map((box) => Math.round(box.y))).size).toBe(1);
  expect(new Set(boxes.slice(3).map((box) => Math.round(box.y))).size).toBe(1);
  expect(boxes[3].y).toBeGreaterThan(boxes[0].y + boxes[0].height - 1);
  for (const box of boxes) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(56);
  // With nothing on the board yet, what acts on its steps waits in its place and cannot be pressed.
  for (const name of ["replay", "expand", "print"]) await expect(tool(page, name)).toBeDisabled();
  for (const name of ["camera", "upload", "exit"]) await expect(tool(page, name)).toBeEnabled();
  // «Modo tinta» is the team's: not on a family's screen (D32).
  await expect(page.locator("#device")).toBeHidden();
  await expect(page.getByRole("button", { name: /tinta|ink/i })).toHaveCount(0);
  // The tab again puts them away. By keyboard: Enter opens them, Tab goes into them, Escape
  // closes them and the keyboard's place is the tab again.
  await tab(page).click();
  await expect(panel).toBeHidden();
  await tab(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(tool(page, "camera")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(tab(page)).toBeFocused();

  await shows(page, CIRCLE);
  await shows(page, { ...CIRCLE, title: "Tres de ocho", fractions: [{ numerator: 3, denominator: 8, labelled: true }] });
  const open = async (name: string) => {
    await tab(page).click();
    // What is under the open tools is out of reach.
    await expect(page.locator("#board")).toBeHidden();
    await expect(tool(page, name)).toBeEnabled();
    return tool(page, name);
  };
  // «Subir una foto»: the page's own file picker.
  const chooser = page.waitForEvent("filechooser");
  await (await open("upload")).click();
  expect((await chooser).element()).toBeTruthy();
  await expect(panel).toBeHidden();
  await expect(page.locator("#board")).toBeVisible();
  // «Repetir»: the step in hand again, as a step of the board's history, with the steps' strip
  // inside the board under the drawing; «Volver al directo» puts the strip away.
  await expect(page.locator("#board-controls")).toBeHidden();
  await (await open("replay")).click();
  await expect(page.locator("#board-controls")).toBeVisible();
  await expect(page.locator("#board-position")).toHaveText(/2/);
  for (const id of ["board-prev", "board-toggle", "board-next", "board-speed", "board-live"]) await expect(page.locator(`#${id}`)).toBeVisible();
  for (const id of ["board-expand", "board-print"]) await expect(page.locator(`#${id}`)).toBeHidden();
  const strip = (await page.locator("#board-controls").boundingBox())!;
  const surface = (await page.locator(".work").boundingBox())!;
  expect(strip.y).toBeGreaterThanOrEqual(surface.y);
  expect(strip.y + strip.height).toBeLessThanOrEqual(surface.y + surface.height + 1);
  await page.locator("#board-prev").click();
  await expect(page.locator("#board-position")).toHaveText(/1/);
  await page.locator("#board-live").click();
  await expect(page.locator("#board-controls")).toBeHidden();
  // «Agrandar»: the board in its dialog, with the way back in it; Escape closes it.
  await (await open("expand")).click();
  await expect(page.locator("#board-focus")).toHaveAttribute("open", "");
  await expect(page.locator("#board-focus #stage")).toBeVisible();
  await expect(page.locator("#board-focus #board-expand")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#board-focus")).not.toHaveAttribute("open", "");
  await expect(page.locator("#whiteboard #stage")).toBeVisible();
  // «Imprimir»: the board's steps, sent to the printer.
  await (await open("print")).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  // «Salir»: the question «Terminar» asks, and «Seguir» goes back to the session.
  await (await open("exit")).click();
  await expect(page.locator("#end-confirm")).toHaveAttribute("open", "");
  await page.locator("#end-keep").click();
  await expect(page.locator("#end-confirm")).not.toHaveAttribute("open", "");
  await expect(panel).toBeHidden();
  await expect(tab(page)).toBeFocused();

  // «Cámara»: the camera opens on the board, with its title, its line, «Listo» and «Cancelar».
  await (await open("camera")).click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "camera");
  await expect(panel).toBeHidden();
  await expect(page.locator("#camera-title")).toHaveText("Toma la foto");
  await expect(page.locator("#camera-aim")).toHaveText("Muestra tu tarea a la cámara y toca «Listo».");
  // The line has the keyboard's place, right before «Listo»: Space there talks, and sends nothing.
  await expect(page.locator("#camera-aim")).toBeFocused();
  // All of it inside the board's surface, and «Listo» over the viewfinder.
  const view = (await page.locator("#camera-view").boundingBox())!;
  for (const id of ["camera-title", "camera-aim", "camera-view", "cam-send", "cam-cancel"]) {
    const box = (await page.locator(`#${id}`).boundingBox())!;
    expect(box.y, id).toBeGreaterThanOrEqual(surface.y);
    expect(box.y + box.height, id).toBeLessThanOrEqual(surface.y + surface.height + 1);
    expect(box.x, id).toBeGreaterThanOrEqual(surface.x);
    expect(box.x + box.width, id).toBeLessThanOrEqual(surface.x + surface.width + 1);
  }
  const send = (await page.locator("#cam-send").boundingBox())!;
  expect(send.y).toBeGreaterThan(view.y);
  expect(send.y + send.height).toBeLessThanOrEqual(view.y + view.height);
  expect(await reached(page, "#cam-send")).toBe(true);
  expect(await reached(page, "#cam-cancel")).toBe(true);
  // The tab is a plain button now: «Volver» turns the camera off, and the drawing comes back.
  await expect(tab(page)).toHaveText("Volver");
  expect(await tab(page).getAttribute("aria-expanded")).toBeNull();
  await tab(page).click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "drawing");
  await expect(page.locator("#cam-send")).toBeHidden();
  await expect(page.locator("#camera-title")).toBeHidden();
  await expect(tab(page)).toHaveText("Herramientas");
  await expect(tab(page)).toHaveAttribute("aria-expanded", "false");
  // «Cancelar» does the same.
  await (await open("camera")).click();
  await page.locator("#cam-cancel").click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "drawing");
});

test("one wide bar under the board talks, held by a pointer or the space bar, and «Terminar» is one tap away whatever the board shows", async ({ page }) => {
  await session(page);
  // «Terminar» and the clock are in Aule's card, whole and under nothing.
  const within = async (what: string) => {
    expect(await reached(page, "#end"), `«Terminar» ${what}`).toBe(true);
    const card = (await page.locator("#avatar-card").boundingBox())!;
    for (const id of ["end", "clock"]) {
      const box = (await page.locator(`#${id}`).boundingBox())!;
      expect(box.y, `${id} ${what}`).toBeGreaterThanOrEqual(card.y);
      expect(box.y + box.height, `${id} ${what}`).toBeLessThanOrEqual(card.y + card.height);
      expect(box.x + box.width, `${id} ${what}`).toBeLessThanOrEqual(card.x + card.width);
    }
  };
  await expect(page.locator("#clock")).toBeVisible();
  await within("with an empty board");
  await shows(page, CIRCLE);
  await within("with a drawing");

  const talk = page.locator("#talk");
  await expect(talk).toHaveText("Mantén pulsado para hablar (o la barra espaciadora)");
  const bar = (await talk.boundingBox())!;
  const board = (await page.locator("#whiteboard").boundingBox())!;
  expect(bar.y).toBeGreaterThanOrEqual(board.y + board.height);
  expect(Math.abs(bar.x - board.x)).toBeLessThan(2);
  expect(Math.abs(bar.width - board.width)).toBeLessThan(2);
  expect(bar.height).toBeGreaterThanOrEqual(60);
  // Held, it listens; let go, it does not.
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await expect(talk).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#tutor-state")).toHaveText("Te escucho");
  await page.mouse.up();
  await expect(talk).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#tutor-state")).toHaveText("Tu turno");
  // The space bar holds it too, wherever the keyboard is: on the board's tab, just used, it
  // talks and opens nothing.
  await tab(page).click();
  await tab(page).click();
  await expect(tab(page)).toBeFocused();
  await page.keyboard.down("Space");
  await expect(talk).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.up("Space");
  await expect(talk).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#tools")).toBeHidden();

  await shows(page, LINE);
  await page.locator(".board-answer-done").waitFor();
  await within("with a widget to answer on");
  await tab(page).click();
  await within("with the tools open");
  await tool(page, "camera").click();
  await page.locator("#cam-send").waitFor();
  await within("with the camera on the board");
  // One tap asks «¿Terminamos por hoy?», as it always did.
  await page.locator("#end").click();
  await expect(page.locator("#end-confirm")).toHaveAttribute("open", "");
});

test("«Modo tinta» is among the tools for Aule's team, and shows the drawing in the device's four greys", async ({ page }) => {
  await session(page, { team: true });
  await shows(page, CIRCLE);
  await expect(page.locator("#device")).toBeHidden();
  await tab(page).click();
  const ink = page.locator("#tools #device");
  await expect(ink).toBeVisible();
  await expect(ink).toHaveAttribute("aria-pressed", "false");
  await ink.click();
  await expect(ink).toHaveAttribute("aria-pressed", "true");
  await tab(page).click();
  // The drawing as the device's panel shows it, as before.
  await expect(page.locator("#board")).toHaveClass(/\bdevice\b/);
  expect(await page.locator("#board svg").evaluate((svg) => getComputedStyle(svg).filter)).toContain("four-greys");
  await tab(page).click();
  await page.locator("#tools #device").click();
  await tab(page).click();
  await expect(page.locator("#board")).not.toHaveClass(/\bdevice\b/);
});

test("on a phone: Aule's card, the board, the conversation and the bar to talk, in that order, and the board is not made smaller", async ({ page }) => {
  await session(page, { width: 360, height: 740 });
  const tops = () =>
    page.evaluate(() => ["avatar-card", "whiteboard", "transcript", "type", "talk"].map((id) => Math.round(document.getElementById(id)!.getBoundingClientRect().top)));
  const fits = async (what: string) => {
    const order = await tops();
    expect([...order].sort((a, b) => a - b), what).toEqual(order);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), what).toBeLessThanOrEqual(360);
    for (const selector of ["#talk", "#typed", "#end", "#tools-tab"]) expect(await reached(page, selector), `${selector} ${what}`).toBe(true);
  };
  await fits("with an empty board");
  // A drawing with its hint under it («Toca una parte…»): the hint has a row of its own.
  await shows(page, CIRCLE);
  await expect(page.locator("#board figcaption")).toBeVisible();
  expect(await scale(page)).toBeGreaterThanOrEqual(PHONE_SCALE);
  await fits("with a drawing and its hint");
  // Aule's latest line is beside its face: a copy, which a screen reader is not read twice.
  await expect(page.locator("#tutor-line")).toHaveText("Mira la pizarra.");
  await expect(page.locator("#tutor-line")).toHaveAttribute("aria-hidden", "true");
  // A widget's «Listo» under the drawing takes nothing from it either, and is on the screen.
  await shows(page, LINE);
  await page.locator(".board-answer-done").waitFor();
  expect(await scale(page)).toBeGreaterThanOrEqual(PHONE_SCALE);
  expect(await reached(page, ".board-answer-done")).toBe(true);
  await fits("with a widget's «Listo»");
  // The tools fit the board, three to a row, a finger's size each.
  await tab(page).click();
  const magnets = await page.locator("#tools .magnet").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
  const panel = (await page.locator("#tools").boundingBox())!;
  for (const box of magnets) {
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
    expect(box.y).toBeGreaterThanOrEqual(panel.y);
    expect(box.y + box.height).toBeLessThanOrEqual(panel.y + panel.height + 1);
  }
  expect(await page.locator("#tools").evaluate((tools) => tools.scrollHeight - tools.clientHeight)).toBeLessThanOrEqual(0);
  expect(await reached(page, "#end"), "«Terminar» with the tools open").toBe(true);
});

test("the tools, the tab, the camera's title and the bar are in the student's language", async ({ page }) => {
  await session(page, { language: "en" });
  await shows(page, CIRCLE);
  await expect(page.locator("#talk")).toHaveText("Hold to talk (or the space bar)");
  await expect(tab(page)).toHaveText("Tools");
  await tab(page).click();
  await expect(tab(page)).toHaveText("Hide");
  await expect(page.getByRole("group", { name: "Tools" })).toBeVisible();
  await expect(page.locator("#tools .magnet")).toHaveText(["Camera", "Upload a photo", "Replay", "Enlarge", "Print", "Leave"]);
  await tool(page, "camera").click();
  await expect(page.locator("#camera-title")).toHaveText("Take the photo");
  await expect(tab(page)).toHaveText("Back");
  await expect(page.locator("#cam-send")).toHaveText("Done");
});
