// A synthetic family. The interface language deliberately differs from the student's.
import { expect, test, type Page } from "@playwright/test";

const screen = (page: Page) => page.locator('section[data-screen^="family-"]:visible');
const primary = (page: Page) => screen(page).locator("button.primary");

async function openQuestions(page: Page, lang: "es" | "en" = "es", onSave?: (attempt: number) => Promise<boolean>) {
  const student = {
    id: "synthetic", name: "Demo", grade: "P5", language: lang === "es" ? "en" : "es", tone: "tranquilo",
    interests: [], note: "", remembers: true, keepsTranscripts: false, relationship: "MTH",
  };
  const writes: unknown[] = [];
  const clips: string[] = [];
  const unexpected: string[] = [];
  page.on("pageerror", error => unexpected.push(error.message));
  page.on("request", request => {
    const { pathname, search } = new URL(request.url());
    if (pathname.includes("/voice/")) clips.push(pathname.split("/voice/")[1] + search);
    if (/\/api\/student\/(read|interview)$/.test(pathname)) unexpected.push(pathname);
  });
  await page.addInitScript(() => {
    localStorage.setItem("aule.cookies", "read");
    const attempts: string[] = [];
    Object.assign(window, { attempts });
    Object.defineProperty(window, "speechSynthesis", {
      get() { attempts.push("speechSynthesis"); return undefined; },
    });
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value() { attempts.push("getUserMedia"); return Promise.reject(new Error("unexpected microphone")); },
      });
    }
  });
  await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students: [student], subjects: ["matematica"] } }));
  await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [{ day: "2026-01-01", minutes: 6 }] } }));
  await page.route("**/api/student/save", async route => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (onSave && !await onSave(writes.length)) return route.fulfill({ status: 503, json: { error: "busy" } });
    Object.assign(student, { interests: body.interests, tone: body.tone, note: body.note });
    await route.fulfill({ json: student });
  });
  await page.goto(`./?lang=${lang}`);
  const link = page.locator(".student-go");
  await expect(link).toHaveAccessibleName(lang === "es" ? "Empezar con Demo" : "Start with Demo");
  await expect(page.locator("[data-interview]")).toHaveCount(0);
  expect(clips).toEqual([]);
  await link.click();
  await expect(page.locator("#family-likes-title")).toBeVisible();
  return { writes, clips, unexpected };
}

for (const lang of ["es", "en"] as const) {
  test(`${lang}: the three prompts preload on click and only Done saves the choices and plays thanks`, async ({ page }) => {
    const { writes, clips, unexpected } = await openQuestions(page, lang);
    const es = lang === "es";
    const expected = ["expect", "likes", "tone"].map(key => `${lang}/${key}.mp3`);
    const files = () => clips.map(clip => clip.split("?")[0]).sort();
    await expect.poll(files).toEqual(expected);
    await expect(screen(page).locator("h2")).toHaveText(es ? "¿Qué le gusta a Demo?" : "What does Demo like?");
    await expect(primary(page)).toHaveText(es ? "Seguir" : "Continue");
    await expect(screen(page).getByRole("checkbox")).toHaveCount(12);
    await screen(page).locator("label.chip").first().click();
    await screen(page).locator('input[value="música"]').press("Space");
    const favorite = screen(page).getByRole("combobox", { name: es ? "Su favorito para la tarjeta" : "Favourite for their card" });
    await expect(favorite).toHaveValue("fútbol");
    await favorite.selectOption("música");
    const drawing = await screen(page).locator(".student-sketch").innerHTML();
    await primary(page).click();
    await expect(screen(page).locator("h2")).toHaveText(es ? "¿Qué esperas de Aule?" : "What do you want from Aule?");
    await screen(page).locator("label.pick").nth(1).click();
    await screen(page).locator("label.pick").last().click();
    await primary(page).click();
    await expect(screen(page).locator("h2")).toHaveText(es ? "¿Cómo te gustaría que le hable Aule?" : "How would you like Aule to talk to them?");
    await expect(screen(page).locator('input[value="tranquilo"]')).toBeChecked();
    await screen(page).locator("label.tone").nth(1).click();
    await expect(screen(page).getByRole("radio", { checked: true })).toHaveCount(1);
    await expect(primary(page)).toHaveText(es ? "Listo" : "Done");
    expect(writes).toEqual([]);
    await primary(page).click();
    await expect(page.locator("#a04-title")).toBeVisible();
    expect(writes).toEqual([{
      student_id: "synthetic", scope: "preferences", interests: ["música", "fútbol"], tone: "jugueton",
      note: es ? "Ayuda con las tareas. Prepararse para los exámenes." : "Help with homework. Prepare for exams.",
    }]);
    await expect.poll(files).toEqual([...expected, `${lang}/thanks.mp3`].sort());
    for (const clip of clips) expect(clip).toMatch(/\.mp3\?v=[0-9a-f]{12}$/);
    expect(await page.evaluate(() => Reflect.get(window, "attempts"))).toEqual([]);
    await page.goBack();
    await expect(page.locator(".student-favorite")).toHaveText(es ? "música" : "music");
    expect(await page.locator("#student-list .student-sketch").innerHTML()).toEqual(drawing);
    expect(unexpected).toEqual([]);
  });

  test(`${lang}: all three steps fit five widths with full touch targets and the primary in view from tablet up`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openQuestions(page, lang);
    for (const [index, key] of ["likes", "expect", "tone"].entries()) {
      const step = screen(page);
      await expect(step).toHaveAttribute("data-screen", `family-${key}`);
      await expect(step.locator("h2")).toBeFocused();
      const progress = lang === "es" ? `Sus clases: paso ${index + 1} de 3` : `Their lessons: step ${index + 1} of 3`;
      await expect(step.locator('.progress [aria-current="step"]')).toContainText(progress);
      await expect(step.locator("textarea, input[type=text], audio")).toHaveCount(0);
      await step.locator("label").first().click();
      for (const [width, height] of [[375, 812], [768, 1024], [1024, 768], [1280, 720], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        const measurements = await step.evaluate(async section => {
          await document.fonts.ready;
          const rects = [...section.querySelectorAll("button, label")].map(control => control.getBoundingClientRect());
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
      }
      if (key !== "tone") await primary(page).click();
    }
  });
}

test("Back keeps choices within the limits and returning home forgets the draft", async ({ page }) => {
  const { writes } = await openQuestions(page);
  const step = screen(page);
  const boxes = step.getByRole("checkbox");
  for (let i = 0; i < 10; i++) await boxes.nth(i).press("Space");
  await expect(boxes.nth(10)).toBeDisabled();
  await boxes.first().press("Space");
  await expect(boxes.nth(10)).toBeEnabled();
  await primary(page).click();
  await boxes.first().press("Space");
  await boxes.nth(1).press("Space");
  await expect(boxes.nth(2)).toBeDisabled();
  await boxes.first().press("Space");
  await boxes.nth(2).press("Space");
  await primary(page).click();
  await step.locator(".tone").first().click();
  await step.locator("[data-back]").click();
  await expect(step.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await page.goBack();
  await expect(step.getByRole("checkbox", { checked: true })).toHaveCount(9);
  await page.goForward();
  await page.goForward();
  await expect(step.getByRole("radio").first()).toBeChecked();
  await page.goBack();
  await page.goBack();
  await step.locator("[data-back]").click();
  await page.locator(".student-go").click();
  await expect(page.locator("#family-likes-title")).toBeVisible();
  await expect(step.getByRole("checkbox", { checked: true })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("unavailable audio and a failed save keep the form usable and a double submit writes only once", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
  const pending = Promise.withResolvers<boolean>();
  const { writes, unexpected } = await openQuestions(page, "es", async attempt => attempt === 1 ? false : pending.promise);
  await screen(page).locator(".chip").first().click();
  await primary(page).press("Enter");
  await primary(page).press("Enter");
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
  expect(writes[0]).toMatchObject({ interests: ["fútbol"], note: "", tone: "tranquilo" });
  expect(unexpected).toEqual([]);
});

test("a late clip cannot follow the family to the next step and only one recording plays", async ({ page }) => {
  // Deterministic audio clock. Each response identifies the clip being decoded.
  await page.addInitScript(() => {
    const events: string[] = [];
    Object.assign(window, { events });
    class Playback {
      state = "suspended";
      constructor() { events.push("open"); }
      async resume() { this.state = "running"; events.push("resume"); }
      async decodeAudioData(data: ArrayBuffer) {
        const name = new TextDecoder().decode(data);
        events.push("decode " + name);
        return name;
      }
      createBufferSource() {
        return {
          buffer: "",
          connect() {}, disconnect() {},
          start() { events.push("play " + this.buffer); },
          stop() { events.push("stop " + this.buffer); },
        };
      }
    }
    Object.defineProperty(window, "AudioContext", { value: Playback });
  });
  const gate = Promise.withResolvers<void>();
  await page.route(/\/voice\/es\//, async route => {
    const key = new URL(route.request().url()).pathname.split("/").pop()!.split(".")[0];
    if (key === "likes") await gate.promise;
    await route.fulfill({ body: key });
  });
  const events = () => page.evaluate((): string[] => Reflect.get(window, "events"));
  const { unexpected } = await openQuestions(page);
  try {
    await primary(page).press("Enter");
    await expect.poll(events).toContain("play expect");
  } finally {
    gate.resolve();
  }
  await expect.poll(events).toContain("decode likes");
  await primary(page).press("Enter");
  await expect.poll(events).toContain("play tone");
  await primary(page).press("Enter");
  await expect.poll(events).toContain("play thanks");
  expect((await events()).filter(event => !event.startsWith("decode"))).toEqual([
    "open", "resume", "play expect", "stop expect", "play tone", "stop tone", "play thanks",
  ]);
  expect(unexpected).toEqual([]);
});

test("skipping keeps the chosen student, writes nothing and Back does not replay the questions", async ({ page }) => {
  const { writes } = await openQuestions(page);
  await screen(page).locator("label.chip").first().click();
  await primary(page).click();
  await screen(page).getByRole("button", { name: "Omitir por ahora" }).click();
  await expect(page.locator("#a04-title")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#home-title")).toBeVisible();
  await page.locator(".student-go").click();
  await expect(page.locator("#a04-title")).toBeVisible();
  expect(writes).toEqual([]);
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
    await expect(page.locator("#family-likes-title")).toBeHidden();
  } finally {
    recovery.resolve();
  }
  // The lobby checks again while it draws the mascot choices.
  await expect(page.locator("#a05-title")).toBeVisible();
  await expect(page.locator("#resume")).toBeVisible();
  await expect(page.locator("#a05-title")).toHaveText("¿Seguimos donde nos quedamos?");
});
