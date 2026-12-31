// The phone's page (web/src/phone-photo-page.ts, served at <base path>/foto) as
// a phone opens it from a session's QR: on an iPhone (WebKit as Playwright's
// iPhone 13) and in Chromium. The page is the built one from the tests'
// server; its one request, api/capture/photo, is stood in for here. The
// camera's photo is a stand-in drawn on a canvas, 1600 by 1200 as stored, red
// in its stored top-left corner, with an Exif segment that turns it a quarter
// clockwise and names a made-up camera. What is sent must be the right way up,
// no side over 1024, with no APP1, and kept by the server's own check
// (src/capture.ts photoProblem).
import { expect, test, type Page } from "@playwright/test";

import { photoProblem } from "../../src/capture.ts";
import { MAX_PHOTO_SIDE, PHOTO_TYPE } from "../../web/src/contracts/capture.ts";

const CODE = "Synthetic_code-0123456";
// Exif as a camera writes it, big-endian: Model "Synthetic" and Orientation 6 (turn a quarter clockwise).
const TIFF = Buffer.concat([
  Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x02]),
  Buffer.from([0x01, 0x10, 0x00, 0x02, 0x00, 0x00, 0x00, 0x0a, 0x00, 0x00, 0x00, 0x26]),
  Buffer.from([0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00]),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
  Buffer.from("Synthetic\0", "latin1"),
]);
const EXIF = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 8 + TIFF.length]), Buffer.from("Exif\0\0", "latin1"), TIFF]);

test.use({ locale: "es-PE" });
test.beforeEach(async ({}, info) => {
  test.skip(!["chromium", "iphone"].includes(info.project.name), "a phone's page: on an iPhone, and in Chromium");
});

type Sent = { method: string; path: string; headers: Record<string, string>; body: Buffer };

/**
 * Stands in for the page's server: keeps each photo sent, and answers with
 * `answer()`'s status, or drops the connection for "network". `held` keeps the
 * answer back until it settles.
 */
async function photosTo(page: Page, answer: () => number | "network" = () => 204, held: Promise<void> = Promise.resolve()): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.route("**/api/capture/photo", async (route) => {
    const request = route.request();
    sent.push({ method: request.method(), path: new URL(request.url()).pathname, headers: await request.allHeaders(), body: request.postDataBuffer() ?? Buffer.alloc(0) });
    await held;
    const status = answer();
    if (status === "network") return route.abort("connectionreset");
    return route.fulfill(status === 204 ? { status } : { status, json: { error: status === 401 ? "wrong_code" : "busy" } });
  });
  return sent;
}

/** The camera's photo, stood in for (see the top of this file), drawn on a page with no policy of its own. */
async function cameraPhoto(page: Page): Promise<Buffer> {
  const blank = await page.context().newPage();
  const drawn = await blank.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 1200;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, 1600, 1200);
    context.fillStyle = "#ff0000";
    context.fillRect(0, 0, 400, 300);
    return canvas.toDataURL("image/jpeg", 0.9);
  });
  await blank.close();
  const jpeg = Buffer.from(drawn.slice(drawn.indexOf(",") + 1), "base64");
  // After the JFIF segment the canvas wrote, where a camera's Exif goes.
  const after = jpeg[3] === 0xe0 ? 4 + jpeg.readUInt16BE(4) : 2;
  return Buffer.concat([jpeg.subarray(0, after), EXIF, jpeg.subarray(after)]);
}

/** The JPEG's segments up to its scan, by marker, and the size its frame says. */
function segmentsOf(jpeg: Buffer) {
  const markers: number[] = [];
  let size = { width: 0, height: 0 };
  for (let at = 2; at + 4 <= jpeg.length && jpeg[at] === 0xff;) {
    const marker = jpeg[at + 1];
    markers.push(marker);
    if (marker === 0xda) break;
    if (marker >= 0xc0 && marker <= 0xc2) size = { width: jpeg.readUInt16BE(at + 7), height: jpeg.readUInt16BE(at + 5) };
    at += 2 + jpeg.readUInt16BE(at + 2);
  }
  return { markers, size };
}

/** Colours of the sent JPEG at a few places, as a browser draws it: red where the camera's top-left corner was. */
async function coloursOf(page: Page, jpeg: Buffer) {
  const blank = await page.context().newPage();
  const colours = await blank.evaluate(async (base64) => {
    const picture = new Image();
    picture.src = `data:image/jpeg;base64,${base64}`;
    await picture.decode();
    const canvas = document.createElement("canvas");
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(picture, 0, 0);
    const red = (x: number, y: number) => {
      const [r, g, b] = context.getImageData(x, y, 1, 1).data;
      return r > 200 && g < 90 && b < 90;
    };
    return { topRight: red(740, 30), topLeft: red(30, 30), lower: red(740, 300), bottomLeft: red(30, 1000) };
  }, jpeg.toString("base64"));
  await blank.close();
  return colours;
}

/** Takes `photo` with the camera's button (or `button`), as the phone's chooser hands it over. */
async function take(page: Page, photo: Buffer, button = "Abrir la cámara") {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: button, exact: true }).click()]);
  expect(chooser.isMultiple()).toBe(false);
  await chooser.setFiles({ name: "tarea.jpg", mimeType: "image/jpeg", buffer: photo });
}

test("a photo goes the right way up, no side over 1024 and without its Exif, with the code as its bearer, and «Tomar otra» sends another", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  const sent = await photosTo(page);
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByRole("img", { name: "Aule" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Toma la foto de tu tarea");
  await expect(page.getByRole("status")).toHaveText("");
  await expect(page.getByRole("button")).toHaveText(["Abrir la cámara"]);

  await take(page, photo);
  const preview = page.getByRole("img", { name: "La foto de tu tarea" });
  await expect(preview).toBeVisible();
  await expect(page.getByRole("button")).toHaveText(["Enviar", "Tomar otra"]);
  // The photo is drawn the right way up: taller than wide, and only as large as is sent.
  expect(await preview.evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])).toEqual([768, MAX_PHOTO_SIDE]);

  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByRole("status")).toHaveText("Listo. Mira la pantalla.");
  await expect(page.getByRole("button")).toHaveText(["Tomar otra"]);
  await expect(preview).toBeHidden();
  // Regression: #601. A hidden canvas still held the image after a successful send.
  await expect(page.locator("#photo-preview")).toHaveJSProperty("width", 0);

  expect(sent).toHaveLength(1);
  const [first] = sent;
  expect(first.method).toBe("POST");
  expect(first.path).toBe("/playground/api/capture/photo");
  expect(first.headers.authorization).toBe(`Bearer ${CODE}`);
  expect(first.headers["content-type"]).toBe(PHOTO_TYPE);
  expect(first.headers.origin).toBe(new URL(page.url()).origin);
  expect(first.headers.referer).toBeUndefined();
  // What the server keeps: a whole JPEG with no APP1, and nothing of the camera's.
  expect(photoProblem(first.body)).toBeNull();
  const { markers, size } = segmentsOf(first.body);
  expect(markers).not.toContain(0xe1);
  expect(size).toEqual({ width: 768, height: MAX_PHOTO_SIDE });
  expect(first.body.includes("Synthetic")).toBe(false);
  expect(first.body.includes("Exif")).toBe(false);
  // Turned as the Exif said: the camera's top-left corner is now the top right.
  expect(await coloursOf(page, first.body)).toEqual({ topRight: true, topLeft: false, lower: false, bottomLeft: false });

  // The same code takes another.
  await take(page, photo, "Tomar otra");
  await expect(page.getByRole("button")).toHaveText(["Enviar", "Tomar otra"]);
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByRole("status")).toHaveText("Listo. Mira la pantalla.");
  expect(sent).toHaveLength(2);
  expect(sent[1].headers.authorization).toBe(`Bearer ${CODE}`);
  expect(problems).toEqual([]);
});

test("while a photo is on its way the buttons take no press, and the keyboard keeps its place", async ({ page }) => {
  let release = () => {};
  const sent = await photosTo(page, () => 204, new Promise<void>((resolve) => (release = resolve)));
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  await take(page, photo);
  const send = page.getByRole("button", { name: "Enviar" });
  // The camera's button went, so the keyboard is on «Enviar», and Enter sends.
  await expect(send).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Enviando la foto…");
  await expect(send).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Tomar otra" })).toHaveAttribute("aria-disabled", "true");
  await expect(send).toBeFocused();
  // A second press, and the camera's, do nothing while the first is out.
  await send.evaluate((button: HTMLButtonElement) => button.click());
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 500 }).catch(() => null),
    page.getByRole("button", { name: "Tomar otra" }).evaluate((button: HTMLButtonElement) => button.click()),
  ]);
  expect(chooser).toBeNull();
  // «Enviando la foto…» shows before the photo gets here.
  await expect.poll(() => sent.length, "photos sent").toBeGreaterThan(0);
  expect(sent).toHaveLength(1);
  release();
  await expect(page.getByRole("status")).toHaveText("Listo. Mira la pantalla.");
  await expect(page.getByRole("button", { name: "Tomar otra" })).toBeFocused();
  expect(sent).toHaveLength(1);
});

test("a code that expired, was spent or never was says to scan the new one, and offers nothing else", async ({ page }) => {
  const sent = await photosTo(page, () => 401);
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  await take(page, photo);
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByRole("status")).toHaveText("Este código ya venció. Escanea el nuevo en la pantalla.");
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "La foto de tu tarea" })).toBeHidden();
  await expect(page.locator("#photo-preview")).toHaveJSProperty("width", 0);
  await page.locator("#photo-retry").dispatchEvent("click");
  expect(sent).toHaveLength(1);
});

// Regression: #601. Scanning a second QR in this tab only changed the fragment.
// The old picture and the original recipient both stayed selected.
test("a new code in this tab starts empty and sends only a new selection to the new screen", async ({ page }) => {
  const sent = await photosTo(page);
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  await take(page, photo);
  await expect(page.locator("#photo-send")).toBeVisible();
  const next = "Synthetic_code-9876543";
  await page.evaluate(code => { location.hash = code; }, next);
  await expect(page.getByRole("button")).toHaveText(["Abrir la cámara"]);
  await expect(page.locator("#photo-preview")).toHaveJSProperty("width", 0);
  await page.locator("#photo-send").dispatchEvent("click");
  await take(page, photo);
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByRole("status")).toHaveText("Listo. Mira la pantalla.");
  expect(sent.map(request => request.headers.authorization)).toEqual([`Bearer ${next}`]);
});

// A synthetic delay between drawing the replacement and producing its JPEG.
async function holdEncoding(page: Page) {
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      HTMLCanvasElement.prototype.toBlob = encode;
      Object.assign(window, { finishPhoto: () => encode.apply(this, args) });
    };
  });
}

// Regression: #601. «Enviar» still sent the previous photo while the new JPEG was encoding.
test("replacing a photo retires the first send button until the new file is ready", async ({ page }) => {
  const sent = await photosTo(page);
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  await take(page, photo);
  await expect(page.locator("#photo-send")).toBeVisible();
  await holdEncoding(page);
  await take(page, photo, "Tomar otra");
  await page.waitForFunction(() => "finishPhoto" in window);
  await expect(page.locator("#photo-send")).toBeHidden();
  await expect(page.getByRole("status")).toHaveText("Preparando la foto…");
  await page.locator("#photo-send").dispatchEvent("click");
  await page.evaluate(() => (window as typeof window & { finishPhoto(): void }).finishPhoto());
  await expect(page.locator("#photo-send")).toBeVisible();
  expect(sent).toHaveLength(0);
  await page.locator("#photo-send").click();
  await expect(page.getByRole("status")).toHaveText("Listo. Mira la pantalla.");
  expect(sent).toHaveLength(1);
});

// Regression: #601. A cached page could bring back the previous preview, including after a late encode.
test("leaving before encoding finishes clears the picture even on a page restored from cache", async ({ page }) => {
  const sent = await photosTo(page);
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  await holdEncoding(page);
  await take(page, photo);
  await page.waitForFunction(() => "finishPhoto" in window);
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    (window as typeof window & { finishPhoto(): void }).finishPhoto();
  });
  await expect(page.locator("#photo-preview")).toHaveJSProperty("width", 0);
  await expect(page.getByRole("button")).toHaveText(["Abrir la cámara"]);
  expect(sent).toHaveLength(0);
});

test("opened with no code, the page says to scan the screen's and opens no camera", async ({ page }) => {
  const sent = await photosTo(page);
  await page.goto("foto");
  await expect(page.getByRole("status")).toHaveText("Este código ya venció. Escanea el nuevo en la pantalla.");
  await expect(page.getByRole("button")).toHaveCount(0);
  expect(sent).toEqual([]);
});

test("any other failure says so and offers to try again, which sends the same photo", async ({ page }) => {
  const answers: (number | "network")[] = ["network", 503, 204];
  const sent = await photosTo(page, () => answers.shift() ?? 204);
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  await take(page, photo);
  await page.getByRole("button", { name: "Enviar" }).click();
  for (const refused of ["a dropped connection", "a 503"]) {
    await expect(page.getByRole("status"), refused).toHaveText("No se pudo enviar la foto.");
    await expect(page.getByRole("button")).toHaveText(["Intentar otra vez", "Tomar otra"]);
    await expect(page.getByRole("img", { name: "La foto de tu tarea" })).toBeVisible();
    await page.getByRole("button", { name: "Intentar otra vez" }).click();
  }
  await expect(page.getByRole("status")).toHaveText("Listo. Mira la pantalla.");
  expect(sent).toHaveLength(3);
  expect(sent[1].body.equals(sent[0].body) && sent[2].body.equals(sent[0].body)).toBe(true);
});

test("a file the browser cannot read as a picture asks for another photo, and sends nothing", async ({ page }) => {
  const sent = await photosTo(page);
  await page.goto(`foto#${CODE}`);
  await take(page, Buffer.from("not a photo"));
  await expect(page.getByRole("status")).toHaveText("No se pudo abrir la foto. Toma otra.");
  await expect(page.getByRole("button")).toHaveText(["Tomar otra"]);
  await expect(page.getByRole("img", { name: "La foto de tu tarea" })).toBeHidden();
  expect(sent).toEqual([]);
});

test("on a 360 px phone every control is a 44 px target inside the screen, and nothing runs off its side", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const answers = [503, 204];
  await photosTo(page, () => answers.shift() ?? 204);
  const photo = await cameraPhoto(page);
  await page.goto(`foto#${CODE}`);
  const targets = async (state: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth), state).toBeLessThanOrEqual(360);
    for (const button of await page.getByRole("button").all()) {
      const box = (await button.boundingBox())!;
      expect(box.height, `${state}: ${await button.textContent()}`).toBeGreaterThanOrEqual(44);
      expect(box.x, state).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, state).toBeLessThanOrEqual(360);
    }
  };
  await targets("ready");
  await take(page, photo);
  await expect(page.getByRole("button", { name: "Enviar" })).toBeVisible();
  await targets("taken");
  // The photo and the buttons under it fit the phone's screen together.
  const send = (await page.getByRole("button", { name: "Enviar" }).boundingBox())!;
  expect(send.y + send.height).toBeLessThanOrEqual(740);
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByRole("button", { name: "Intentar otra vez" })).toBeVisible();
  await targets("failed");
  await page.getByRole("button", { name: "Intentar otra vez" }).click();
  await expect(page.getByRole("status")).toHaveText("Listo. Mira la pantalla.");
  await targets("sent");
});

test.describe("on a phone in English", () => {
  test.use({ locale: "en-US" });

  test("the page speaks English", async ({ page }) => {
    await photosTo(page);
    const photo = await cameraPhoto(page);
    await page.goto(`foto#${CODE}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveTitle("Aule · Homework photo");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Take a photo of your homework");
    await take(page, photo, "Open the camera");
    await expect(page.getByRole("img", { name: "The photo of your homework" })).toBeVisible();
    await expect(page.getByRole("button")).toHaveText(["Send", "Take another"]);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("status")).toHaveText("Done. Look at the screen.");
  });
});
