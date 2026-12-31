// The session's screen in a session (FIGMA.md D58): the whiteboard's tab and its tools, each
// reaching the control the page already has for it, the camera on the board, the bar to talk
// with the box to type in on its row, «Salir» as the way out of a session, what the page has to
// say floating over the board, no «Modo tinta» for the team either, and the phone's order with
// the board at its full size. The page is the built one, served by the tests' server; the room is
// the eval's stand-in (evals/board/stand-in-room.ts), moved by hand, and the account, the
// session and the drawings are invented. Once, in Chromium: the layout in every browser is
// session-layout.spec.ts.
import { expect, newContext, test, type Page } from "./playwright.ts";
import { capture } from "./captures.ts";
import { session } from "./live-session.ts";

const CIRCLE = { kind: "fraction_circle", title: "Tres octavos", fractions: [{ numerator: 3, denominator: 8, labelled: false }] };
const LINE = { kind: "number_line", from: 0, to: 2, step: 0.5, respond: { mode: "point", snapDivisions: 2 } };
// How large the board is drawn on the smallest phone the page supports (PHONE_SCALE, visuals/design.ts).
const PHONE_SCALE = 0.396;

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
// Each test opens a session through the lobby, as a student does: that alone is most of its time.
test.describe.configure({ timeout: 90_000 });

test("after starting by typing, a refused microphone stays off and can be tried again (#685)", async ({ page }) => {
  await session(page, { typing: true });
  await page.evaluate(() => {
    const give = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: give });
      throw new DOMException("synthetic refusal", "NotAllowedError");
    }, configurable: true });
  });
  const mic = page.locator("#mic");
  await mic.click();
  await expect(page.getByRole("alert")).toHaveText("Para hablar, permite el acceso al micrófono en tu navegador.");
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#talk")).toBeHidden();
  await expect(page.locator("#typed")).toBeEditable();
  await mic.click();
  await expect(page.locator("#talk")).toBeEnabled();
  await expect(page.locator("#talk")).toBeVisible();
  await expect(mic).toBeHidden();
  await expect(page.locator("#message")).toBeHidden();
});

const shows = async (page: Page, visual: object) => {
  await page.evaluate((drawing) => window.standIn.shows(drawing as never), visual);
  await page.waitForFunction(() => document.getElementById("stage")?.dataset.shows === "drawing");
};
const tab = (page: Page) => page.locator("#tools-tab");
const tool = (page: Page, name: string) => page.locator(`#tools [data-tool="${name}"]`);

// Regression: #672. Synthetic first-meeting questions arrive through the room and the platform.
// The second question used to disappear on the next poll, and the last drawing stayed after a pause.
test("the board follows screening exercises and clears on pause without a refresh", async ({ page }) => {
  const question = (statement: string) => ({
    mode: "tamizaje", statement, visual: { kind: "exercise" as const, lines: [statement] },
    asks_answer: false, asks_explanation: false,
  });
  const first = question("32 + 15 = ?");
  const second = question("18 − 9 = ?");
  let card: { mode: string; title?: string; statement: string; visual: object | null; asks_answer: boolean } | null = first;
  await session(page, { firstRun: true, step: () => ({ stage: "t2", card }) });
  const tip = page.locator("#talk-coach");
  const drawing = page.locator("#board-drawing svg");
  await page.evaluate((visual) => window.standIn.shows(visual), first.visual);
  await expect(drawing).toContainText("32 + 15");
  await expect(drawing).toHaveAccessibleName(`Ejercicio. ${first.statement}`);
  await expect(page.locator("#card")).toBeHidden();
  await expect(tip).toBeEmpty();

  await page.evaluate((visual) => window.standIn.shows(visual), second.visual);
  await expect(drawing).toContainText("18 − 9");
  card = second;
  const poll = () => page.waitForResponse((response) => response.url().endsWith("/api/step"));
  await poll();
  await poll();
  await expect(drawing).toContainText("18 − 9");
  await expect(drawing).not.toContainText("32 + 15");
  await expect(drawing).toHaveAccessibleName(`Ejercicio. ${second.statement}`);
  await expect(page.locator("#answer")).toBeHidden();

  card = null;
  await expect(drawing).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator("#board")).toBeHidden();
  await expect(page.locator("#board-position")).toHaveText("Paso 2 de 2");
  await expect(tip).toHaveText("Mantenlo pulsado y luego suelta.");

  // A spoken cue with different words can miss the drawing altogether. Two polls
  // of the same question while listening bring back the text without an empty stage.
  card = { ...first, statement: "24 × 3 = ?", visual: null };
  await page.evaluate(() => window.standIn.says("Multiplica veinticuatro por tres."));
  await expect(page.locator("#card-statement")).toHaveText(card.statement, { timeout: 12_000 });
  await expect(page.locator("#card-statement")).toBeInViewport();
  await expect(page.locator("#stage")).toBeHidden();
  await expect(tip).toBeEmpty();
  await expect(page.locator("#answer")).toBeHidden();

  // A room drawing which then moves to a graded card is one step in the history.
  const next = question("49 + 17 = ?");
  await page.evaluate((visual) => window.standIn.shows(visual), next.visual);
  await expect(drawing).toContainText("49 + 17");
  card = { mode: "etapa2", title: "Práctica", statement: next.statement, visual: null, asks_answer: true };
  await expect(page.locator("#answer")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("#card-statement")).toHaveText(next.statement);
  await expect(drawing).toHaveCount(0);
  await expect(page.locator("#board-position")).toHaveText("Paso 4 de 4");
});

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
  // Six square tiles in the owner's order, three to a row and 16 px apart, each a button 104 px a
  // side with its icon and its word inside it.
  const tiles = panel.locator(".board-tool");
  await expect(tiles).toHaveText(["Cámara", "Imprimir", "Repetir", "Agrandar", "Subir una foto", "Salir"]);
  const boxes = await tiles.evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
  expect(new Set(boxes.slice(0, 3).map((box) => Math.round(box.y))).size).toBe(1);
  expect(new Set(boxes.slice(3).map((box) => Math.round(box.y))).size).toBe(1);
  for (const box of boxes) expect([Math.round(box.width), Math.round(box.height)]).toEqual([104, 104]);
  expect(Math.round(boxes[1].x - boxes[0].x - boxes[0].width)).toBe(16);
  expect(Math.round(boxes[3].y - boxes[0].y - boxes[0].height)).toBe(16);
  const inside = await tiles.evaluateAll((all) =>
    all.every((tile) => {
      const outer = tile.getBoundingClientRect();
      return [...tile.children].every((part) => {
        const box = part.getBoundingClientRect();
        return box.width > 0 && box.left >= outer.left && box.right <= outer.right && box.top >= outer.top && box.bottom <= outer.bottom;
      });
    }),
  );
  expect(inside, "each tile's icon and word are inside it").toBe(true);
  // The six are in the middle of the board's surface.
  const whole = (await page.locator(".work").evaluate((work) => work.getBoundingClientRect().toJSON())) as { x: number; y: number; width: number; height: number };
  expect(Math.abs(boxes[1].x + boxes[1].width / 2 - (whole.x + whole.width / 2))).toBeLessThan(1.5);
  expect(Math.abs((boxes[0].y + boxes[3].y + boxes[3].height) / 2 - (whole.y + whole.height / 2))).toBeLessThan(1.5);
  // With nothing on the board yet, what acts on its steps waits in its place and cannot be pressed.
  for (const name of ["replay", "expand", "print"]) await expect(tool(page, name)).toBeDisabled();
  for (const name of ["camera", "upload", "exit"]) await expect(tool(page, name)).toBeEnabled();
  // No «Modo tinta» (D69): a family never had it, and the team's session is below.
  await expect(page.locator("#device")).toHaveCount(0);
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
  // «Salir»: the question «Terminar» asks, and «Seguir» goes back to the session. «Terminar» itself
  // is in the page for «Salir» to press, and nothing shows it.
  await expect(page.locator("#end")).toBeHidden();
  await (await open("exit")).click();
  await expect(page.locator("#end-confirm")).toHaveAttribute("open", "");
  await page.locator("#end-keep").click();
  await expect(page.locator("#end-confirm")).not.toHaveAttribute("open", "");
  await expect(panel).toBeHidden();
  await expect(tab(page)).toBeFocused();

  // «Cámara»: the camera opens on the board, with its title, its line, «Listo» and «Cancelar».
  const frame = () => page.locator("#whiteboard").evaluate((board) => getComputedStyle(board).backgroundColor);
  const grey = await frame();
  await (await open("camera")).click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "camera");
  await expect(panel).toBeHidden();
  await expect(page.locator("#camera-title")).toHaveText("Toma la foto");
  await expect(page.locator("#camera-title")).toHaveCSS("text-transform", "uppercase");
  await expect(page.locator("#camera-aim")).toHaveText("Muestra tu tarea a la cámara y toca «Listo».");
  // The line has the keyboard's place, right before «Listo»: Space there talks, and sends nothing.
  await expect(page.locator("#camera-aim")).toBeFocused();
  // While the camera has it the board is a plain white panel, as the owner's sketch draws it.
  expect(grey).not.toBe("rgb(255, 255, 255)");
  expect(await frame()).toBe("rgb(255, 255, 255)");
  // All of it inside the board's surface: the title over the middle, what the camera sees 16 px
  // from the surface's edges, and under it «Listo» and «Cancelar», side by side.
  const view = (await page.locator("#camera-view").boundingBox())!;
  for (const id of ["camera-title", "camera-aim", "camera-view", "cam-send", "cam-cancel"]) {
    const box = (await page.locator(`#${id}`).boundingBox())!;
    expect(box.y, id).toBeGreaterThanOrEqual(surface.y);
    expect(box.y + box.height, id).toBeLessThanOrEqual(surface.y + surface.height + 1);
    expect(box.x, id).toBeGreaterThanOrEqual(surface.x);
    expect(box.x + box.width, id).toBeLessThanOrEqual(surface.x + surface.width + 1);
  }
  // The surface's own edge is a pixel: 16 px in from it.
  expect(Math.round(view.x - surface.x)).toBe(17);
  expect(Math.round(surface.x + surface.width - view.x - view.width)).toBe(17);
  const title = (await page.locator("#camera-title").boundingBox())!;
  expect(title.y + title.height).toBeLessThanOrEqual(view.y);
  expect(Math.abs(title.x + title.width / 2 - (surface.x + surface.width / 2))).toBeLessThan(1.5);
  const send = (await page.locator("#cam-send").boundingBox())!;
  const cancel = (await page.locator("#cam-cancel").boundingBox())!;
  expect(send.y).toBeGreaterThanOrEqual(view.y + view.height);
  expect(cancel.x).toBeGreaterThan(send.x + send.width);
  expect(Math.abs(send.y + send.height / 2 - (cancel.y + cancel.height / 2))).toBeLessThan(1.5);
  expect(await reached(page, "#cam-send")).toBe(true);
  expect(await reached(page, "#cam-cancel")).toBe(true);
  // The tab is a plain button now: «Volver» turns the camera off, and the drawing comes back.
  await expect(tab(page)).toHaveText("Volver");
  expect(await tab(page).getAttribute("aria-expanded")).toBeNull();
  await tab(page).click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "drawing");
  await expect(page.locator("#cam-send")).toBeHidden();
  await expect(page.locator("#camera-title")).toBeHidden();
  expect(await frame()).toBe(grey);
  await expect(tab(page)).toHaveText("Herramientas");
  await expect(tab(page)).toHaveAttribute("aria-expanded", "false");
  // «Cancelar» does the same.
  await (await open("camera")).click();
  await page.locator("#cam-cancel").click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "drawing");
});

// Regression: with a tutor that does not read homework into a sheet, «Listo» published the camera,
// and its first frame could come after the tutor had stopped waiting for it.
test("«Listo» sends the tutor the picture the camera shows, as a photo", async ({ page }) => {
  await session(page);
  await shows(page, CIRCLE);
  await page.evaluate(() => window.standIn.answers("show_photo", () => "ok"));
  await tab(page).click();
  await tool(page, "camera").click();
  await expect(page.locator("#camera-view")).toBeVisible();
  // A synthetic camera frame, without access to a camera.
  await page.locator("#camera").evaluate(async (video: HTMLVideoElement) => {
    const source = document.createElement("canvas");
    source.width = 640;
    source.height = 480;
    video.srcObject = source.captureStream();
    source.getContext("2d")!.fillRect(0, 0, 640, 480);
    await video.play();
  });
  await expect.poll(() => page.locator("#camera").evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(640);
  await page.locator("#cam-send").click();
  await expect(page.locator('#transcript li[data-who="you"]')).toContainText("Mira mi trabajo.");
  const { asked, sent } = await page.evaluate(() => ({ asked: window.standIn.asked, sent: window.standIn.sent }));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ topic: "aule.photo", attributes: { width: "640", height: "480" }, bytes: 640 * 480 * 4 });
  expect(asked.filter((call) => call.method.startsWith("show_"))).toMatchObject([{ method: "show_photo", payload: sent[0].id }]);
  // The camera goes off, and the drawing comes back.
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "drawing");
});

test("a session on a script keeps its card on the board, offers no camera, and is left through the tools", async ({ page }) => {
  const card = { kind: "exercise", title: "El reto del domingo", lines: ["Se cuentan 10 cabezas y 28 patas."] };
  await session(page, { tutor: { "aule.show_work": "", "aule.board.v1": "", "aule.photos": "none", "aule.card": JSON.stringify(card) } });
  const drawing = page.locator("#board-drawing");
  await expect(drawing).toContainText(card.title);
  await expect(drawing).toContainText("28 patas");
  await tab(page).click();
  for (const name of ["camera", "upload"]) await expect(tool(page, name)).toBeDisabled();
  await expect(tool(page, "exit")).toBeEnabled();
});

// Sometimes the board does not follow the tutor to a new exercise by itself (app.ts, refreshBoard).
// "Actualizar pizarra", under the board's left corner, brings it up to date.
test("Actualizar pizarra brings the board to the newest drawing, by a tap or the keyboard, says so while it works and goes with the board", async ({ page }) => {
  await session(page);
  // A tutor from before the call: what the page can do alone, and nothing said of it.
  await page.evaluate(() => window.standIn.answers("board_refresh", async () => {
    throw Object.assign(new Error("Method not supported at destination"), { code: 1400 });
  }));
  // Each tap is a line of plain words for the server's log, as the page's reports are.
  const reported: string[] = [];
  await page.route("**/api/session/report", async (route) => {
    reported.push(route.request().postData() ?? "");
    await route.fulfill({ status: 204 });
  });
  const reloads = () => reported.filter((line) => line.startsWith("board reload"));
  const reload = page.locator("#board-reload");
  await expect(reload).toBeVisible();
  await expect(reload).toHaveText("Actualizar pizarra");
  await expect(reload).toHaveAccessibleName("Actualizar pizarra");
  await expect(reload).toHaveAttribute("aria-disabled", "false");
  expect(await reached(page, "#board-reload")).toBe(true);
  // A drawing the board took and does not show: the student went back over the step before
  // ("Repetir") and the tutor put up the next one meanwhile.
  await shows(page, CIRCLE);
  await tab(page).click();
  await tool(page, "replay").click();
  await expect(page.locator("#board-controls")).toBeVisible();
  await page.evaluate((drawing) => window.standIn.shows(drawing as never), LINE);
  await expect(page.locator("#board-position")).toHaveText("Paso 1 de 2");
  await expect(page.locator(".board-answer-done")).toHaveCount(0);
  await reload.click();
  await expect(reload).toHaveAttribute("aria-disabled", "true");
  await expect(reload).toHaveText("Actualizando…");
  await expect(page.locator("#board-controls")).toBeHidden();
  await page.locator(".board-answer-done").waitFor();
  await expect(reload).toHaveAttribute("aria-disabled", "false");
  await expect(reload).toHaveText("Actualizar pizarra");
  await expect.poll(reloads).toEqual([expect.stringMatching(/^board reload; tutor; reviewing yes; /)]);
  // By keyboard: right before the tab, with the page's focus ring, and it keeps the keyboard's place.
  await tab(page).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(reload).toBeFocused();
  await expect(reload).toHaveCSS("outline-style", "solid");
  await expect(reload).toHaveCSS("outline-width", "3px");
  await page.keyboard.press("Enter");
  await expect(reload).toHaveAttribute("aria-disabled", "true");
  await expect(reload).toBeFocused();
  await expect(reload).toHaveAttribute("aria-disabled", "false");
  await expect.poll(reloads).toEqual([expect.stringMatching(/^board reload; tutor; reviewing yes; /), expect.stringMatching(/^board reload; tutor; reviewing no; /)]);
  await page.locator(".board-answer-done").waitFor();
  await expect(page.locator("#message")).toBeHidden();
  // The tools and the camera take the board, and it goes with it.
  await tab(page).click();
  await expect(reload).toBeHidden();
  await tool(page, "camera").click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "camera");
  await expect(reload).toBeHidden();
  await tab(page).click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "drawing");
  await expect(reload).toBeVisible();
});

// Regression: the button drew again what the page already had and asked the tutor nothing, so a board
// that had missed the exercise stayed the same after every tap, and nobody told the child.
for (const { name, width, height, language } of [
  { name: "desktop", width: 1280, height: 800, language: "es" }, { name: "phone", width: 390, height: 844, language: "es" }, { name: "english", width: 390, height: 844, language: "en" },
]) {
  test(`Actualizar pizarra asks the tutor for the board and tells the child what came of it: ${name}`, async ({ page }, info) => {
    const es = language === "es";
    await session(page, { width, height, language });
    const reload = page.locator("#board-reload"), message = page.locator("#message"), drawing = page.locator("#board-drawing");
    const exercise = (line: string) => ({ kind: "exercise", lines: [line] });
    await page.evaluate(async (visual) => {
      const { view } = await window.standIn.board({ read: true });
      await window.standIn.board({ expect: view!.revision, replace: visual });
    }, exercise("7 × 6 = ?"));
    await expect(drawing).toContainText("7 × 6");
    const asked = () => page.evaluate(() => window.standIn.asked.filter(({ method }) => method === "board_refresh").map(({ payload }) => JSON.parse(payload)));
    const heard = () => page.locator('#transcript li:not([data-who="tutor"])').count();
    const before = await heard();

    // The tutor puts up the exercise it is asking, which the board had missed, and only then answers.
    await page.evaluate((visual) => window.standIn.answers("board_refresh", async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const { view } = await window.standIn.board({ read: true });
      const { applied } = await window.standIn.board({ expect: view!.revision, replace: visual });
      return JSON.stringify({ board: applied ? "sent" : "unavailable" });
    }), exercise("8 × 9 = ?"));
    const up = await page.evaluate(async () => (await window.standIn.board({ read: true })).view!.revision);
    await reload.click();
    const working = es ? "Actualizando…" : "Refreshing…";
    await expect(reload).toHaveAccessibleName(working);
    if (name === "desktop") {
      // Its own words say it, and a second tap asks nothing. Forced: Playwright would wait for the
      // button to be one that can be pressed.
      await expect(page.locator("#board-reload-label")).toHaveText(working);
      await reload.click({ force: true });
    } else await expect(message).toHaveText(working);
    if (es) await capture(page, info, `board-refresh-working-${name}`);
    // It works until the answer comes, longer than the least it shows.
    await page.waitForTimeout(400);
    await expect(reload).toHaveAttribute("aria-disabled", "true");
    await expect(message).toHaveText(es ? "Listo, ya está en tu pizarra." : "Done, it is on your board.");
    await expect(message).toHaveAttribute("data-tone", "info");
    await expect(drawing).toContainText("8 × 9");
    await expect(reload).toHaveAttribute("aria-disabled", "false");
    if (es) await capture(page, info, `board-refresh-sent-${name}`);
    // The page said which drawing it had, by the revision it went up with.
    expect(await asked()).toEqual([{ revision: up }]);

    for (const [board, words] of es
      ? [["current", "La pizarra ya está al día."], ["asked", "Aule está revisando la pizarra."], ["unavailable", "No se pudo actualizar. Toca otra vez en un momento."]]
      : [["current", "The board is already up to date."], ["asked", "Aule is checking the board."], ["unavailable", "It could not be refreshed. Tap again in a moment."]]) {
      await page.evaluate((state) => window.standIn.answers("board_refresh", () => JSON.stringify({ board: state })), board);
      await reload.click();
      await expect(message).toHaveText(words);
      await expect(drawing).toContainText("8 × 9");
      await expect(reload).toHaveAttribute("aria-disabled", "false");
      if (board === "current" && es) await capture(page, info, `board-refresh-current-${name}`);
      // The notice covers neither the button nor the tab.
      expect(await reached(page, "#board-reload")).toBe(true);
      expect(await reached(page, "#tools-tab")).toBe(true);
    }
    // It goes by itself, and the conversation has nothing of the child's for any of the taps.
    await expect(message).toBeHidden({ timeout: 8000 });
    expect(await heard()).toBe(before);
  });
}

test("one wide bar under the board talks, held by a pointer or the space bar, the box to type in is on its row, and a session is left through the tools", async ({ page }) => {
  await session(page);
  // «Terminar» is in the page and nothing shows it; the clock is in Aule's card, whole.
  const within = async (what: string) => {
    await expect(page.locator("#end"), `«Terminar» ${what}`).toBeHidden();
    const card = (await page.locator("#avatar-card").boundingBox())!;
    const clock = (await page.locator("#clock").boundingBox())!;
    expect(clock.y, `the clock ${what}`).toBeGreaterThanOrEqual(card.y);
    expect(clock.y + clock.height, `the clock ${what}`).toBeLessThanOrEqual(card.y + card.height);
    expect(clock.x + clock.width, `the clock ${what}`).toBeLessThanOrEqual(card.x + card.width);
  };
  await expect(page.locator("#clock")).toBeVisible();
  await within("with an empty board");
  await shows(page, CIRCLE);
  await within("with a drawing");

  const talk = page.locator("#talk");
  // The owner's sketch's words alone (D55); the space bar is named to assistive technology.
  await expect(talk).toHaveText("Mantén pulsado para hablar");
  await expect(talk).toHaveAttribute("aria-keyshortcuts", "Space");
  const bar = (await talk.boundingBox())!;
  const board = (await page.locator("#whiteboard").boundingBox())!;
  expect(bar.y).toBeGreaterThanOrEqual(board.y + board.height);
  expect(Math.abs(bar.x - board.x)).toBeLessThan(2);
  expect(Math.abs(bar.width - board.width)).toBeLessThan(2);
  expect(bar.height).toBe(56);
  // The box to type in is at the foot of the conversation's card, on the bar's row and as tall.
  const typed = (await page.locator("#type").boundingBox())!;
  const chat = (await page.locator(".session-chat").boundingBox())!;
  expect(Math.abs(typed.y - bar.y)).toBeLessThan(1);
  expect(Math.abs(typed.height - bar.height)).toBeLessThan(1);
  expect(typed.x).toBeGreaterThan(chat.x);
  expect(typed.x + typed.width).toBeLessThan(chat.x + chat.width);
  expect(typed.y + typed.height).toBeLessThan(chat.y + chat.height);
  // The arrow in it sends, and is named by its word.
  const arrow = page.getByRole("button", { name: "Enviar", exact: true });
  await expect(arrow).toHaveAttribute("id", "type-send");
  const sends = (await arrow.boundingBox())!;
  expect([sends.width, sends.height]).toEqual([40, 40]);
  expect(sends.x).toBeGreaterThan(typed.x + typed.width / 2);
  expect(sends.x + sends.width).toBeLessThan(typed.x + typed.width);
  // In ink; held, it is copper, says so and listens; let go, it does not.
  const INK = "rgb(20, 20, 20)", COPPER = "rgb(154, 91, 46)";
  await expect(talk).toHaveCSS("background-color", INK);
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await expect(talk).toHaveAttribute("aria-pressed", "true");
  await expect(talk).toHaveText("Te escucho… suelta para enviar");
  await expect(talk).toHaveCSS("background-color", COPPER);
  await expect(page.locator("#tutor-state")).toHaveText("Te escucho");
  // Its level is a line 4 px tall inside it, at its foot.
  const level = (await page.locator("#talk .talk-level").boundingBox())!;
  expect(level.height).toBe(4);
  expect(level.y).toBeGreaterThan(bar.y + bar.height / 2);
  expect(level.y + level.height).toBeLessThan(bar.y + bar.height);
  await page.mouse.up();
  await expect(talk).toHaveAttribute("aria-pressed", "false");
  await expect(talk).toHaveCSS("background-color", INK);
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
  // The way out: the tab puts the camera away, the tools have «Salir», which asks «¿Terminamos por
  // hoy?» as «Terminar» always did, and «Terminar» there ends the session.
  await tab(page).click();
  await expect(tab(page)).toHaveText("Herramientas");
  await tab(page).click();
  await tool(page, "exit").click();
  await expect(page.locator("#end-confirm")).toHaveAttribute("open", "");
  await page.locator("#end-yes").click();
  await page.waitForFunction(() => document.documentElement.dataset.screen === "session-end");
});

test("back from the session that finished a free diagnosis, the student's row leads to the card's free days without a reload", async ({ page }) => {
  let finished = false;
  const student = (id: string, name: string, free: boolean) => ({ id, name, language: "es", freeDiagnosis: free, firstMeeting: free ? "not_started" : "finished" });
  await page.addInitScript(() => localStorage.setItem("aule.language", "es"));
  await session(page, { account: () => ({
    signed_in: true, students: [student("synthetic", "Prueba", !finished), student("sibling", "Luz", true)],
    plan: { plan: "diagnosis", used: 0, allowed: 0, left: 0, ends_at: null, free_diagnosis: true, card_trial_days: 7, renews: false },
  }) });
  await page.evaluate(() => { document.documentElement.dataset.sameVisit = "yes"; });
  // The platform has the diagnosis as finished before its room closes (engine/first/store.rs).
  finished = true;
  await tab(page).click();
  await tool(page, "exit").click();
  await page.locator("#end-yes").click();
  const back = page.locator("#ended-home");
  await expect(back).toBeVisible();
  // A student's screen ignores taps for a moment after it shows (D20).
  await page.waitForTimeout(500);
  await back.press("Enter");
  const row = page.locator('[data-student="synthetic"] .student-go');
  await expect(row).toBeVisible();
  await expect(row).toHaveText("Empezar 7 días gratis");
  await expect(page.getByRole("button", { name: "Empezar gratis el diagnóstico de Luz" })).toBeEnabled();
  await expect(page.locator("html")).toHaveAttribute("data-same-visit", "yes");
  await row.press("Enter");
  await expect(page.locator("#billing-title")).toBeFocused();
});

test("what the page has to say floats over the top of the board, and nothing moves for it", async ({ page }) => {
  await session(page, { firstRun: true });
  const hint = page.locator(".session-notice #talk-coach");
  await expect(hint).toHaveText("Mantenlo pulsado y luego suelta.");
  await shows(page, CIRCLE);
  await expect(hint).toBeEmpty();
  const place = (selector: string) => page.locator(selector).evaluate((element) => element.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number });
  const PARTS = ["#whiteboard", "#stage", "#tools-tab", "#talk", "#avatar-card", ".session-chat", "#type"];
  const before = await Promise.all(PARTS.map(place));
  // A short press hints where the page speaks, without adding a row above the talk bar.
  await page.locator("#talk").click();
  await expect(hint).toHaveText("Déjalo pulsado mientras hablas.");
  await expect(hint).toHaveCSS("border-left-width", "1px");
  await expect(hint).toHaveCSS("pointer-events", "none");
  expect(Math.round((await place("#talk-coach")).y - before[0].y)).toBe(12);
  expect(await Promise.all(PARTS.map(place))).toEqual(before);
  // A typed message the room does not take: the page says so, and the words stay in the box.
  await page.evaluate(() => {
    (window.standIn as unknown as { localParticipant: { sendText(): Promise<void> } }).localParticipant.sendText = async () => {
      throw new Error("the stand-in takes no message");
    };
  });
  await page.locator("#typed").fill("tres octavos");
  await page.locator("#typed").press("Enter");
  const said = page.getByRole("alert");
  await expect(said).toHaveText("No se pudo enviar el mensaje.");
  // Regression from #547. An unsuccessful send leaves the draft available for a manual retry.
  await expect(page.locator("#typed")).toHaveValue("tres octavos");
  await expect(hint).toBeEmpty();
  expect(await Promise.all(PARTS.map(place))).toEqual(before);
  // A pill 12 px under the board's top edge, in its middle, no wider than the board less 32 px,
  // with an error's fillet on its left.
  const board = before[0];
  const pill = await place(".session-notice");
  expect(Math.round(pill.y - board.y)).toBe(12);
  expect(Math.abs(pill.x + pill.width / 2 - (board.x + board.width / 2))).toBeLessThan(1.5);
  expect(pill.width).toBeLessThanOrEqual(Math.min(560, board.width - 32));
  await expect(said).toHaveCSS("border-left-width", "3px");
  await expect(said).toHaveCSS("border-left-color", "rgb(143, 29, 20)");
  await expect(said).toHaveCSS("font-size", "14px");
  // It takes no press: what is under it on the board is still reached.
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".session-notice, .work")?.className, { x: pill.x + pill.width / 2, y: pill.y + pill.height / 2 });
  expect(under).toBe("work");
  // On a 360 px phone it is inside the board, 16 px from its sides at the least.
  await page.setViewportSize({ width: 360, height: 740 });
  const phone = await Promise.all(PARTS.map(place));
  const narrow = await place(".session-notice");
  expect(narrow.x).toBeGreaterThanOrEqual(phone[0].x + 16);
  expect(narrow.x + narrow.width).toBeLessThanOrEqual(phone[0].x + phone[0].width - 16);
  // The camera opening takes the line away, as it always did; back at the drawing, every part is
  // where it was with the line over the board.
  await tab(page).click();
  await tool(page, "camera").click();
  await page.locator("#cam-send").waitFor();
  await expect(said).toBeHidden();
  await tab(page).click();
  await page.waitForFunction(() => document.getElementById("stage")?.dataset.shows === "drawing");
  expect(await Promise.all(PARTS.map(place))).toEqual(phone);
});

test("a typed reply waits for delivery, can be retried once and leaves a newer draft alone (#547)", async ({ page }) => {
  await session(page);
  const input = page.locator("#typed");
  const submit = page.locator("#type-send");
  const replies = page.locator('#transcript li[data-who="you"]');
  type Delivery = { sent: string[]; deliver(): void };
  await page.evaluate(() => {
    const standIn = window.standIn as unknown as { localParticipant: { sendText(text: string): Promise<void> } };
    const pending = Object.assign(window, { sent: [] as string[], deliver: () => {} });
    standIn.localParticipant.sendText = async text => {
      pending.sent.push(text);
      if (pending.sent.length === 1) throw new Error("synthetic interruption");
      await new Promise<void>(resolve => { pending.deliver = resolve; });
    };
  });
  await input.fill("tres octavos");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("No se pudo enviar el mensaje.");
  await expect(input).toHaveValue("tres octavos");
  await expect(replies).toHaveCount(0);
  await submit.click();
  await expect(submit).toBeDisabled();
  await page.locator("#type").dispatchEvent("submit");
  await expect(input).toHaveValue("tres octavos");
  await page.evaluate(() => (window as unknown as Delivery).deliver());
  await expect(replies).toHaveText(["tres octavos"]);
  await expect(input).toHaveValue("");
  await expect(submit).toBeEnabled();
  await expect(page.locator("#message")).toBeHidden();
  await input.fill("un cuarto");
  await input.press("Enter");
  await expect(submit).toBeDisabled();
  await input.fill("otra respuesta");
  await page.evaluate(() => (window as unknown as Delivery).deliver());
  await expect(replies).toHaveText(["tres octavos", "un cuarto"]);
  await expect(input).toHaveValue("otra respuesta");
  expect(await page.evaluate(() => (window as unknown as Delivery).sent)).toEqual(["tres octavos", "tres octavos", "un cuarto"]);
});

test("no «Modo tinta» for Aule's team either: the tools are the six tiles, and the board draws as the page's own (D69)", async ({ page }) => {
  await session(page, { team: true });
  await shows(page, CIRCLE);
  await tab(page).click();
  await expect(page.locator("#tools")).toBeVisible();
  await expect(page.locator("#tools > *")).toHaveCount(6);
  await expect(page.locator("#device")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /tinta|ink/i })).toHaveCount(0);
  await tab(page).click();
  await expect(page.locator("#board")).not.toHaveClass(/\bdevice\b/);
  expect(await page.locator("#board svg").evaluate((svg) => getComputedStyle(svg).filter)).not.toContain("four-greys");
});

test("on a phone: Aule's card, the board, the conversation with the box to type in and the bar to talk, in that order, and the board is not made smaller", async ({ page }) => {
  await session(page, { width: 360, height: 740 });
  const tops = () =>
    page.evaluate(() => ["avatar-card", "whiteboard", "transcript", "type", "talk"].map((id) => Math.round(document.getElementById(id)!.getBoundingClientRect().top)));
  const fits = async (what: string) => {
    const order = await tops();
    expect([...order].sort((a, b) => a - b), what).toEqual(order);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), what).toBeLessThanOrEqual(360);
    for (const selector of ["#talk", "#typed", "#type-send", "#tools-tab"]) expect(await reached(page, selector), `${selector} ${what}`).toBe(true);
    await expect(page.locator("#end"), `«Terminar» ${what}`).toBeHidden();
  };
  await fits("with an empty board");
  // A drawing with its hint under it («Toca una parte…»): the hint has a row of its own.
  await shows(page, CIRCLE);
  await expect(page.locator("#board figcaption")).toBeVisible();
  expect(await scale(page)).toBeGreaterThanOrEqual(PHONE_SCALE);
  await fits("with a drawing and its hint");
  // Aule's card is a scene (D90): on the student's turn it strolls and the bar glows; held, it stands and the bar is copper.
  const strolls = page.locator("#tutor[data-strolls]"), glows = page.locator("#talk[data-turn]");
  await expect(strolls).toHaveCount(1);
  await expect(glows).toHaveCSS("animation-name", "turn-glow");
  await page.keyboard.down("Space");
  await expect(page.locator("#talk")).toHaveAttribute("aria-pressed", "true");
  await expect(strolls).toHaveCount(0);
  await expect(glows).toHaveCount(0);
  await page.keyboard.up("Space");
  await expect(strolls).toHaveCount(1);
  // While Aule is getting ready the bar cannot be pressed, and says so.
  await page.evaluate(() => window.standIn.tutorJoins({ "lk.agent.state": "initializing" }));
  await expect(page.locator("#talk")).toBeDisabled();
  await expect(page.locator("#talk-label")).toHaveText("Aule está llegando…");
  await expect(strolls).toHaveCount(0);
  await page.evaluate(() => window.standIn.tutorJoins());
  await expect(page.locator("#talk")).toBeEnabled();
  await expect(page.locator("#talk-label")).toHaveText("Mantén pulsado para hablar");
  // A widget's «Listo» under the drawing takes nothing from it either, and is on the screen.
  await shows(page, LINE);
  await page.locator(".board-answer-done").waitFor();
  expect(await scale(page)).toBeGreaterThanOrEqual(PHONE_SCALE);
  expect(await reached(page, ".board-answer-done")).toBe(true);
  await fits("with a widget's «Listo»");
  // The bar is 64 px on a phone, and the box to type in is over it, at the foot of the conversation.
  expect((await page.locator("#talk").boundingBox())!.height).toBe(64);
  // The tools fit the board, three to a row, square and never under 88 px a side.
  await tab(page).click();
  const tiles = await page.locator("#tools .board-tool").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
  const panel = (await page.locator("#tools").boundingBox())!;
  for (const box of tiles) {
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(88);
    expect(Math.abs(box.width - box.height)).toBeLessThan(1);
    expect(box.x).toBeGreaterThanOrEqual(panel.x);
    expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width);
    expect(box.y).toBeGreaterThanOrEqual(panel.y);
    expect(box.y + box.height).toBeLessThanOrEqual(panel.y + panel.height + 1);
  }
  expect(await page.locator("#tools").evaluate((tools) => [tools.scrollWidth - tools.clientWidth, tools.scrollHeight - tools.clientHeight])).toEqual([0, 0]);
  expect(await reached(page, '#tools [data-tool="exit"]'), "«Salir» with the tools open").toBe(true);
});

test("on a phone's empty board the tools open whole, and under a finger each target is 44 px or more", async ({ browser }, info) => {
  // A phone as a phone is: a finger for a pointer, which the page's style sheet asks about.
  const context = await newContext(browser, { baseURL: info.project.use.baseURL, viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await session(page, { width: 360, height: 740 });
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  // Nothing on the board yet: it is at its least, and the tools still open on it whole.
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "face");
  await tab(page).click();
  expect(await page.locator("#tools").evaluate((tools) => [tools.scrollWidth - tools.clientWidth, tools.scrollHeight - tools.clientHeight])).toEqual([0, 0]);
  for (const box of await page.locator("#tools .board-tool").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ width, height }) => ({ width, height })))) {
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(88);
  }
  await tab(page).click();
  // The tab, "Actualizar pizarra" beside it, the arrow that sends, the box to type in, the bar and
  // "Reportar" under Aule's line.
  await expect(page.locator("#transcript .ai-report-open")).toHaveCount(1);
  // The board's tabs are 38 px to the eye: what a finger can press of them goes on under the frame (D91).
  const tall = (selector: string) => page.locator(selector).evaluate((button) => {
    const { left, top, width, height } = button.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + 43.5)?.closest("button") === button ? Math.max(height, 44) : height;
  });
  for (const selector of ["#tools-tab", "#board-reload", "#type-send", "#typed", "#talk", "#transcript .ai-report-open"]) {
    const box = (await page.locator(selector).boundingBox())!;
    expect(await tall(selector), selector).toBeGreaterThanOrEqual(44);
    expect(box.width, selector).toBeGreaterThanOrEqual(44);
  }
  // "Actualizar pizarra" is its icon alone on a phone, named all the same, and a finger on it is not on the tab.
  const [reload, tools] = await Promise.all(["#board-reload", "#tools-tab"].map(async (selector) => (await page.locator(selector).boundingBox())!));
  expect(reload.x + reload.width + 8).toBeLessThanOrEqual(tools.x);
  await expect(page.locator("#board-reload-label")).toBeHidden();
  await expect(page.locator("#board-reload")).toHaveAccessibleName("Actualizar pizarra");
  expect(await reached(page, "#board-reload")).toBe(true);
  // And the camera's two, with what the camera sees and «Listo» on the screen as it opens.
  await tab(page).click();
  await tool(page, "camera").click();
  await page.locator("#cam-send").waitFor();
  for (const selector of ["#cam-send", "#cam-cancel", "#tools-tab"]) {
    expect(await tall(selector), selector).toBeGreaterThanOrEqual(44);
    expect(await reached(page, selector), selector).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await context.close();
});

// Regression: on a short phone the screen gave the open tools the conversation's room, as it gives
// the camera: the board grew some 80 px, the tab went from under the finger, and a second tap fell
// on «Subir una foto». The board stays as it is there, and its two rows of tiles share its height.
test("on a short phone and on a phone on its side the tools open whole on the board as it is, and the tab stays under the finger", async ({ browser }, info) => {
  const context = await newContext(browser, { baseURL: info.project.use.baseURL, viewport: { width: 360, height: 584 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await session(page, { width: 360, height: 584 });
  await shows(page, CIRCLE);
  // One session, turned and resized as a phone is: each size as the tools open on it.
  for (const viewport of [{ width: 360, height: 584 }, { width: 320, height: 568 }, { width: 375, height: 553 }, { width: 740, height: 360 }, { width: 915, height: 412 }]) {
    const name = `${viewport.width} × ${viewport.height}`;
    await page.setViewportSize(viewport);
    await expect(page.locator("#tools")).toBeHidden();
    const closed = (await tab(page).boundingBox())!;
    const finger = [closed.x + closed.width / 2, closed.y + closed.height / 2] as const;
    await page.touchscreen.tap(...finger);
    await expect(page.locator("#tools")).toBeVisible();
    // D58: the board grows by 32 px at the most for its tools, less than the tab is tall.
    expect(Math.abs((await tab(page).boundingBox())!.y - closed.y), `${name}: the tab's move`).toBeLessThanOrEqual(32);
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.id, finger), `${name}: under the finger`).toBe("tools-tab");
    expect(await page.locator("#tools").evaluate((tools) => [tools.scrollWidth - tools.clientWidth, tools.scrollHeight - tools.clientHeight]), `${name}: the tools whole`).toEqual([0, 0]);
    const tiles = await page.locator("#tools .board-tool").evaluateAll((all) => all.map((one) => {
      const { width, height } = one.getBoundingClientRect();
      // A tile's icon and word are inside it.
      return { width, height, holds: one.scrollHeight <= one.clientHeight + 1 && one.scrollWidth <= one.clientWidth + 1 };
    }));
    expect(tiles).toHaveLength(6);
    for (const tile of tiles) {
      expect(Math.min(tile.width, tile.height), `${name}: a tile under a finger`).toBeGreaterThanOrEqual(44);
      expect(tile.holds, `${name}: a tile holds its icon and its word`).toBe(true);
    }
    // The second tap, where the first was, puts the tools away: it presses no tile.
    await page.touchscreen.tap(...finger);
    await expect(page.locator("#tools")).toBeHidden();
  }
  await context.close();
});

// Regression: on a phone, while the board took an answer that needs the conversation's room, the
// conversation was a strip of 40 px that cut its last line in half. At its least it is its box to
// type in alone, and its list comes back at its newest words; with room to spare it stays as it is.
test("on a phone the conversation at its least is its box to type in alone, and its list comes back at its newest words", async ({ browser }, info) => {
  const context = await newContext(browser, { baseURL: info.project.use.baseURL, viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await session(page, { width: 375, height: 812 });
  for (const line of ["Uno.", "Dos.", "Tres.", "Cuatro.", "Cinco.", "Y esta es la última línea."]) await page.evaluate((text) => window.standIn.says(text), line);
  const list = page.locator("#transcript");
  const height = async () => (await list.boundingBox())?.height ?? 0;
  // A number line leaves the conversation room: its lines stay.
  await shows(page, LINE);
  await page.locator(".board-answer-done").waitFor();
  expect(await height()).toBeGreaterThan(60);
  // A number to write takes the board and the conversation's room with its keys.
  await shows(page, { kind: "numeric_input", lines: ["1/2 + 1/4"], prefix: "=", labelText: "la suma", size: "small", respond: { mode: "typed" } });
  await page.locator(".board-answer .keypad-field").waitFor();
  await expect.poll(height).toBe(0);
  // The card is the box and its padding: no empty band over it.
  expect((await page.locator(".session-chat").boundingBox())!.height).toBeLessThanOrEqual(88);
  for (const control of ["#typed", "#type-send", "#talk", ".board-answer-done"]) await expect(page.locator(control), control).toBeInViewport({ ratio: 0.99 });
  // No «Reportar» takes the keyboard's place out of sight, and Aule's next line is still in the list.
  expect(await page.locator("#transcript .ai-report-open").evaluateAll((all) => all.filter((one) => getComputedStyle(one).visibility !== "hidden").length)).toBe(0);
  await page.evaluate(() => window.standIn.says("Mientras respondes, sigo aquí."));
  await expect(list).toContainText("Mientras respondes, sigo aquí.");
  // A drawing that takes no answer gives the conversation its room back, at its newest words.
  await shows(page, CIRCLE);
  await expect.poll(height).toBeGreaterThan(60);
  await expect.poll(() => list.evaluate((one) => Math.round(one.scrollHeight - one.scrollTop - one.clientHeight))).toBeLessThanOrEqual(2);
  await expect(page.locator('#transcript li[data-who="tutor"]').last()).toBeInViewport();
  await context.close();
});

test("the board handle works by keyboard or tap and gives way to tools and the two-column layout", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await session(page, { width: 375, height: 812, language: "en" });
  await shows(page, CIRCLE);
  const handle = page.locator("#board-handle");
  await expect(handle).toHaveAccessibleName("Minimize the board");
  await handle.press("ArrowDown");
  await expect(handle).toHaveAccessibleName("Show board");
  await expect(handle).toBeFocused();
  expect(await page.locator("#whiteboard").evaluate((board) => board.getAnimations().length)).toBe(0);
  await handle.press("ArrowUp");
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  await handle.press("Enter");
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  await tab(page).click();
  await expect(handle).toBeHidden();
  await expect(tool(page, "exit")).toBeVisible();
  await tool(page, "camera").click();
  await expect(handle).toBeHidden();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "camera");
  await tab(page).click();
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  await handle.click();
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  await page.setViewportSize({ width: 812, height: 375 });
  await expect(handle).toBeHidden();
  await expect(page.locator(".work")).not.toHaveAttribute("inert", "");
  for (const selector of ["#whiteboard", "#typed", "#tools-tab", "#talk"]) expect(await reached(page, selector), selector).toBe(true);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(handle).toHaveAccessibleName("Minimize the board");
});

test("the tools, the tab, the camera's title and the bar are in the student's language", async ({ page }) => {
  await session(page, { language: "en" });
  await shows(page, CIRCLE);
  await expect(page.locator("#talk")).toHaveText("Hold to talk");
  await expect(tab(page)).toHaveText("Tools");
  await expect(page.locator("#board-reload")).toHaveText("Refresh board");
  await expect(page.locator("#board-reload")).toHaveAccessibleName("Refresh board");
  await tab(page).click();
  await expect(tab(page)).toHaveText("Hide");
  await expect(page.getByRole("group", { name: "Tools" })).toBeVisible();
  await expect(page.locator("#tools .board-tool")).toHaveText(["Camera", "Print", "Replay", "Enlarge", "Upload a photo", "Leave"]);
  await tool(page, "camera").click();
  await expect(page.locator("#camera-title")).toHaveText("Take the photo");
  await expect(tab(page)).toHaveText("Back");
  await expect(page.locator("#cam-send")).toHaveText("Done");
  // The arrow that sends is named in the student's language too.
  await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveAttribute("id", "type-send");
});

test("board notes print recent explanations once and release the print view on return", async ({ page }) => {
  await session(page);
  await shows(page, { kind: "exercise", lines: ["¿Cuánto es 1/2 + 1/4?"] });
  await page.evaluate(() => {
    window.standIn.says("¿Cuánto es 1/2 + 1/4?");
    window.standIn.says("Convierte el medio en cuartos.");
    window.standIn.says("Convierte el medio en cuartos.");
  });
  await expect(page.locator('#transcript li[data-who="tutor"]')).toHaveCount(4);
  await shows(page, CIRCLE);
  await page.evaluate(() => window.standIn.says("Cuenta las partes sombreadas."));
  await expect(page.locator('#transcript li[data-who="tutor"]')).toHaveCount(5);
  await tab(page).click();
  await tool(page, "print").click();
  const notes = page.locator(".board-notes");
  await expect(notes.locator("article")).toHaveCount(2);
  await expect(notes.locator("article > p")).toHaveText(["Convierte el medio en cuartos.", "Cuenta las partes sombreadas."]);
  await expect(notes.locator("[tabindex]")).toHaveCount(0);
  await page.emulateMedia({ media: "print" });
  await expect(notes).toBeVisible();
  // A short expression keeps its stacked fractions at the same scale, without
  // the blank rows of the live whiteboard. A diagram still has its full room.
  const [question, diagram] = await notes.locator("svg").evaluateAll(pictures =>
    pictures.map(picture => picture.getBoundingClientRect().height));
  expect(question).toBeGreaterThan(0);
  expect(question).toBeLessThan(diagram / 2);
  expect(diagram).toBeGreaterThan(280);
  await expect(page.locator("main")).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(notes).toHaveCount(0);
  await expect(page.locator("#board")).toBeVisible();
});

// #646, #662: synthetic engine steps, real board RPC and separate speech segments.
test("the board keeps the diagnostic expression and follows the next spoken problem without a refresh", async ({ page }) => {
  const visual = { kind: "exercise", lines: ["12 + 8 = ?"] };
  let card: object | null = { mode: "tamizaje", statement: visual.lines[0], visual, asks_answer: false };
  let polls = 0;
  await session(page, { step: () => { polls++; return { card }; } });
  await expect.poll(() => polls).toBeGreaterThan(0);
  await expect(page.locator("#board")).toBeHidden();
  const placed = await page.evaluate(async drawing => {
    const { view } = await window.standIn.board({ read: true });
    return window.standIn.board({ expect: view?.revision, replace: drawing });
  }, visual);
  expect(placed.applied).toBe(true);
  await expect(page.locator("#board-drawing")).toContainText("12 + 8");
  await expect(page.locator("#card")).toBeHidden();
  await page.evaluate(() => window.standIn.says("¿Cuánto es doce más ocho?"));
  const before = polls;
  await expect.poll(() => polls).toBeGreaterThan(before);
  await expect(page.locator("#board-drawing")).toContainText("12 + 8");
  expect(await page.evaluate(async () => (await window.standIn.board({ read: true })).view?.revision)).toBe(placed.view?.revision);
  const statement = "Hay 3 bolsas. ¿Cuántos libros hay si cada una tiene 4?";
  card = { mode: "etapa2", title: "Otro reto", statement, asks_answer: true };
  await page.evaluate(() => window.standIn.says("Hay 3 bolsas."));
  await expect(page.locator("#answer")).toBeHidden();
  await page.evaluate(() => window.standIn.says("¿Cuántos libros hay si cada una tiene 4?"));
  await expect(page.locator("#card-statement")).toHaveText(statement, { timeout: 2_000 });
  await expect(page.locator("#answer")).toBeVisible();
  await expect(page.locator("#board")).toBeHidden();
  await page.locator("#answer-text").fill("12");
  await page.evaluate(() => window.standIn.says("Cuéntame cómo lo pensaste."));
  const again = polls;
  await expect.poll(() => polls).toBeGreaterThan(again);
  await expect(page.locator("#answer-text")).toHaveValue("12");
});

// Synthetic voice handoff. Only the linked agent can advertise it. The
// learner's yes, microphone turns and return all belong to that invitation.
const CALL = "22222222-2222-4222-8222-222222222222";
async function invite(page: Page) {
  await page.evaluate(call => {
    window.standIn.answers("teacher_handoff", text => {
      const { action, call } = JSON.parse(text);
      window.standIn.tutorJoins({ "aule.teacher": action === "accept" ? "active:" + call : "" });
      return "ok";
    });
    window.standIn.tutorJoins({ "aule.teacher": "pending:" + call });
  }, CALL);
}

// The same question used to be on Aule's card, on the board and in the conversation at once (D80).
test("a question on the board is written once, and is a line of the conversation when the board goes on", async ({ page }) => {
  const question = "Una caja tiene 15 filas de 12 lápices. ¿Cuántos lápices hay?";
  const says = (text: string) => page.evaluate((words) => window.standIn.says(words), text);
  await session(page, { width: 390, height: 844 });
  await says("Vamos con otro.");
  await shows(page, { kind: "exercise", lines: [question] });
  await says(question);
  const line = page.locator('#transcript li[data-who="tutor"]').filter({ hasText: "15 filas" });
  const width = () => line.evaluate((item) => item.getBoundingClientRect().width);
  await expect(line).toHaveAttribute("data-on-board", "");
  expect(await width()).toBeLessThanOrEqual(1);
  // Out of sight, and still read out with the conversation.
  await expect(page.locator("#transcript").getByRole("listitem").filter({ hasText: "15 filas" })).toHaveCount(1);
  await expect(line.locator("+ li.report-line")).toBeHidden();
  // Words that are not the whole of the board's stay in the conversation.
  await says("Una caja.");
  await expect(page.locator('#transcript li[data-who="tutor"]').filter({ hasText: "Una caja." })).not.toHaveAttribute("data-on-board");
  await says("Piensa en las filas.");
  const hint = page.locator('#transcript li[data-who="tutor"]').filter({ hasText: "Piensa" });
  await expect(hint).not.toHaveAttribute("data-on-board");
  // A board made small by the microphone cannot be read: the line shows.
  await page.locator("#board-handle").click();
  await expect(page.locator("[data-board-mini]")).toHaveCount(1);
  expect(await width()).toBeGreaterThan(100);
  await page.locator("#board-handle").click();
  await expect(page.locator("[data-board-mini]")).toHaveCount(0);
  expect(await width()).toBeLessThanOrEqual(1);
  // The board goes on: the question is back in its place, with its «Reportar».
  await shows(page, { kind: "exercise", lines: ["¿Cuánto es 7 + 5?"] });
  await expect(line).not.toHaveAttribute("data-on-board");
  expect(await width()).toBeGreaterThan(100);
  await expect(line.locator("+ li.report-line")).toBeVisible();
});

test("a learner can decline a teacher, then talk and return to Aule without losing a draft", async ({ page }) => {
  await session(page, { width: 375, height: 812 });
  await page.locator("#typed").fill("Borrador");
  await shows(page, CIRCLE);
  const hint = page.locator("#board figcaption");
  await expect(hint).toBeVisible();
  await invite(page);
  const modal = page.locator("#teacher-invite");
  await expect(modal).toBeVisible();
  await expect(page.locator("#teacher-question")).toBeFocused();
  // #700: one short explanation, including privacy and the way back.
  await expect(modal).toHaveAccessibleName("¿Quieres hablar con un docente de Aule?");
  await expect(modal).toHaveAccessibleDescription(/Solo te oye mientras pulsas el botón.*Puedes volver cuando quieras/);
  await expect(modal.locator("p:visible")).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => window.standIn.asked.filter(x => x.method === "start_turn"))).toEqual([]);
  await page.locator("#teacher-decline").click();
  await expect(modal).toBeHidden();
  await expect(page.locator("#typed")).toHaveValue("Borrador");
  await invite(page);
  await page.locator("#teacher-accept").click();
  await expect(page.locator("#teacher-banner")).toBeVisible();
  await expect(page.locator("#teacher-label")).toHaveText("Con un docente");
  // #700: the drawing stays in view without prompting the learner to ask the paused AI.
  await expect(page.locator("#board-drawing svg").first()).toBeVisible();
  await expect(hint).toBeHidden();
  await expect(page.locator("#talk-label")).toHaveText("Mantén pulsado para hablar");
  await expect(page.locator("#tutor")).toBeHidden();
  await expect(page.locator("#typed")).toBeHidden();
  await expect(page.locator("#talk")).toBeEnabled();
  await page.keyboard.down("Space");
  await expect(page.locator("#talk")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.up("Space");
  await expect(page.locator("#talk")).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.standIn.asked
    .filter(x => x.method === "start_turn" || x.method === "end_turn")
    .map(({ method, payload }) => [method, payload]))).toEqual([["start_turn", CALL], ["end_turn", CALL]]);
  await page.locator("#teacher-return").click();
  await expect(page.locator("#teacher-banner")).toBeHidden();
  await expect(page.locator("#typed")).toHaveValue("Borrador");
  await expect(page.locator("#tutor-state")).toHaveText("Aule volvió.");
  await expect(hint).toBeVisible();
  await expect(page.locator("#message")).toBeHidden();
  const steps = await page.evaluate(() => window.standIn.asked.filter(x => x.method === "teacher_handoff").map(x => JSON.parse(x.payload)));
  expect(steps).toEqual(["leave", "accept", "leave"].map(action => ({ action, call: CALL })));
});

test("a teacher invitation uses the learner's language and never inherits an earlier microphone choice", async ({ page }) => {
  await session(page, { language: "en", typing: true });
  await invite(page);
  await expect(page.locator("#teacher-question")).toHaveText("Want to talk to an Aule teacher?");
  await expect(page.locator("#teacher-invite")).toHaveAccessibleDescription(/only hear you while you hold.*return at any time/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#teacher-invite")).toBeHidden();
  await expect(page.locator("#mic")).toHaveAttribute("aria-pressed", "false");
  await invite(page);
  await page.locator("#teacher-accept").click();
  await expect(page.locator("#teacher-return")).toHaveText("Back to Aule");
  await expect(page.locator("#talk")).toBeVisible();
  await page.evaluate(() => window.standIn.tutorJoins({ "aule.teacher": "" }));
  await expect(page.locator("#teacher-banner")).toBeHidden();
  await expect(page.locator("#mic")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#typed")).toBeEditable();
  expect(await page.evaluate(() =>
    window.standIn.localParticipant.getTrackPublication("microphone")?.track.mediaStreamTrack.readyState,
  )).toBe("ended");
  // A refresh with just the previous active attribute is not a fresh yes.
  await page.evaluate(call => window.standIn.tutorJoins({ "aule.teacher": "active:" + call }), CALL);
  await expect(page.locator("#talk")).toBeHidden();
  await expect(page.locator("#typed")).toBeEditable();
  await expect(page.locator("#teacher-banner")).toBeHidden();
});

test("a microphone permission granted after a declined teacher call is released", async ({ page }) => {
  await session(page, { typing: true });
  await page.evaluate(() => {
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    // Keep the delay on the prototype even if WebKit replaces the MediaDevices wrapper.
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", { value: async () => {
      await new Promise<void>(resolve => window.addEventListener("grant", () => resolve(), { once: true }));
      return get({ audio: true });
    } });
  });
  await invite(page);
  await page.locator("#teacher-accept").click();
  await expect(page.locator("#teacher-accept")).toBeDisabled();
  await page.locator("#teacher-decline").click();
  await page.evaluate(() => window.dispatchEvent(new Event("grant")));
  await expect.poll(() => page.evaluate(() =>
    window.standIn.localParticipant.getTrackPublication("microphone")?.track.mediaStreamTrack.readyState,
  )).toBe("ended");
  await expect(page.locator("#mic")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#typed")).toBeEditable();
  expect(await page.evaluate(() => window.standIn.asked.filter(x => x.method === "teacher_handoff")
    .map(x => JSON.parse(x.payload).action))).toEqual(["leave"]);
});

// #700: a permission error must leave the invitation and its privacy choices intact.
test("a blocked teacher microphone keeps the learner's choices and a new invitation clears the error", async ({ page }) => {
  await session(page, { typing: true, width: 375, height: 667 });
  await page.evaluate(() => {
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      configurable: true, value: async () => { throw new DOMException("Blocked", "NotAllowedError"); },
    });
  });
  await invite(page);
  await page.locator("#teacher-accept").click();
  await expect(page.locator("#teacher-error")).toContainText("micrófono");
  await expect(page.locator("#teacher-accept")).toBeEnabled();
  await expect(page.locator("#teacher-invite")).toHaveAccessibleDescription(/Solo te oye.*Puedes volver/);
  expect(await page.evaluate(() => window.standIn.asked.some(x => x.method === "teacher_handoff"))).toBe(false);
  await page.locator("#teacher-decline").click();
  await expect(page.locator("#teacher-invite")).toBeHidden();
  await invite(page);
  await expect(page.locator("#teacher-invite")).toBeVisible();
  await expect(page.locator("#teacher-error")).toBeEmpty();
});
