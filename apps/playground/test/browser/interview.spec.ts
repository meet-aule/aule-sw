// A synthetic family, and a recorder that records nothing. The interface language deliberately differs from the student's.
import { expect, test, type Page } from "@playwright/test";

const screen = (page: Page) => page.locator('section[data-screen^="family-"]:visible');
const primary = (page: Page) => screen(page).locator("button.primary");
const mic = (page: Page) => screen(page).locator(".family-mic");
const box = (page: Page) => screen(page).locator("textarea");
const attempts = (page: Page) => page.evaluate((): string[] => Reflect.get(window, "attempts"));

type Options = {
  lang?: "es" | "en"; voice?: boolean; denied?: boolean; told?: boolean;
  /** What the provider hears in each answer: its words, or null when it fails. */
  hears?: (attempt: number) => Promise<string | null>;
  onSave?: (attempt: number) => Promise<boolean>;
};

async function openHome(page: Page, { lang = "es", voice = true, denied = false, told = false, hears, onSave }: Options = {}) {
  const student = {
    id: "synthetic", name: "Demo", grade: "P5", language: lang === "es" ? "en" : "es", tone: "tranquilo",
    interests: [], note: "", remembers: true, keepsTranscripts: false, relationship: "MTH", ...(told ? { told: true } : {}),
  };
  const kept = told ? { about: "Le gusta armar cosas", hopes: "", care: "Se mudó hace poco" } : { about: "", hopes: "", care: "" };
  const writes: Record<string, unknown>[] = [];
  const recordings: Record<string, unknown>[] = [];
  const clips: string[] = [];
  const unexpected: string[] = [];
  page.on("pageerror", error => unexpected.push(error.message));
  page.on("request", request => {
    const { pathname } = new URL(request.url());
    if (pathname.includes("/voice/")) clips.push(pathname.split("/voice/")[1]);
    if (/\/api\/student\/(save|interview)$/.test(pathname)) unexpected.push(pathname);
  });
  await page.addInitScript((refused) => {
    localStorage.setItem("aule.cookies", "read");
    const attempts: string[] = [];
    Object.assign(window, { attempts });
    // The page's own audio stays real; only the microphone's path is a stand-in.
    if (window.AudioContext) Object.assign(AudioContext.prototype, {
      createMediaStreamSource: () => ({ connect: (node: { hear(): void }) => node.hear() }),
      createScriptProcessor: () => {
        const node = {
          onaudioprocess: null as ((event: unknown) => void) | null,
          hear() {
            attempts.push("listen");
            node.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4096).fill(0.5) } });
          },
          connect() {},
          disconnect: () => attempts.push("end"),
        };
        return node;
      },
    });
    // On the prototype: WebKit can make the object anew and drop what was set on it.
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      configurable: true,
      async value() {
        attempts.push("ask");
        if (refused) throw new DOMException("no", "NotAllowedError");
        return { getTracks: () => [{ stop: () => attempts.push("release") }] };
      },
    });
  }, denied);
  await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students: [student], subjects: ["matematica"] } }));
  await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [{ day: "2026-01-01", minutes: 6 }] } }));
  await page.route("**/api/student/words", async route => {
    const body = route.request().postDataJSON();
    if (body.about === undefined) return route.fulfill({ json: { ...kept, voice } });
    writes.push(body);
    if (onSave && !await onSave(writes.length)) return route.fulfill({ status: 503, json: { error: "busy" } });
    await route.fulfill({ json: { about: body.about, hopes: body.hopes, care: body.care, voice } });
  });
  await page.route("**/api/student/hear", route => route.fulfill({ json: { token: "one-answer" } }));
  await page.routeWebSocket(/streaming\.assemblyai\.com/, socket => {
    const { searchParams } = new URL(socket.url());
    let bytes = 0;
    socket.onMessage(async message => {
      if (typeof message !== "string") { bytes += message.length; return; }
      expect(JSON.parse(message)).toEqual({ type: "Terminate" });
      recordings.push({ token: searchParams.get("token"), languages: searchParams.get("language_codes"), heard: bytes > 0 });
      const words = hears ? await hears(recordings.length) : "dicho en voz alta";
      if (words === null) return socket.close();
      // A pause makes two turns, and a turn's last message replaces the others.
      const [first = "", ...rest] = words.split(" ");
      const turn = (turn_order: number, transcript: string) => socket.send(JSON.stringify({ type: "Turn", turn_order, transcript }));
      turn(0, first.slice(0, 2));
      turn(0, first);
      turn(1, rest.join(" "));
      socket.send(JSON.stringify({ type: "Termination" }));
    });
  });
  await page.goto(`./?lang=${lang}`);
  return { writes, recordings, clips, unexpected };
}

async function openQuestions(page: Page, options: Options = {}) {
  const seen = await openHome(page, options);
  await page.locator(".student-go").click();
  await expect(page.locator("#family-about-title")).toBeVisible();
  return seen;
}

for (const lang of ["es", "en"] as const) {
  const es = lang === "es";
  test(`${lang}: an answer is said aloud, corrected by hand and kept only at the end`, async ({ page }) => {
    const { writes, recordings, clips, unexpected } = await openQuestions(page, { lang });
    await expect(screen(page).locator("h2")).toHaveText(es ? "Cuéntanos de Demo" : "Tell us about Demo");
    // Nothing listens until the guardian taps.
    await expect(mic(page)).toHaveText(es ? "Toca para hablar" : "Tap to talk");
    expect(await attempts(page)).toEqual([]);
    await mic(page).click();
    await expect(mic(page)).toHaveAttribute("aria-pressed", "true");
    await expect(mic(page)).toContainText(es ? "Ya terminé" : "I’m done");
    await expect(primary(page)).toBeDisabled();
    await mic(page).click();
    await expect(box(page)).toHaveValue("dicho en voz alta");
    expect(await attempts(page)).toEqual(["ask", "listen", "end", "release"]);
    expect(recordings).toEqual([{ token: "one-answer", languages: `["${lang}"]`, heard: true }]);
    // What is said next is added; what is written can be changed.
    await mic(page).click();
    await mic(page).click();
    await expect(box(page)).toHaveValue("dicho en voz alta dicho en voz alta");
    await box(page).fill("Es curiosa");
    await primary(page).click();
    await expect(screen(page).locator("h2")).toHaveText(es ? "¿Qué te gustaría que pase con Aule?" : "What would you like to happen with Aule?");
    await expect(box(page)).toHaveValue("");
    await primary(page).click();
    await expect(screen(page).locator("h2")).toHaveText(es ? "¿Hay algo que debamos cuidar al hablar con Demo?" : "Is there anything we should be careful with when talking to Demo?");
    await box(page).fill("Una mudanza");
    await expect(primary(page)).toHaveText(es ? "Listo" : "Done");
    expect(writes).toEqual([]);
    await primary(page).click();
    await expect(page.locator("#a04-title")).toBeVisible();
    expect(writes).toEqual([{ student_id: "synthetic", about: "Es curiosa", hopes: "", care: "Una mudanza" }]);
    expect(clips.sort()).toEqual(["about", "care", "hopes", "thanks"].map(clip => `${lang}/${clip}.mp3`));
    expect(unexpected).toEqual([]);
  });

  test(`${lang}: the three steps fit five widths with full touch targets and the primary in view from tablet up`, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openQuestions(page, { lang });
    for (const [index, key] of ["about", "hopes", "care"].entries()) {
      const step = screen(page);
      await expect(step).toHaveAttribute("data-screen", `family-${key}`);
      await expect(step.locator("h2")).toBeFocused();
      await expect(mic(page)).toBeVisible();
      const progress = es ? `Sus clases: paso ${index + 1} de 3` : `Their lessons: step ${index + 1} of 3`;
      await expect(step.locator('.progress [aria-current="step"]')).toContainText(progress);
      for (const [width, height] of [[375, 812], [768, 1024], [1024, 768], [1280, 720], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        const measurements = await step.evaluate(async section => {
          await document.fonts.ready;
          const rects = [...section.querySelectorAll("button, textarea")].map(control => control.getBoundingClientRect());
          const action = section.querySelector("button.primary")!.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            smallest: Math.min(...rects.map(rect => rect.height)),
            outside: rects.some(rect => rect.left < 0 || rect.right > innerWidth),
            visible: scrollY === 0 && action.top >= 0 && action.bottom <= innerHeight,
          };
        });
        const where = `${key} at ${width}`;
        expect(measurements.overflow, where).toBeLessThanOrEqual(0);
        expect(measurements.smallest, where).toBeGreaterThanOrEqual(44);
        expect(measurements.outside, where).toBe(false);
        if (width >= 768) expect(measurements.visible, where).toBe(true);
        if (width === 375 || width === 1280) await info.attach(`${key}-${lang}-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      }
      if (key !== "care") await primary(page).click();
    }
  });
}

test("without a microphone, a provider or a permission the family writes its answer", async ({ page }) => {
  await openQuestions(page, { voice: false });
  await expect(box(page)).toBeVisible();
  await expect(mic(page)).toHaveCount(0);
});

test("a refused microphone, silence and a failure each say so and keep what is written", async ({ page }) => {
  await openQuestions(page, { hears: async attempt => attempt === 1 ? "" : null });
  const status = screen(page).locator(".family-talk [role=status]");
  await box(page).fill("Ya escrito");
  for (const problem of ["No escuchamos nada", "No pudimos pasar tu voz a texto"]) {
    await mic(page).click();
    await mic(page).click();
    await expect(status).toContainText(problem);
    await expect(box(page)).toHaveValue("Ya escrito");
    await expect(mic(page)).toBeEnabled();
  }
  await page.evaluate(() => Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
    configurable: true, value: async () => { throw new DOMException("no", "NotAllowedError"); },
  }));
  await mic(page).click();
  await expect(status).toContainText("No pudimos usar el micrófono");
  await expect(primary(page)).toBeEnabled();
});

test("an answer cut short keeps the words that arrived and says so", async ({ page }) => {
  await openQuestions(page);
  await page.routeWebSocket(/streaming\.assemblyai\.com/, socket => {
    socket.onMessage(message => {
      if (typeof message === "string") return;
      socket.send(JSON.stringify({ type: "Turn", turn_order: 0, transcript: "Es muy" }));
      socket.close();
    });
  });
  await mic(page).click();
  await expect(box(page)).toHaveValue("Es muy");
  await expect(screen(page).locator(".family-talk [role=status]")).toContainText("Se cortó antes de terminar");
  await expect(mic(page)).toBeEnabled();
  expect(await attempts(page)).toEqual(["ask", "listen", "end", "release"]);
});

test("leaving a question drops its recording and late words write on no other", async ({ page }) => {
  const late = Promise.withResolvers<string>();
  const { recordings } = await openQuestions(page, { hears: () => late.promise });
  await primary(page).click();
  await mic(page).click();
  await expect(mic(page)).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page.locator("#family-about-title")).toBeVisible();
  expect(await attempts(page)).toEqual(["ask", "listen", "end", "release"]);
  expect(recordings).toEqual([]);
  // Left while it is being written down.
  await mic(page).click();
  await mic(page).click();
  await expect.poll(() => recordings.length).toBe(1);
  await page.goForward();
  await expect(page.locator("#family-hopes-title")).toBeVisible();
  late.resolve("tarde");
  await expect(mic(page)).toBeEnabled();
  await expect(box(page)).toHaveValue("");
  await page.goBack();
  await expect(box(page)).toHaveValue("");
});

test("a failed save keeps the answers and a double submit writes only once", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
  const pending = Promise.withResolvers<boolean>();
  const { writes, unexpected } = await openQuestions(page, { onSave: async attempt => attempt === 1 ? false : pending.promise });
  await box(page).fill("Es curiosa");
  await primary(page).click();
  await primary(page).click();
  await primary(page).click();
  await expect(page.locator("#message")).toHaveText("No se pudo guardar. Inténtalo otra vez.");
  try {
    await primary(page).click();
    await expect(primary(page)).toBeDisabled();
    await screen(page).locator("form").evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect.poll(() => writes.length).toBe(2);
  } finally {
    pending.resolve(true);
  }
  await expect(page.locator("#a04-title")).toBeVisible();
  expect(writes).toEqual([writes[0], writes[0]]);
  expect(unexpected).toEqual([]);
});

test("skipping a question keeps what was told in the others and not what is in it", async ({ page }) => {
  const { writes } = await openQuestions(page);
  await box(page).fill("Es curiosa");
  await primary(page).click();
  await primary(page).click();
  await box(page).fill("Mejor no");
  await screen(page).getByRole("button", { name: "Omitir por ahora" }).click();
  await expect(page.locator("#a04-title")).toBeVisible();
  expect(writes).toEqual([{ student_id: "synthetic", about: "Es curiosa", hopes: "", care: "" }]);
});

test("skipping with nothing told keeps the chosen student, writes nothing and Back does not replay the questions", async ({ page }) => {
  const { writes } = await openQuestions(page);
  await box(page).fill("Mejor no");
  await screen(page).getByRole("button", { name: "Omitir por ahora" }).click();
  await expect(page.locator("#a04-title")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#home-title")).toBeVisible();
  await page.locator(".student-go").click();
  await expect(page.locator("#a04-title")).toBeVisible();
  expect(writes).toEqual([]);
});

test("leaving what was told before, from the settings, changes nothing", async ({ page }) => {
  const { writes } = await openHome(page, { told: true });
  await page.getByRole("button", { name: /^Configurar/ }).first().click();
  await page.locator("#editor-classes > summary").press("Enter");
  await page.locator("#open-told").click();
  await box(page).fill("");
  await screen(page).getByRole("button", { name: "Omitir por ahora" }).click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(writes).toEqual([]);
});

test("a family that told Aule is not asked again, and reads, changes or removes it from the settings", async ({ page }) => {
  const { writes } = await openHome(page, { told: true });
  await page.locator(".student-go").click();
  await expect(page.locator("#a04-title")).toBeVisible();
  await page.goBack();
  await page.getByRole("button", { name: /^Configurar/ }).first().click();
  await page.locator("#editor-classes > summary").press("Enter");
  await page.locator("#open-told").click();
  await expect(box(page)).toHaveValue("Le gusta armar cosas");
  await primary(page).click();
  await primary(page).click();
  await expect(box(page)).toHaveValue("Se mudó hace poco");
  await box(page).fill("");
  await primary(page).click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(writes).toEqual([{ student_id: "synthetic", about: "Le gusta armar cosas", hopes: "", care: "" }]);
});

test("a pending recovery check cannot divert a returning student to the questions", async ({ page }) => {
  const student = { id: "synthetic", name: "Demo", language: "es", interests: [], note: "" };
  const recovery = Promise.withResolvers<void>();
  await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students: [student] } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", async route => {
    await recovery.promise;
    await route.fulfill({ json: { available: true, student_id: student.id, session_id: "synthetic-session" } });
  });
  await page.goto("./?lang=es");
  try {
    await page.locator(".student-go").click();
    await expect(page.locator("#family-about-title")).toBeHidden();
  } finally {
    recovery.resolve();
  }
  // The lobby checks again while it draws the mascot choices.
  await expect(page.locator("#a05-title")).toBeVisible();
  await expect(page.locator("#resume")).toBeVisible();
  await expect(page.locator("#a05-title")).toHaveText("¿Seguimos donde nos quedamos?");
});
