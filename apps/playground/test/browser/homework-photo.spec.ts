// A photo of the homework read into a sheet the student approves (D59: the owner's sketch, frames 3,
// 5, 6, 7 and 8), in Chromium with the tests' server and the eval's stand-in room
// (evals/board/stand-in-room.ts), whose tutor answers as the test says. Every sheet and photo is invented.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test, type Page } from "@playwright/test";
import { toTheStart } from "./lobby.ts";

// How long a control that just showed takes no press (web/src/ai-report.ts SETTLE_MS, D20), and a little more.
const SETTLE_MS = 650;

const standIn = readFile(new URL("../../evals/board/stand-in-room.ts", import.meta.url), "utf8").then((source) => stripTypeScriptTypes(source));
const SESSION = { session_id: "00000000-0000-4000-8000-0000000000c1", serverUrl: "wss://stand-in.invalid", token: "stand-in", engine: false, expiresInSeconds: 1200 };
const SHEET = {
  revision: 1,
  photo: { source: "phone", width: 600, height: 800 },
  title: "Tarea de fracciones",
  items: [
    { label: "1", read: "clear", text: "1/2 + 1/4 =", expression: "1/2 + 1/4" },
    { label: "2", read: "unsure", text: "3/4 - 1/8 =", expression: "3/4 - 1/8" },
    { label: "3", read: "illegible" },
  ],
};
const CIRCLE = { kind: "fraction_circle", title: "Tres octavos", fractions: [{ numerator: 3, denominator: 8, labelled: false }] };

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
test.describe.configure({ timeout: 90_000 });

type Capture = { minted: number; revoked: number; photo: Buffer | null };

/** A session with a tutor that reads homework, at a laptop's size; the phone's code is the test's. */
async function session(page: Page, capture: Capture, resumed = false) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", { value: async () => new AudioContext().createMediaStreamDestination().stream });
  });
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/step", (route) => route.fulfill({ status: 409, json: { error: "not_engine" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: SESSION }));
  if (resumed) {
    await page.route("**/api/session/recovery", (route) => route.fulfill({
      json: { available: true, student_id: "synthetic", session_id: SESSION.session_id },
    }));
    await page.route("**/api/session/resume", (route) => route.fulfill({ json: SESSION }));
  }
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es" }] } }));
  await page.route("**/api/capture", (route) => {
    capture.minted += 1;
    return route.fulfill({ json: { url: "https://playground.example.invalid/session/foto#AAAAAAAAAAAAAAAAAAAAAA", expires_in: 300 } });
  });
  await page.route("**/api/capture/take", (route) => {
    const photo = capture.photo;
    capture.photo = null;
    return photo ? route.fulfill({ status: 200, contentType: "image/jpeg", body: photo }) : route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/api/capture/revoke", (route) => {
    capture.revoked += 1;
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route(/\/session-client\.js(\?|$)/, async (route) => route.fulfill({ contentType: "text/javascript", body: await standIn }));
  await page.goto("./", { waitUntil: "load" });
  await page.locator(".student-go").first().click();
  if (resumed) {
    // The button shows with the recovery's answer, and `press` alone does not wait for that.
    await page.locator("#resume:visible").press("Enter");
  } else {
    await toTheStart(page);
    await page.locator("#join:enabled").waitFor();
    // The microphone answered: the practice's talk button can be held (D66).
    await page.locator("#lobby-talk:enabled").waitFor();
    await page.waitForTimeout(1300);
    await page.evaluate(() => document.getElementById("join")?.click());
  }
  await page.waitForFunction(() => document.documentElement.dataset.screen === "session" && "standIn" in window);
  await page.evaluate((sheet) => {
    window.standIn.answers("homework", (payload) => {
      const request = JSON.parse(payload);
      if (request.action === "sync") return JSON.stringify({ state: "approved", revision: sheet.revision, sheet });
      if (request.action === "read") return JSON.stringify({ state: "reading", revision: 1 });
      if (request.action === "approve") return JSON.stringify({ state: "approved", revision: request.revision });
      return JSON.stringify({ state: "discarded", revision: request.revision });
    });
    window.standIn.tutorJoins({ "aule.turns": "manual", "aule.photos": "stream", "aule.homework": "1" });
  }, SHEET);
  await page.locator("#talk:not([hidden])").waitFor();
  await page.waitForTimeout(500);
  await page.evaluate((drawing) => window.standIn.shows(drawing as never), CIRCLE);
  await page.waitForFunction(() => document.getElementById("stage")?.dataset.shows === "drawing");
}

/** A JPEG made in the page, as a phone's would come: 600 by 800, a sheet of paper. */
const jpeg = async (page: Page) => {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 600;
    canvas.height = 800;
    const drawing = canvas.getContext("2d")!;
    drawing.fillStyle = "#f4f1e8";
    drawing.fillRect(0, 0, 600, 800);
    drawing.fillStyle = "#222";
    drawing.font = "40px sans-serif";
    drawing.fillText("1/2 + 1/4 =", 60, 120);
    return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
  });
  return Buffer.from(data, "base64");
};

const asked = (page: Page) => page.evaluate(() => window.standIn.asked.filter((call) => call.method === "homework").map((call) => JSON.parse(call.payload)));

// Regression: #602. On reload the agent still had the approved sheet, but its tab was gone.
test("resuming brings back the approved sheet without opening the camera or sending another photo", async ({ page }) => {
  const capture: Capture = { minted: 0, revoked: 0, photo: null };
  await session(page, capture, true);
  await expect(page.locator("#board-swap")).toBeVisible();
  await page.locator("#board-swap").click();
  await expect(page.locator("#homework-big .homework-title")).toHaveText(SHEET.title);
  await expect(page.locator("#homework-photo")).toHaveJSProperty("width", 0);
  await expect(page.locator("#camera-view")).toBeHidden();
  expect(await asked(page)).toEqual([{ action: "sync" }]);
  expect(await page.evaluate(() => window.standIn.sent)).toEqual([]);
  expect(capture.minted).toBe(0);
});

test("«Cámara» offers this device's camera and a code for the phone; the phone's photo is read, approved and swaps with the board", async ({ page }) => {
  const capture: Capture = { minted: 0, revoked: 0, photo: null };
  await session(page, capture);
  // Frame 3: the tools' «Cámara» opens the ways, under the camera's title, with the tab «Volver».
  await page.locator("#tools-tab").click();
  await page.locator('#tools [data-tool="camera"]').click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "choose");
  await expect(page.locator("#camera-title")).toBeVisible();
  await expect(page.locator("#photo-here")).toContainText("Cámara");
  await expect(page.locator("#photo-phone")).toBeVisible();
  await expect(page.locator("#photo-phone figcaption")).toHaveText("O tómala con tu celular");
  expect(await page.locator("#photo-qr-path").getAttribute("d")).toMatch(/^M\d/);
  await expect(page.locator("#tools-tab")).toContainText("Volver");
  expect(capture.minted).toBe(1);
  // The phone's photo comes in: frame 5, the photo beside «Aule está dibujando…», and the tutor is
  // asked to read the photo it was sent, no larger than 1024 a side, with no word of it.
  capture.photo = await jpeg(page);
  await expect(page.locator("#homework-review")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("#whiteboard")).toBeHidden();
  await expect(page.locator("#homework-reading")).toHaveText("Aule está dibujando…");
  await expect(page.locator("#homework-approve")).toBeDisabled();
  expect(await page.locator("#homework-photo").evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])).toEqual([600, 800]);
  const sent = await page.evaluate(() => window.standIn.sent);
  expect(sent).toEqual([{ id: sent[0].id, topic: "aule.photo", attributes: { width: "600", height: "800" }, bytes: 600 * 800 * 4 }]);
  expect(await asked(page)).toEqual([{ action: "read", stream: sent[0].id, source: "phone" }]);
  await expect.poll(() => capture.revoked).toBe(1);
  // Frame 6: the sheet, as text, and «Aprobar contenido» can be pressed.
  await page.evaluate((sheet) => window.standIn.tells("aule.homework", JSON.stringify({ state: "proposed", revision: 1, sheet })), SHEET);
  await expect(page.locator("#homework-sheet")).toBeVisible();
  await expect(page.locator("#homework-sheet .homework-title")).toHaveText("Tarea de fracciones");
  await expect(page.locator("#homework-sheet .homework-item")).toHaveCount(3);
  await expect(page.locator("#homework-sheet .homework-unsure")).toHaveText("¿Dice esto?");
  await expect(page.locator("#homework-approve")).toBeEnabled();
  await expect(page.locator("#homework-approve")).toBeFocused();
  // Approved: frame 7, the board big with the homework as a tile in its corner.
  await page.locator("#homework-approve").click();
  await expect(page.locator("#homework-review")).toBeHidden();
  await expect(page.locator("#homework-photo")).toHaveJSProperty("width", 0);
  await expect(page.locator("#homework-sheet")).toBeEmpty();
  await expect(page.locator("#whiteboard")).toBeVisible();
  await expect(page.locator("#board-swap")).toBeVisible();
  await expect(page.locator("#board-swap")).toContainText("Tarea");
  expect((await asked(page)).at(-1)).toEqual({ action: "approve", revision: 1 });
  // Frame 8: a tap swaps them; something new on the board brings it back big.
  await page.locator("#board-swap").click();
  await expect(page.locator("#homework-big")).toBeVisible();
  await expect(page.locator("#homework-big .homework-item")).toHaveCount(3);
  await expect(page.locator("#board-swap")).toContainText("Pizarra");
  // Regression: #602, asking for another photo while the sheet was big hid the camera behind it.
  await page.locator("#tools-tab").click();
  await page.locator('#tools [data-tool="camera"]').click();
  // The ways take no press for a moment after they show (D20).
  await page.waitForTimeout(SETTLE_MS);
  await page.locator("#photo-here").click();
  await expect(page.locator("#camera-view")).toBeVisible();
  await expect(page.locator("#homework-big")).toBeHidden();
  await expect(page.locator("#board-swap")).toBeHidden();
  // The stand-in has no frame yet. An early tap must not publish video or fall back to show_work.
  await expect(page.locator("#cam-send")).toBeDisabled();
  await expect(page.locator("#cam-cancel")).toBeEnabled();
  await page.locator("#cam-send").dispatchEvent("click");
  await expect(page.locator("#camera-view")).toBeVisible();
  expect(await page.evaluate(() => window.standIn.asked.some((call) => call.method === "show_work"))).toBe(false);
  await page.locator("#cam-cancel").click();
  await expect(page.locator("#homework-big")).toBeVisible();
  await page.evaluate((drawing) => window.standIn.shows(drawing as never), { ...CIRCLE, title: "Un cuarto" });
  await expect(page.locator("#homework-big")).toBeHidden();
  await expect(page.locator("#board-swap")).toContainText("Tarea");
  // «Repetir» with the tile in the board's corner: the steps' strip stops short of it, and «Volver
  // al directo» takes its click. The tile stood over the strip's end.
  await page.locator("#tools-tab").click();
  await page.locator('#tools [data-tool="replay"]').click();
  await expect(page.locator("#board-live")).toBeVisible();
  const live = (await page.locator("#board-live").boundingBox())!, tile = (await page.locator("#board-swap").boundingBox())!;
  expect(live.x + live.width, "«Volver al directo» ends before the tile").toBeLessThanOrEqual(tile.x);
  await page.locator("#board-live").click();
  await expect(page.locator("#board-controls")).toBeHidden();
});

// Regression: two quick taps on «Cámara» among the tools skipped the ways to take a photo. The
// chooser's own camera stands where that tile was, and took the second tap as it showed.
test("two quick taps on «Cámara» among the tools still show the ways to take a photo", async ({ page }) => {
  const capture: Capture = { minted: 0, revoked: 0, photo: null };
  await session(page, capture);
  await page.locator("#tools-tab").click();
  const tile = (await page.locator('#tools [data-tool="camera"]').boundingBox())!;
  const at = [tile.x + tile.width / 2, tile.y + tile.height / 2] as const;
  await page.mouse.click(...at);
  await page.waitForTimeout(120);
  // The second tap lands on the chooser's camera, if the chooser has it there.
  await page.mouse.click(...at);
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "choose");
  await expect(page.locator("#photo-phone")).toBeVisible();
  await expect(page.locator("#camera-view")).toBeHidden();
  expect(capture.revoked).toBe(0);
  // A moment later it takes its press.
  await page.waitForTimeout(SETTLE_MS);
  await page.locator("#photo-here").click();
  await expect(page.locator("#camera-view")).toBeVisible();
});

test("a page with no homework on it asks for another photo; «Volver» closes the ways and ends the phone's code", async ({ page }) => {
  const capture: Capture = { minted: 0, revoked: 0, photo: null };
  await session(page, capture);
  await page.locator("#tools-tab").click();
  await page.locator('#tools [data-tool="camera"]').click();
  await expect(page.locator("#photo-phone")).toBeVisible();
  capture.photo = await jpeg(page);
  await expect(page.locator("#homework-review")).toBeVisible({ timeout: 10_000 });
  await page.evaluate(() => window.standIn.tells("aule.homework", JSON.stringify({ state: "failed", reason: "no_homework", revision: 1 })));
  // Back at the ways, with a new code, and the line that says why.
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "choose");
  await expect(page.locator(".session-message")).toContainText("No pude leer tu tarea: toma otra foto.");
  await expect.poll(() => capture.minted).toBe(2);
  await expect(page.locator("#photo-phone")).toBeVisible();
  // «Volver»: the board as it was, and the code ended.
  const revoked = capture.revoked;
  await page.locator("#tools-tab").click();
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "drawing");
  await expect(page.locator("#photo-choose")).toBeHidden();
  await expect.poll(() => capture.revoked).toBe(revoked + 1);
  await expect(page.locator("#photo-qr-path")).not.toHaveAttribute("d", /./);
  await expect(page.locator("#tools-tab")).toContainText("Herramientas");
});

test("«Volver a tomar foto» drops the chosen file and the camera sends a single frame", async ({ page }) => {
  const capture: Capture = { minted: 0, revoked: 0, photo: null };
  await session(page, capture);
  await page.locator("#upload-file").setInputFiles({ name: "tarea.jpg", mimeType: "image/jpeg", buffer: await jpeg(page) });
  await expect(page.locator("#homework-review")).toBeVisible();
  await expect.poll(async () => (await asked(page)).at(-1)?.source).toBe("file");
  await page.locator("#homework-retake").click();
  expect((await asked(page)).at(-1)).toEqual({ action: "retake", revision: 1 });
  await expect(page.locator("#stage")).toHaveAttribute("data-shows", "choose");
  await expect(page.locator("#homework-review")).toBeHidden();
  await page.waitForTimeout(SETTLE_MS);
  await page.locator("#photo-here").click();
  await expect(page.locator("#camera-view")).toBeVisible();
  // A synthetic camera frame, without access to a camera.
  await expect(page.locator("#cam-send")).toBeDisabled();
  await page.locator("#camera").evaluate(async (video: HTMLVideoElement) => {
    const source = document.createElement("canvas");
    source.width = 640;
    source.height = 480;
    video.srcObject = source.captureStream();
    source.getContext("2d")!.fillRect(0, 0, 640, 480);
    await video.play();
  });
  await expect(page.locator("#cam-send")).toBeEnabled();
  await page.locator("#cam-send").click();
  await expect(page.locator("#homework-review")).toBeVisible();
  await expect.poll(async () => (await asked(page)).at(-1)?.source).toBe("camera");
  const sent = await page.evaluate(() => window.standIn.sent);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({ topic: "aule.photo", attributes: { width: "640", height: "480" }, bytes: 640 * 480 * 4 });
});

test.describe("the photo on a touch screen", () => {
  test.use({ hasTouch: true });

  // Regression: #602. A short sheet could clip the last line on a phone, with the
  // student's handwriting too small to compare in the other half of the board.
  test("a short sheet fits and the photo opens larger without sending another copy", async ({ page }) => {
    const capture: Capture = { minted: 0, revoked: 0, photo: null };
    await session(page, capture);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.locator("#upload-file").setInputFiles({ name: "tarea.jpg", mimeType: "image/jpeg", buffer: await jpeg(page) });
    await expect.poll(async () => (await asked(page)).at(-1)?.action).toBe("read");
    await page.evaluate(sheet => window.standIn.tells("aule.homework", JSON.stringify({ state: "proposed", revision: 1, sheet })), SHEET);
    const last = page.locator("#homework-sheet .homework-illegible");
    await expect.soft(last).toBeInViewport({ ratio: 0.99 });
    const open = page.getByRole("button", { name: "Ampliar foto" });
    const photo = page.locator("#homework-photo");
    const small = (await photo.boundingBox())!;
    await expect(open).toBeVisible();
    // Regression: #602, the icon's mask was painted white on the white photo surface.
    const icon = open.locator(".icon");
    await expect(icon).toBeVisible();
    expect(await icon.evaluate(node => getComputedStyle(node).backgroundColor === getComputedStyle(node).color)).toBe(true);
    await open.tap();
    const enlarged = page.getByRole("dialog", { name: "Tu foto" });
    await expect(enlarged).toBeVisible();
    await expect(enlarged.locator("#homework-photo")).toBeVisible();
    await expect(photo).toBeInViewport({ ratio: 0.99 });
    expect((await photo.boundingBox())!.width).toBeGreaterThan(2 * small.width);
    const close = enlarged.getByRole("button", { name: "Cerrar foto" });
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await expect(page.locator(".homework-panel #homework-photo")).toBeVisible();
    await open.press("Enter");
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(close).toBeInViewport({ ratio: 0.99 });
    await close.tap();
    await expect(enlarged).toBeHidden();
    expect(await asked(page)).toHaveLength(1);
    expect(await page.evaluate(() => window.standIn.sent)).toHaveLength(1);
    await page.locator("#homework-approve").tap();
    await expect(photo).toHaveJSProperty("width", 0);
    await expect(page.locator("#board-swap")).toBeVisible();
  });

  // Regression: #602, a short screen clipped the QR and the review tabs reached into the conversation.
  test("both ways to take the photo fit, and each tab stays under its own panel in either orientation", async ({ page }) => {
    const capture: Capture = { minted: 0, revoked: 0, photo: null };
    await session(page, capture);
    await page.evaluate(() => window.standIn.says("Muéstrame los ejercicios de tu cuaderno."));
    const sizes = [[320, 568], [375, 812], [560, 320], [568, 320], [640, 360], [667, 375], [812, 375], [900, 640]];
    await page.locator("#tools-tab").tap();
    await page.locator('#tools [data-tool="camera"]').tap();
    await expect(page.locator("#photo-phone")).toBeVisible();
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const clipped = await page.locator(".work").evaluate((work) => {
        const bounds = work.getBoundingClientRect();
        return [...work.querySelectorAll("#camera-title, #photo-here, #photo-qr, #photo-phone-label")].filter((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          return left < bounds.left || right > bounds.right || top < bounds.top || bottom > bounds.bottom;
        }).map((element) => element.id);
      });
      expect.soft(clipped, String(width)).toEqual([]);
    }
    await page.waitForTimeout(SETTLE_MS);
    await page.locator("#photo-here").tap();
    await expect(page.locator("#camera-view")).toBeVisible();
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await expect(page.locator("#cam-send")).toBeInViewport({ ratio: 0.99 });
      await expect(page.locator("#cam-cancel")).toBeInViewport({ ratio: 0.99 });
    }
    // Regression: on a short phone held upright what the camera sees was a thumbnail, 64 px tall at
    // 375 × 553, so the page could not be made out before «Listo». The conversation steps aside while
    // the child aims, and it is 160 px or more, with «Listo», «Cancelar» and the bar to talk in sight.
    for (const [width, height] of [[375, 553], [360, 584], [320, 568]]) {
      await page.setViewportSize({ width, height });
      expect((await page.locator("#camera-view").boundingBox())!.height, `${width} × ${height}`).toBeGreaterThanOrEqual(160);
      for (const control of ["#cam-send", "#cam-cancel", "#talk", "#tools-tab"]) await expect(page.locator(control), `${control} at ${width} × ${height}`).toBeInViewport({ ratio: 0.99 });
      await expect(page.locator(".session-chat")).toBeHidden();
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.locator(".session-chat")).toBeVisible();
    // Regression: on a phone on its side what the camera sees was 105 px tall at 740 × 360, with
    // «Listo» and «Cancelar» 4 px apart under it. They stand beside it, one over the other.
    for (const [width, height] of [[740, 360], [667, 375], [568, 320]]) {
      await page.setViewportSize({ width, height });
      const view = (await page.locator("#camera-view").boundingBox())!;
      const send = (await page.locator("#cam-send").boundingBox())!, cancel = (await page.locator("#cam-cancel").boundingBox())!;
      // 44 px at 568 × 320 and 105 px at 740 × 360 before.
      expect(view.height, `the picture at ${width} × ${height}`).toBeGreaterThanOrEqual(height === 320 ? 90 : 140);
      expect(send.x, `«Listo» beside the picture at ${width} × ${height}`).toBeGreaterThanOrEqual(view.x + view.width);
      expect(cancel.y - (send.y + send.height), `«Cancelar» under «Listo» at ${width} × ${height}`).toBeGreaterThanOrEqual(8);
      for (const control of ["#cam-send", "#cam-cancel", "#talk", "#tools-tab"]) await expect(page.locator(control), `${control} at ${width} × ${height}`).toBeInViewport({ ratio: 0.99 });
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await page.locator("#cam-cancel").tap();
    await page.locator("#tools-tab").tap();
    await page.locator('#tools [data-tool="camera"]').tap();
    await expect(page.locator("#photo-phone")).toBeVisible();
    capture.photo = await jpeg(page);
    await expect(page.locator("#homework-review")).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await asked(page)).at(-1)?.action).toBe("read");
    const items = Array.from({ length: 12 }, (_, i) => ({ ...SHEET.items[i === 2 ? 2 : 0], label: String(i + 1) }));
    const sheet = { ...SHEET, items, title: "Fracciones".repeat(7) };
    await page.evaluate((sheet) => window.standIn.tells("aule.homework", JSON.stringify({ state: "proposed", revision: 1, sheet })), sheet);
    await expect(page.locator("#homework-sheet")).toBeVisible();
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const fit = await page.locator("#homework-review").evaluate((review) => {
        const [photo, sheet] = [...review.querySelectorAll(".homework-panel")];
        const a = photo.getBoundingClientRect(), b = sheet.getBoundingClientRect();
        const surface = sheet.querySelector(".homework-surface")!;
        return {
          beside: a.right <= b.left && a.top === b.top,
          tabs: [photo, sheet].every((panel) => {
            const tab = panel.querySelector(".board-tab")!.getBoundingClientRect(), box = panel.getBoundingClientRect();
            return tab.left >= box.left && tab.right <= box.right && tab.height >= 38 && document.elementFromPoint(tab.left + tab.width / 2, tab.top + 43.5)?.closest(".board-tab") === panel.querySelector(".board-tab") && tab.bottom <= review.getBoundingClientRect().bottom + 1;
          }),
          lines: [...sheet.querySelectorAll(".homework-item")].every((item) =>
            item.children[0].getBoundingClientRect().bottom > item.children[1].getBoundingClientRect().top),
          fits: surface.scrollWidth <= surface.clientWidth,
        };
      });
      expect.soft(fit, String(width)).toEqual({ beside: true, tabs: true, lines: true, fits: true });
    }
    // Longer sheets scroll to the final exercise without moving either tab off screen.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.locator("#homework-sheet").evaluate(sheet => { sheet.parentElement!.scrollTop = sheet.scrollHeight; });
    await expect(page.locator("#homework-sheet .homework-item").last()).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator("#homework-approve")).toBeInViewport({ ratio: 0.99 });
    await page.locator("#homework-approve").tap();
    // Neither tab can cover an instruction, even in the narrower column of a phone on its side.
    for (const tab of ["Tarea", "Pizarra"]) {
      if (tab === "Pizarra") await page.locator("#board-swap").tap();
      await expect(page.locator("#board-swap")).toHaveText(tab);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const board = (await page.locator("#whiteboard").boundingBox())!;
        const tools = (await page.locator("#tools-tab").boundingBox())!;
        const swap = (await page.locator("#board-swap").boundingBox())!;
        expect(Math.abs(tools.x + tools.width / 2 - board.x - board.width / 2)).toBeLessThan(1);
        expect(tools.x + tools.width).toBeLessThanOrEqual(swap.x);
        expect(swap.y).toBe(tools.y);
      }
    }
    // The desktop tile must leave the last answer in reach even on a full sheet.
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.locator("#homework-big").evaluate((article) => { article.scrollTop = article.scrollHeight; });
    const answer = await page.locator("#homework-big .homework-answer").last().boundingBox();
    expect(answer!.y + answer!.height).toBeLessThanOrEqual((await page.locator("#board-swap").boundingBox())!.y);
    // Regression: a laptop's short window (1366 × 768 under a browser's bars) took the phone's tab and
    // Aule's card as a strip. It keeps the sketch's tile in the board's corner and Aule's face in its
    // box; a phone on its side keeps the tab and the strip, wider than 900 px too.
    for (const [width, height, sketch] of [[1366, 625, true], [1280, 593, true], [915, 412, false], [740, 360, false]] as const) {
      await page.setViewportSize({ width, height });
      const swap = (await page.locator("#board-swap").boundingBox())!;
      // The tile is 72 px tall; the tab, 38.
      expect(Math.round(swap.height) === 72, `the tile at ${width} × ${height}`).toBe(sketch);
      expect((await page.locator("#mascot").boundingBox())!.width > 100, `Aule's face at ${width} × ${height}`).toBe(sketch);
    }
  });
});
