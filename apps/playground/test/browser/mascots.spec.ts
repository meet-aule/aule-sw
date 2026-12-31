// A05's mascots in each browser of playwright.config.ts (AUL-11, FIGMA.md D53), on A05's
// first step (D61): the mascot of the student's latest session is chosen already; a tap
// chooses another and goes on to the microphone, and the arrow keys choose without going
// on; the session's faces wear it at once, and the platform is asked to keep it as the
// session starts; each face is drawn and hops when it is tapped where WebGL2 draws faces, and the
// names alone do the job where it does not. Of the faces only the chosen one moves, the others
// being stills, and no face of a screen that does not show is drawn (public/faces.js). In Spanish and
// in English, as the student reads them. The platform is stood in for by routes, as a signed-in family sees it.
import { expect, test, type Page } from "@playwright/test";
import { toTheStart } from "./lobby.ts";

const MASCOTS = ["cuy", "rex", "miso", "hop", "bao", "axolotl", "spinosaurus", "velociraptor", "hummingbird", "platypus"];
const NAMES = {
  es: ["Cuy", "T. rex", "Gato", "Conejo", "Oso panda", "Ajolote", "Espinosaurio", "Velociraptor", "Colibrí", "Ornitorrinco"],
  en: ["Guinea pig", "T. rex", "Cat", "Bunny", "Panda", "Axolotl", "Spinosaurus", "Velociraptor", "Hummingbird", "Platypus"],
};

type Kept = { student_id: string; mascot: string };

type Way = {
  // What the platform kept; the playground's server sends the cuy for a child who never chose.
  mascot?: string;
  // The subjects the platform keeps, so a session is asked what it is for (SE00) unless it is the first.
  subjects?: string[];
  // The student's latest sessions: none is session zero, which skips SE00.
  sessions?: object[];
  // A session of the student's still open: A05 offers to carry it on, or to start another.
  open?: boolean;
};

async function openLobby(page: Page, language: "es" | "en", way: string | Way): Promise<{ kept: Kept[]; errors: string[] }> {
  const { mascot = "cuy", subjects, sessions = [], open = false } = typeof way === "string" ? { mascot: way } : way;
  const kept: Kept[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/account", (route) =>
    route.fulfill({
      json: {
        signed_in: true,
        ...(subjects ? { subjects } : {}),
        students: [{ id: "synthetic", name: "Lucía", language, mascot, interests: ["dinosaurios"] }],
      },
    }),
  );
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions } }));
  await page.route("**/api/session/recovery", (route) =>
    route.fulfill({ json: open ? { available: true, student_id: "synthetic", session_id: "synthetic-session" } : { available: false } }),
  );
  // No session starts here: the day's sessions are used up, as the server says.
  await page.route("**/api/session", (route) => route.fulfill({ status: 402, json: { error: "plan_limit", reason: "day_used" } }));
  await page.route("**/api/session/end", (route) => route.fulfill({ json: { ended: true } }));
  await page.route("**/api/session/resume", (route) => route.fulfill({ status: 409, json: { error: "failed" } }));
  await page.route("**/api/student/mascot", async (route) => {
    const body = route.request().postDataJSON() as Kept;
    kept.push(body);
    await route.fulfill({ json: { mascot: body.mascot } });
  });
  await page.goto("./");
  await page.locator(".student-go").first().click();
  if (subjects && sessions.length > 0 && !open) {
    // SE00 asks what the session is for; «No lo sé» leaves it to Aule and goes on to A05.
    await expect(page.locator('section[data-screen="a04"]')).toBeVisible();
    await page.waitForTimeout(400);
    await page.locator('#kinds button[data-kind=""]').click();
  }
  await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
  // A05 takes no tap where the last screen's was for its first 1.2 s (screens.js): the test waits as a child would.
  await page.waitForTimeout(1300);
  return { kept, errors };
}

const sessionFace = (page: Page) =>
  page.evaluate(() => (document.getElementById("mascot") as HTMLElement & { spec?: { id?: string } }).spec?.id ?? null);

/** Whether this browser draws faces: the page's own question (canDrawFaces in public/pixels.js), asked again here. */
const drawsFaces = (page: Page) => page.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")));

/** Keeps the id of each face that hops on A05 from now on, and returns how to read them. */
async function hearPokes(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const pokes: string[] = [];
    (window as unknown as { pokes: string[] }).pokes = pokes;
    document.getElementById("pets")?.addEventListener("poke", (event) => pokes.push((event.target as HTMLElement).id));
  });
  return () => page.evaluate(() => (window as unknown as { pokes: string[] }).pokes);
}

// A face as the engine has it: `ready` once its first frame is drawn, `active` while it is drawn every frame.
type Face = HTMLElement & { mascot?: { ready: boolean; active: boolean } | null };

/**
 * How each of A05's tiles is drawn now, in their order: "moves" (it is drawn every frame), "still" (it was drawn,
 * and is left at that frame) or "waits" (its frame is yet to be drawn).
 */
const tiles = (page: Page) =>
  page.evaluate(
    (ids) =>
      ids.map((id) => {
        const mascot = (document.getElementById(`pet-${id}`) as Face | null)?.mascot;
        return !mascot?.ready ? "waits" : mascot.active ? "moves" : "still";
      }),
    MASCOTS,
  );

// Each still is drawn in its turn, the next when the last is drawn. Where WebGL is drawn without a graphics
// chip, as in the tests' Chromium, a face's first frame takes a second or two: all the faces take this long at most.
const ALL_DRAWN_MS = 20_000;

for (const language of ["es", "en"] as const) {
  test(`in ${language}, the latest session's mascot is chosen already, and a tap or the arrows choose another, which is kept`, async ({ page }) => {
    const seen = await openLobby(page, language, "rex");
    const pets = page.getByRole("group", { name: language === "es" ? "Elige la apariencia de Aule, tu tutor" : "Choose how Aule, your tutor, looks" });
    await expect(pets).toBeVisible();
    const radios = pets.getByRole("radio");
    const options = await radios.evaluateAll(elements => elements.map(element => {
      const input = element as HTMLInputElement;
      return [input.value, input.labels?.[0]?.innerText.trim()];
    }));
    expect(options).toEqual(MASCOTS.map((id, i) => [id, NAMES[language][i]]));
    const accessible = await pets.ariaSnapshot();
    for (const name of NAMES[language]) expect(accessible).toContain(`radio "${name}"`);
    // One tap on «Empezar la sesión» would keep the dinosaur.
    const dino = pets.getByRole("radio", { name: NAMES[language][1], exact: true });
    await expect(dino).toBeChecked();
    expect(seen.kept).toEqual([]);

    // The arrows move between them, as between any radio buttons, and stay on this step.
    await dino.focus();
    await page.keyboard.press("ArrowRight");
    await expect(pets.getByRole("radio", { name: NAMES[language][2], exact: true })).toBeChecked();
    await expect(pets).toBeVisible();
    // Enter goes on with the one chosen, and «Volver» comes back to it.
    await page.keyboard.press("Enter");
    await expect(page.locator("#lobby-check")).toBeVisible();
    await expect(page.locator("#a05-title")).toBeFocused();
    await page.locator("#lobby-back").press("Enter");
    await expect(pets.getByRole("radio", { name: NAMES[language][2], exact: true })).toBeChecked();

    // A tap on another, on its name, chooses it and goes on to the microphone.
    await page.locator("#pet-name-hop").click();
    await expect(page.locator("#lobby-check")).toBeVisible();
    await expect(pets).toBeHidden();
    await expect(page.locator("#a05-title")).toHaveText(language === "es" ? "¿Hablamos?" : "Shall we talk?");
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLInputElement>("#pets :checked")?.value)).toBe("hop");
    // Choosing keeps nothing yet; starting the session does.
    expect(seen.kept).toEqual([]);
    const opening = page.waitForRequest(request => request.url().endsWith("/api/session"));
    await page.locator("#join").press("Enter");
    expect((await opening).postDataJSON().tutor_mascot).toBe("hop");
    await expect.poll(() => seen.kept).toEqual([{ student_id: "synthetic", mascot: "hop" }]);
    expect(seen.errors).toEqual([]);
  });
}

test("each mascot is drawn on A05, hops when it is tapped, and the session's faces wear it", async ({ page }) => {
  const seen = await openLobby(page, "es", "cuy");
  test.skip(!(await drawsFaces(page)), "no WebGL2 here: the names alone, tested below");
  await page.evaluate(() => customElements.whenDefined("wobnimo-mascot").then(() => true));
  await expect(page.locator("#pets")).toHaveClass(/has-mascot/);
  const pokes = await hearPokes(page);
  expect(await sessionFace(page)).toBe("cuy");
  const models = await page.locator("#pets wobnimo-mascot").evaluateAll(elements => elements.map(element => {
    const tile = element as Face & { spec?: { id: string } };
    return { id: tile.spec?.id, built: Boolean(tile.mascot) };
  }));
  expect(models).toEqual(MASCOTS.map(id => ({ id, built: true })));
  for (const id of MASCOTS) {
    await page.locator(`#pet-${id}`).click();
    // The tap goes on to the microphone, where the check's face is the one chosen; «Volver» comes back.
    await expect(page.locator("#lobby-check")).toBeVisible();
    await page.locator("#lobby-back").press("Enter");
    await expect(page.locator("#pets")).toBeVisible();
    const selection = await page.evaluate(() => ({
      choice: document.querySelector<HTMLInputElement>("#pets :checked")?.value,
      faces: ["check-face", "mascot", "ended-face"].map(id =>
        (document.getElementById(id) as (HTMLElement & { spec?: { id: string } }) | null)?.spec?.id),
    }));
    expect(selection).toEqual({ choice: id, faces: [id, id, id] });
  }
  // Each real tap hopped its visible tile exactly once, in the same order.
  expect(await pokes()).toEqual(MASCOTS.map(id => `pet-${id}`));
  expect(seen.errors).toEqual([]);
});

test("on A05 only the chosen mascot's tile moves, the others are stills, and no other screen's face is drawn", async ({ page }) => {
  const seen = await openLobby(page, "es", "hop");
  test.skip(!(await drawsFaces(page)), "no WebGL2 here: no face is drawn");
  // The latest session's mascot moves; each of the others was drawn once, and rests.
  await expect.poll(() => tiles(page), { timeout: ALL_DRAWN_MS }).toEqual(MASCOTS.map(id => id === "hop" ? "moves" : "still"));
  // A tap on another: that one moves, and the one that moved rests again. The tap went on to the
  // microphone, and «Volver» comes back to the faces.
  await page.locator("#pet-miso").click();
  await expect(page.locator("#lobby-check")).toBeVisible();
  await page.locator("#lobby-back").press("Enter");
  await expect(page.locator('#pets input[value="miso"]')).toBeChecked();
  await expect.poll(() => tiles(page)).toEqual(MASCOTS.map(id => id === "miso" ? "moves" : "still"));
  // Chosen with the keys, the same.
  await page.locator('#pets input[value="miso"]').focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator('#pets input[value="rex"]')).toBeChecked();
  await expect.poll(() => tiles(page)).toEqual(MASCOTS.map(id => id === "rex" ? "moves" : "still"));
  // The session's face and the farewell's were built again for each choice, and the entry's is the cuy's: none of
  // them is on A05, and none was ever drawn.
  const drawn = (ids: string[]) =>
    page.evaluate((faces) => faces.map((id) => Boolean((document.getElementById(id) as Face | null)?.mascot?.ready)), ids);
  expect(await sessionFace(page)).toBe("rex");
  expect(await drawn(["mascot", "ended-face", "entry-face"])).toEqual([false, false, false]);
  // A05's check, on the next step, wears the chosen mascot, and moves while it shows.
  await page.keyboard.press("Enter");
  await expect(page.locator("#lobby-check")).toBeVisible();
  await page.locator("#check-face").scrollIntoViewIfNeeded();
  await expect.poll(() => page.evaluate(() => (document.getElementById("check-face") as Face | null)?.mascot?.active ?? false)).toBe(true);
  expect(seen.errors).toEqual([]);
});

// A phone short of memory takes a page's WebGL context away. The engine then drew nothing over the
// face: in the middle of a session Aule was gone, with only its shadow left.
test("a face keeps its picture when the browser takes its drawing away, moves again, and can be changed meanwhile", async ({ page }) => {
  // Every shader is made twice, which takes a browser without a graphics chip most of this.
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const contexts: WebGL2RenderingContext[] = [];
    const getContext = HTMLCanvasElement.prototype.getContext as (...args: unknown[]) => unknown;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { value(this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      const context = getContext.call(this, kind, ...rest);
      if (kind === "webgl2" && context) contexts.push(context as WebGL2RenderingContext);
      return context;
    } });
    Object.assign(window, { takeAway: () => {
      for (const context of contexts.splice(0)) if (!context.isContextLost()) context.getExtension("WEBGL_lose_context")?.loseContext();
    } });
  });
  const seen = await openLobby(page, "es", "velociraptor");
  test.skip(!(await drawsFaces(page)), "no WebGL2 here: no face is drawn");
  const takeAway = () => page.evaluate(() => (window as unknown as { takeAway: () => void }).takeAway());
  const picture = (id: string) => page.evaluate((face) => {
    const canvas = document.getElementById(face)!.shadowRoot!.querySelector("canvas")!;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    return { painted: data.some((value, at) => at % 4 === 3 && value > 128), pixels: data.join() };
  }, id);
  // Every tile is drawn before, so that none is waiting for the engine.
  await expect.poll(() => tiles(page), { timeout: ALL_DRAWN_MS }).toEqual(MASCOTS.map(id => id === "velociraptor" ? "moves" : "still"));
  await takeAway();
  await page.waitForTimeout(500);
  const still = await picture("pet-velociraptor");
  expect(still.painted).toBe(true);
  // The browser does not give it back here: the page gets another, and the face moves again.
  await expect.poll(async () => (await picture("pet-velociraptor")).pixels !== still.pixels, { timeout: ALL_DRAWN_MS }).toBe(true);
  expect((await picture("pet-velociraptor")).painted).toBe(true);
  // Another mascot, chosen with the drawing taken away again: it is built, and drawn.
  await takeAway();
  await page.locator("#pet-rex").click();
  await expect(page.locator("#lobby-check")).toBeVisible();
  expect(await sessionFace(page)).toBe("rex");
  await page.locator("#check-face").scrollIntoViewIfNeeded();
  await expect.poll(async () => (await picture("check-face")).painted, { timeout: ALL_DRAWN_MS }).toBe(true);
  expect(seen.errors).toEqual([]);
});

test("with less motion asked for, A05's tiles are drawn and none goes on moving; a tap still chooses and hops", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const seen = await openLobby(page, "es", "cuy");
  test.skip(!(await drawsFaces(page)), "no WebGL2 here: no face is drawn");
  // The engine holds a face still for someone who asked for less motion: the chosen one too rests once it is drawn.
  const rest = MASCOTS.map(() => "still");
  await expect.poll(() => tiles(page), { timeout: ALL_DRAWN_MS }).toEqual(rest);
  const pokes = await hearPokes(page);
  await page.locator("#pet-bao").click();
  await expect(page.locator("#lobby-check")).toBeVisible();
  await page.locator("#lobby-back").press("Enter");
  await expect(page.locator('#pets input[value="bao"]')).toBeChecked();
  await expect.poll(pokes).toEqual(["pet-bao"]);
  await expect.poll(() => sessionFace(page)).toBe("bao");
  await expect.poll(() => tiles(page)).toEqual(rest);
  expect(seen.errors).toEqual([]);
});

test("where faces cannot be drawn, the names alone choose the mascot", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === "webgl2" ? null : (getContext as (...args: unknown[]) => unknown).call(this, kind, ...rest);
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });
  const seen = await openLobby(page, "en", "miso");
  await page.waitForLoadState("networkidle");
  expect(await page.locator("wobnimo-mascot").count()).toBe(0);
  await expect(page.locator("#pets")).not.toHaveClass(/has-mascot/);
  await expect(page.locator(".pet-face").first()).toBeHidden();
  await expect(page.getByRole("radio", { name: "Cat", exact: true })).toBeChecked();
  await page.getByText("Axolotl", { exact: true }).click();
  await expect(page.locator("#lobby-check")).toBeVisible();
  // The faces' step is hidden now, and its radio buttons out of the accessibility tree with it.
  await expect(page.locator('#pets input[value="axolotl"]')).toBeChecked();
  await page.locator("#join").press("Enter");
  await expect.poll(() => seen.kept).toEqual([{ student_id: "synthetic", mascot: "axolotl" }]);
  expect(seen.errors).toEqual([]);
});

// Regression: #490. AUL-11: the picker shows before a first session (D77), and every way a session starts keeps the mascot it starts
// with, the cuy a child never changed included (the platform sends the cuy for a child who never chose, so
// a start with it that sent nothing left children.tutor_mascot NULL).
const WAYS: [string, Way, string][] = [
  ["session zero, which skips SE00", { subjects: ["matematica"], sessions: [] }, "#join"],
  ["a later session, after SE00", { subjects: ["matematica"], sessions: [{ day: "2026-12-06", minutes: 10 }] }, "#join"],
  ["a family that keeps no subjects", {}, "#join"],
  ["carrying an open session on", { open: true }, "#resume"],
  ["starting another while one is open", { open: true }, "#restart"],
];
for (const [name, way, button] of WAYS) {
  test(`${name}: A05 has the mascots, and starting with the cuy keeps the cuy`, async ({ page }) => {
    const seen = await openLobby(page, "es", way);
    if (way.open) {
      // A session left open goes straight to the last step (D61), with the mascot it had.
      await expect(page.locator("#a05-title")).toHaveText("¿Seguimos donde nos quedamos?");
      await expect(page.locator("#pets")).toBeHidden();
      await expect(page.locator('#pets input[value="cuy"]')).toBeChecked();
    } else if (way.sessions?.length) {
      // Who had a session comes back at the microphone, wearing the face they had (D77).
      await expect(page.locator("#a05-title")).toHaveText("¿Hablamos?");
      await expect(page.locator("#pets")).toBeHidden();
      await expect(page.locator('#pets input[value="cuy"]')).toBeChecked();
    } else {
      await expect(page.getByRole("group", { name: "Elige la apariencia de Aule, tu tutor" })).toBeVisible();
      await expect(page.getByRole("radio", { name: "Cuy", exact: true })).toBeChecked();
      await toTheStart(page, "text");
    }
    await expect(page.locator(button)).toBeVisible();
    expect(seen.kept).toEqual([]);
    await page.locator(button).click();
    await expect.poll(() => seen.kept).toEqual([{ student_id: "synthetic", mascot: "cuy" }]);
    expect(seen.errors).toEqual([]);
  });
}

// Seen on the iPad: a tap before the home had read the student's sessions, and A05 asked who had one for a face again.
for (const [name, subjects] of [["straight to A05", undefined], ["through SE00", ["matematica"]]] as const) {
  test(`a tap before the student's sessions are read, ${name}: who had one keeps their face, and a new student chooses`, async ({ page }) => {
    for (const sessions of [[{ day: "2026-12-06", minutes: 10 }], []]) {
      const tapped = Promise.withResolvers<void>();
      let asks = 0;
      await page.route("**/api/account", (route) => route.fulfill({ json: {
        signed_in: true, ...(subjects ? { subjects } : {}),
        students: [{ id: "synthetic", name: "Lucía", language: "es", mascot: "rex", interests: ["dinosaurios"] }],
      } }));
      await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
      await page.route("**/api/student/sessions", async (route) => {
        const first = ++asks === 1;
        await tapped.promise;
        // What the home asked comes last: it must not be lost for having left the home.
        if (first) await new Promise((done) => setTimeout(done, 500));
        await route.fulfill({ json: { sessions } }).catch(() => undefined);
      });
      await page.goto("./?lang=es");
      await page.locator(".student-go").first().click();
      await expect(page.locator("#message")).toHaveText("Un momento…");
      await page.waitForTimeout(300);
      await expect(page.locator('section[data-screen="home"]')).toBeVisible();
      tapped.resolve();
      if (subjects && sessions.length) {
        await expect(page.locator('section[data-screen="a04"]')).toBeVisible();
        await page.waitForTimeout(400);
        await page.locator('#kinds button[data-kind=""]').click();
      }
      await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
      await expect(page.locator("#a05-title")).toHaveText(sessions.length ? "¿Hablamos?" : "Antes de empezar");
      await expect(page.locator("#pets")).toBeVisible({ visible: !sessions.length });
      await expect(page.locator('#pets input[value="rex"]')).toBeChecked();
      await expect(page.locator("#message")).toBeHidden();
      expect(asks).toBe(1);
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });
}

test("a student whose sessions cannot be read starts at the microphone, with the faces a press away", async ({ page }) => {
  await page.route("**/api/account", (route) => route.fulfill({ json: {
    signed_in: true, students: [{ id: "synthetic", name: "Lucía", language: "es", mascot: "rex", interests: ["dinosaurios"] }],
  } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ status: 502, json: { error: "platform" } }));
  await page.goto("./?lang=es");
  await page.locator(".student-go").first().click();
  await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
  await expect(page.locator("#a05-title")).toHaveText("¿Hablamos?");
  await expect(page.locator("#pets")).toBeHidden();
  await page.waitForTimeout(1300);
  await page.locator("#lobby-change").click();
  await expect(page.locator("#pets")).toBeVisible();
});

test("a start with no answer at all waits once, five seconds, and says so meanwhile", async ({ page }) => {
  const students = Array.from({ length: 8 }, (_, n) => ({ id: `synthetic-${n}`, name: `Demo ${n}`, language: "es", mascot: "rex", interests: ["dinosaurios"] }));
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students } }));
  // Whether a session is open, and which they had: neither comes.
  await page.route("**/api/session/recovery", () => undefined);
  await page.route("**/api/student/sessions", () => undefined);
  await page.goto("./?lang=es");
  // The last of the page, far below the line.
  await page.locator(".student-go").last().click();
  await expect(page.locator("#message")).toHaveText("Un momento…");
  await expect(page.locator("#message")).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(3000);
  await expect(page.locator("#message")).toBeVisible();
  // One wait after the other would take ten.
  await expect(page.locator('section[data-screen="a05"]')).toBeVisible({ timeout: 5000 });
  await expect(page.locator("#a05-title")).toHaveText("¿Hablamos?");
  await expect(page.locator("#message")).toBeHidden();
});
