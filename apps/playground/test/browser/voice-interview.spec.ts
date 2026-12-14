// Invented family and answers. Use a tone instead of a real microphone and
// exercise the browser's player, decoder, resampler and any native encoder.
import { expect, test, type Page } from "@playwright/test";
import { MAX_AUDIO_BYTES } from "../../web/src/contracts/interview.ts";

const student = {
  id: "10000000-0000-4000-8000-000000000001", name: "Demo", grade: "P5", language: "es",
  tone: "calido", remembers: true, keepsTranscripts: false, relationship: "MTH", interests: [],
};
const replies = {
  grade: { text: "Cuarto de primaria.", grade: "P4" },
  expectation: { text: "Que aprenda a resolver fracciones." },
  interests: { text: "Le gusta el fútbol y pintar.", likes: ["Deportes", "Música y arte"] },
};

type AudioProbe = {
  spoken: string[]; cancelled: number; tracks: MediaStreamTrack[]; clock?: AudioContext | HTMLAudioElement;
  urls: string[]; revoked: string[]; allow?: () => void;
};
declare global { interface Window { probe: AudioProbe } }

async function open(page: Page, mode: "ready" | "denied" | "late" | "unsupported" | "quiet" = "ready", lang = "es") {
  const clips: string[] = [];
  const saved: Record<string, unknown>[] = [];
  const linuxWebKit = process.platform === "linux" && page.context().browser()?.browserType().name() === "webkit";
  await page.addInitScript(({ mode, linuxWebKit }) => {
    const probe: AudioProbe = window.probe = { spoken: [], cancelled: 0, tracks: [], urls: [], revoked: [] };
    Object.defineProperty(window, "speechSynthesis", { value: mode === "quiet" ? undefined : {
      speak: (utterance: SpeechSynthesisUtterance) => probe.spoken.push(utterance.text),
      cancel: () => probe.cancelled++,
    } });
    // A self-contained two-second mono WAV. No sound card or fixture file.
    function tone() {
      const rate = 24_000;
      const samples = Int16Array.from({ length: 2 * rate }, (_, i) => Math.round(15000 * Math.sin(2 * Math.PI * 440 * i / rate)));
      return new Blob([
        "RIFF", new Uint32Array([36 + samples.byteLength]), "WAVEfmt ", new Uint32Array([16]),
        new Uint16Array([1, 1]), new Uint32Array([rate, rate * 2]), new Uint16Array([2, 16]),
        "data", new Uint32Array([samples.byteLength]), samples,
      ], { type: "audio/wav" });
    }
    if (mode === "unsupported") {
      Object.defineProperty(window, "MediaRecorder", { value: undefined });
    } else if (linuxWebKit && typeof MediaRecorder === "undefined") {
      // Playwright's Linux WebKit lacks the recorder. Supply only that API
      // for the voice scenarios, keeping the unsupported case above separate.
      class ToneRecorder extends EventTarget {
        state = "inactive";
        ondataavailable?: (chunk: { data: Blob }) => void;
        onstop?: () => void;
        constructor(stream: MediaStream) {
          super();
          if (!stream.getAudioTracks().some(track => track.readyState === "live")) throw new Error("no audio track");
        }
        start() { this.state = "recording"; }
        stop() {
          this.state = "inactive";
          this.ondataavailable?.({ data: tone() });
          this.dispatchEvent(new Event("stop"));
          this.onstop?.();
        }
      }
      Object.defineProperty(window, "MediaRecorder", { value: ToneRecorder });
    }
    async function input() {
      // Firefox without a sound device leaves a real-time AudioContext
      // suspended. Its muted media element still drives a native recorder.
      const audio = new Audio() as HTMLAudioElement & { mozCaptureStream?: () => MediaStream };
      if (audio.mozCaptureStream) {
        probe.clock = audio;
        audio.muted = true;
        audio.src = URL.createObjectURL(tone());
        try {
          await audio.play();
          return audio.mozCaptureStream();
        } finally {
          URL.revokeObjectURL(audio.src);
        }
      }
      const context = probe.clock = new AudioContext();
      const target = context.createMediaStreamDestination();
      const source = context.createOscillator();
      source.connect(target);
      source.start();
      await context.resume();
      return target.stream;
    }
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", { value: async () => {
      if (mode === "denied") throw new DOMException("denied", "NotAllowedError");
      const stream = await input();
      probe.tracks.push(...stream.getTracks());
      if (mode === "late") await new Promise<void>(resolve => { probe.allow = resolve; });
      return stream;
    } });
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (blob instanceof Blob && blob.type.startsWith("audio/")) probe.urls.push(url);
      return url;
    };
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => { probe.revoked.push(url); revoke(url); };
  }, { mode, linuxWebKit });
  await page.route("**/api/account", route => route.fulfill({ json: { signed_in: true, students: [{ ...student, voiceInterview: true }] } }));
  await page.route("**/api/session/recovery", route => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/sessions", route => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/student/read", route => route.fulfill({ json: student }));
  await page.route("**/api/student/save", route => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/student/interview", route => {
    const request = route.request();
    const headers = request.headers();
    const question = headers["x-aule-question"] as keyof typeof replies;
    const audio = request.postDataBuffer()!;
    expect(headers["x-aule-language"]).toBe(lang);
    expect(headers["x-aule-student"]).toBe(student.id);
    expect(headers["content-type"]).toBe("audio/pcm");
    expect(audio.length).toBeGreaterThanOrEqual(8000);
    expect(audio.length).toBeLessThanOrEqual(MAX_AUDIO_BYTES);
    expect(audio.length % 2).toBe(0);
    expect(audio.some(byte => byte !== 0)).toBe(true);
    clips.push(question);
    return route.fulfill({ json: replies[question] });
  });
  await page.goto("./?lang=" + lang);
  await page.locator("[data-interview]").click();
  await expect(page.locator("#p05-title")).toBeVisible();
  return { clips, saved };
}

const visible = (page: Page) => page.locator("[data-voice]:visible");
const probe = (page: Page) => page.evaluate(() => ({
  spoken: window.probe.spoken, cancelled: window.probe.cancelled,
  tracks: window.probe.tracks.map(track => track.readyState),
  clips: window.probe.urls.filter(url => !window.probe.revoked.includes(url)).length,
}));

async function record(page: Page) {
  await visible(page).getByRole("button", { name: "Grabar respuesta" }).click();
  await expect(visible(page)).toHaveAttribute("data-voice", "recording");
  await page.waitForFunction(() => window.probe.clock!.currentTime >= 0.8);
  await visible(page).getByRole("button", { name: "Terminar" }).click();
  await expect(visible(page).locator("audio")).toHaveCount(1);
  await expect(visible(page).getByRole("button", { name: "Escuchar grabación" })).toBeVisible();
  const audio = await probe(page);
  expect(audio.tracks.every(track => track === "ended")).toBe(true);
  expect(audio.clips).toBe(1);
}

async function transcribe(page: Page) {
  await visible(page).getByRole("button", { name: "Transcribir" }).click();
  await expect(visible(page)).toHaveAttribute("data-voice", "review");
  expect((await probe(page)).clips).toBe(0);
}

test("the adult hears each question, reviews each clip and confirms a corrected profile", async ({ page }) => {
  const { clips, saved } = await open(page);
  expect((await probe(page)).spoken).toEqual([]);
  await page.locator("#interview-voice").click();
  expect((await probe(page)).tracks).toEqual([]);
  await record(page);
  expect(clips).toEqual([]);
  await transcribe(page);
  await expect(page.locator("#voice-grade")).toHaveText("Confirmar 4.º de primaria");
  await expect(page.locator('#grade-options [aria-pressed="true"]')).toHaveCount(0);
  await page.locator("#voice-grade").click();
  await record(page);
  await transcribe(page);
  await expect(page.locator("#expect")).toHaveValue(replies.expectation.text);
  await page.locator("#expect").fill("Que practique fracciones.");
  await page.locator('#expect-form button[type="submit"]').click();
  await page.locator("#likes-more").fill("ajedrez");
  await record(page);
  await transcribe(page);
  expect(clips).toEqual(["grade", "expectation", "interests"]);
  expect((await probe(page)).spoken).toEqual(["¿En qué grado está?", "¿Qué esperas de Aule en el día a día?", "¿Qué le gusta a tu hijo?"]);
  await expect(page.locator("#likes input:checked")).toHaveCount(2);
  await page.locator("#likes label").first().click();
  await expect(page.locator("#likes-more")).toHaveValue("ajedrez");
  expect(saved).toEqual([]);
  await page.locator('#likes-form button[type="submit"]').click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(saved).toEqual([{
    student_id: student.id, name: student.name, language: "es", tone: "calido", relationship: "MTH",
    grade: "P4", note: "Que practique fracciones.", interests: ["música y arte", "ajedrez"],
    remembers: true, keeps_transcripts: false,
  }]);
  await expect(page.locator("[data-voice]")).toHaveCount(0);
});

test("the interview keeps voice by the question and moves the answers alongside when they fit", async ({ page }) => {
  const initial = page.viewportSize()!;
  const defaults = { alongside: initial.width >= 660, logo: initial.width >= 768 };
  const { clips, saved } = await open(page);
  async function layout(id: string, answer: string, expected = defaults) {
    const screen = page.locator(`section[data-screen="${id}"]`);
    await expect(screen.locator("[data-back]")).toBeVisible();
    await expect(screen.locator(".wordmark")).toBeVisible({ visible: expected.logo });
    if (id !== "p05") await expect(screen.locator("[data-voice]")).toBeVisible();
    const sizes = await screen.evaluate((root, control) => {
      const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
      const title = box("h2");
      const answers = box(control);
      const voice = root.querySelector("[data-voice]")?.getBoundingClientRect();
      return {
        alongside: title.right <= answers.left && answers.top < title.bottom,
        stacked: answers.left < title.right && (voice ?? title).bottom <= answers.top,
        voiceWithTitle: !voice || (voice.left === title.left && voice.top >= title.bottom),
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    }, answer);
    expect(sizes).toEqual({ alongside: expected.alongside, stacked: !expected.alongside, voiceWithTitle: true, fits: true });
  }
  await layout("p05", "#voice-intro");
  await page.locator("#interview-voice").click();
  await layout("p06-grade", "#grade-options");
  await page.locator("#grade-skip").click();
  await layout("p06", "#expect");
  await page.locator("#expect").fill("Que practique fracciones.");
  for (const landscape of [{ width: 667, height: 375 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(landscape);
    await layout("p06", "#expect", { alongside: true, logo: false });
    await expect(page.locator("#expect")).toHaveValue("Que practique fracciones.");
  }
  await page.setViewportSize(initial);
  await page.locator('#expect-form button[type="submit"]').click();
  await layout("p07", "#likes");
  expect(clips).toEqual([]);
  expect(saved).toEqual([]);
});

test("a written interview never opens the microphone or speaks, even with voice enabled", async ({ page }) => {
  const { clips } = await open(page);
  await page.locator("#interview-start").click();
  await page.locator("#grade-skip").click();
  await page.locator("#expect-skip").click();
  await expect(page.locator("#p07-title")).toBeVisible();
  await expect(page.locator("[data-voice]")).toHaveCount(0);
  expect(await probe(page)).toEqual({ spoken: [], tracks: [], cancelled: 0, clips: 0 });
  expect(clips).toEqual([]);
});

test("a browser without recording keeps the original interview", async ({ page }) => {
  await open(page, "unsupported");
  await expect(page.locator("#interview-voice")).toHaveCount(0);
  await page.locator("#interview-start").click();
  await expect(page.locator("#p06-grade-title")).toBeVisible();
  expect((await probe(page)).spoken).toEqual([]);
});

test("without speech synthesis the question stays readable and a recording can still be reviewed", async ({ page }) => {
  const { clips } = await open(page, "quiet");
  await page.locator("#interview-voice").press("Enter");
  await expect(visible(page)).toContainText("No se pudo leer");
  await expect(page.locator("#p06-grade-title")).toHaveText("¿En qué grado está?");
  await record(page);
  await visible(page).getByText("Cancelar").press("Enter");
  await expect(visible(page)).toHaveAttribute("data-voice", "ready");
  expect((await probe(page)).clips).toBe(0);
  expect(clips).toEqual([]);
});

test("permission denied leaves the written route and the language intact", async ({ page }) => {
  const { clips } = await open(page, "denied", "en");
  await page.locator("#interview-voice").click();
  await visible(page).getByRole("button", { name: "Hear question" }).click();
  expect((await probe(page)).spoken).toEqual(["What grade are they in?", "What grade are they in?"]);
  await visible(page).getByRole("button", { name: "Record answer" }).click();
  await expect(visible(page)).toContainText("Check microphone access");
  await visible(page).getByText("Continue without voice").click();
  await page.locator('[data-grade="S1"]').click();
  await expect(page.locator("#p06-title")).toBeVisible();
  await expect(page.locator("[data-voice]")).toHaveCount(0);
  expect((await probe(page)).spoken).toHaveLength(2);
  expect(clips).toEqual([]);
});

test("late microphone permission after Back is released without recording", async ({ page }) => {
  const { clips } = await open(page, "late");
  await page.locator("#interview-voice").click();
  await visible(page).getByText("Grabar respuesta").click();
  await page.waitForFunction(() => !!window.probe.allow);
  await page.locator('section[data-screen="p06-grade"] [data-back]').click();
  await expect(page.locator("#p05-title")).toBeVisible();
  await page.evaluate(() => window.probe.allow!());
  await expect.poll(async () => (await probe(page)).tracks).toEqual(["ended"]);
  expect(clips).toEqual([]);
});

test("local playback, re-recording, page hide and cancellation discard clips without sending", async ({ page }) => {
  const { clips } = await open(page);
  await page.locator("#interview-voice").click();
  await record(page);
  const player = visible(page).locator("audio");
  await player.evaluate((player: HTMLAudioElement) => {
    player.muted = true;
    player.playbackRate = 0.5;
    player.addEventListener("playing", () => { player.dataset.played = "yes"; }, { once: true });
  });
  const listen = visible(page).getByRole("button", { name: "Escuchar grabación" });
  expect((await listen.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await listen.click();
  await expect(player).toHaveAttribute("data-played", "yes");
  await visible(page).getByRole("button", { name: "Pausar audio" }).click();
  await expect(listen).toBeVisible();
  await expect(player).toHaveJSProperty("paused", true);
  expect(clips).toEqual([]);
  await visible(page).getByText("Volver a grabar").click();
  await expect(visible(page)).toHaveAttribute("data-voice", "recording");
  expect((await probe(page)).clips).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(visible(page)).toHaveAttribute("data-voice", "ready");
  expect((await probe(page)).tracks).toEqual(["ended", "ended"]);
  await visible(page).getByText("Grabar respuesta").click();
  await expect(visible(page)).toHaveAttribute("data-voice", "recording");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "hidden");
  });
  await expect(visible(page)).toHaveAttribute("data-voice", "ready");
  expect((await probe(page)).tracks).toEqual(["ended", "ended", "ended"]);
  await record(page);
  await player.evaluate((audio: HTMLAudioElement) => {
    audio.play = () => Promise.reject(new DOMException("synthetic denial", "NotAllowedError"));
  });
  await listen.click();
  await expect(visible(page)).toContainText("No se pudo reproducir");
  await visible(page).getByText("Cancelar").click();
  await expect(visible(page)).toHaveAttribute("data-voice", "ready");
  expect((await probe(page)).clips).toBe(0);
  expect(clips).toEqual([]);
});

test("no match, a long dictation and an unavailable provider keep manual corrections possible", async ({ page }) => {
  const { saved } = await open(page);
  const tooLong = "Quiero que practique. ".repeat(10);
  await page.route("**/api/student/interview", route => {
    switch (route.request().headers()["x-aule-question"]) {
      case "grade": return route.fulfill({ json: { text: "Cuarto.", grade: "unknown" } });
      case "expectation": return route.fulfill({ json: { text: tooLong } });
      default: return route.fulfill({ status: 502, json: { error: "private" } });
    }
  });
  await page.locator("#interview-voice").click();
  await record(page);
  await transcribe(page);
  await expect(page.locator("#voice-grade")).toHaveCount(0);
  await expect(page.locator('#grade-options [aria-pressed="true"]')).toHaveCount(0);
  await expect(visible(page)).toContainText("Cuarto.");
  await page.locator('[data-grade="S4"]').click();
  await page.locator("#expect").fill("Primera idea");
  await record(page);
  await transcribe(page);
  await expect(page.locator("#expect")).toHaveValue("Primera idea");
  await page.getByRole("button", { name: "Reemplazar mi texto" }).click();
  await expect(page.locator("#expect")).toHaveValue(tooLong);
  await expect(page.locator('#expect-form button[type="submit"]')).toBeDisabled();
  await page.locator("#expect").fill("Más práctica");
  await page.locator('#expect-form button[type="submit"]').click();
  await record(page);
  await visible(page).getByRole("button", { name: "Transcribir" }).click();
  await expect(visible(page)).toContainText("No pudimos transcribir");
  await expect(visible(page)).not.toContainText("private");
  expect((await probe(page)).clips).toBe(0);
  await page.locator("#likes-more").fill("aviones");
  await page.locator('#likes-form button[type="submit"]').click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(saved).toMatchObject([{ grade: "S4", note: "Más práctica", interests: ["aviones"] }]);
});

test("an unlisted interest can be copied, edited and confirmed, never saved from the transcript alone", async ({ page }) => {
  const { saved } = await open(page);
  await page.route("**/api/student/interview", route => route.fulfill({ json: { text: "Ajedrez, cocina.", likes: [] } }));
  await page.locator("#interview-voice").click();
  await page.locator("#grade-skip").click();
  await page.locator("#expect-skip").click();
  await record(page);
  await transcribe(page);
  await expect(page.locator("#likes-more")).toHaveValue("");
  await visible(page).getByText("Añadir como texto").click();
  await expect(page.locator("#likes-more")).toHaveValue("Ajedrez, cocina");
  await page.locator("#likes-more").fill("Ajedrez, origami");
  expect(saved).toEqual([]);
  await page.locator('#likes-form button[type="submit"]').click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(saved).toMatchObject([{ grade: "P5", interests: ["ajedrez", "origami"] }]);
});

test("a response that arrives after skipping a question cannot edit the draft", async ({ page }) => {
  const { saved } = await open(page);
  const pending = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await page.route("**/api/student/interview", async route => {
    started.resolve();
    await pending.promise;
    await route.fulfill({ json: { text: "Late answer" } });
  });
  await page.locator("#interview-voice").click();
  await page.locator("#grade-skip").click();
  await record(page);
  await visible(page).getByRole("button", { name: "Transcribir" }).click();
  try {
    await started.promise;
    await expect(visible(page)).toHaveAttribute("data-voice", "sending");
    await page.locator("#expect-skip").click();
    await expect(page.locator("#p07-title")).toBeVisible();
  } finally {
    pending.resolve();
  }
  await page.locator('section[data-screen="p07"] [data-back]').click();
  await expect(page.locator("#expect")).toHaveValue("");
  await expect(page.locator("#expect-form")).not.toContainText("Late answer");
  expect(saved).toEqual([]);
});

test("the keyboard stays with replacement controls and reaches the suggestion in one step", async ({ page }) => {
  // Safari can use Option-Tab for buttons. Check the browser's preference
  // on plain controls before exercising the interview's own tab order.
  const plain = await page.context().newPage();
  await plain.setContent("<button>First</button><button>Second</button><input>");
  await plain.getByText("First").press("Tab");
  const next = await plain.getByText("Second").evaluate(el => el === document.activeElement) ? "Tab" : "Alt+Tab";
  await plain.close();
  const { clips, saved } = await open(page);
  await page.locator("#interview-voice").press("Enter");
  const panel = visible(page);
  await panel.getByRole("button", { name: "Grabar respuesta" }).press("Enter");
  await expect(panel.getByRole("button", { name: "Terminar" })).toBeFocused();
  await page.waitForFunction(() => window.probe.clock!.currentTime >= 0.8);
  await page.keyboard.press("Space");
  await expect(panel.getByRole("button", { name: "Escuchar grabación" })).toBeFocused();
  await page.keyboard.press(next);
  await expect(panel.getByRole("button", { name: "Transcribir" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel).toHaveAttribute("data-voice", "review");
  await expect(panel.getByRole("status")).toBeFocused();
  await page.keyboard.press(next);
  await expect(page.locator("#voice-grade")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#p06-title")).toBeFocused();
  expect(clips).toEqual(["grade"]);
  expect(saved).toEqual([]);
});
