// The diagnosis as an exam on the screen (FIGMA.md D86), with an invented student and invented questions.
import { readFile } from "node:fs/promises";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { capture } from "./captures.ts";
import type { ExamReply, ExamResult, ExamSheet } from "../../web/src/contracts/exam.ts";

test.use({ locale: "es-PE" });

const EXAM = "00000000-0000-4000-8000-0000000000e1";
const same = (name: string) => ({ es: name, en: name });
const question = (n: number, text: string, options: string[], more: object = {}) =>
  ({ n, text, options, figure: null, unit: "", keys: "decimal" as const, audio: false, ...more });
const QUESTIONS: ExamSheet["questions"] = [
  question(1, "¿Cuánto es 3 + 4?", ["7", "8", "9", "10"]),
  question(2, "Rosa ordena sus cuentas de colores. ¿Qué hizo primero?", [
    "Las separó por color antes de contarlas", "Las contó todas juntas", "Las guardó en una caja", "Las repartió con su hermano",
  ]),
  question(3, "¿Cuánto mide la cinta?", [], { unit: "cm", figure: { kind: "number_line", from: 0, to: 14, step: 2, marks: [12] } }),
];
// The same sheet where the platform has the first two questions read aloud (D88), and what stands for a recording.
const SPOKEN = QUESTIONS.map((one, index) => ({ ...one, audio: index < 2 }));
const RECORDING = Buffer.from("an invented recording");
const RESULT: ExamResult = {
  id: EXAM, grade: "P4", right: 12, total: 20, level: 2,
  levels: ["Previo al inicio", "En inicio", "En proceso", "Satisfactorio"].map(same),
  areas: [["Cantidad", 3], ["Regularidad", 4], ["Forma", 2], ["Datos", 3]].map(([name, right]) => ({ name: same(name as string), right: right as number, total: 5 })),
  plan: [{ name: "Comparar fracciones", learned: false }, { name: "Medir con regla", learned: false }], review: 2, againAt: null, before: null,
};

type Standing = { status: string; due: boolean; result: boolean };
/** A family with one student whose diagnosis is an exam, and the platform's side of it kept in memory. */
async function family(page: Page, exam: Standing, { plan, answers = {}, questions = QUESTIONS }: { plan?: object; answers?: Record<string, ExamReply>; questions?: ExamSheet["questions"] } = {}) {
  const kept = {
    exam, answers: { ...answers }, sent: [] as { question: number; reply: ExamReply }[], fail: "",
    // What the page asked to hear, and what it gets: null where the platform has no recording after all.
    asked: [] as unknown[], recording: RECORDING as Buffer | null | "unreachable",
  };
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/account", (route) => route.fulfill({ json: {
    signed_in: true, plan, students: [{ id: "synthetic", name: "Prueba", grade: "P4", language: "es", interests: [], note: "", freeDiagnosis: true, exam: kept.exam }],
  } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/student/exam/start", (route) => route.fulfill({ json: { id: EXAM, questions, answers: kept.answers } }));
  await page.route("**/api/student/exam/audio", (route) => {
    kept.asked.push(route.request().postDataJSON());
    if (kept.recording === "unreachable") return route.abort();
    return kept.recording ? route.fulfill({ contentType: "audio/mpeg", body: kept.recording }) : route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  await page.route("**/api/student/exam/answer", (route) => {
    if (kept.fail) return route.fulfill({ status: 422, json: { error: kept.fail } });
    const { question: n, reply } = route.request().postDataJSON();
    kept.sent.push({ question: n, reply });
    kept.answers[n] = reply;
    return route.fulfill({ json: { kept: n } });
  });
  await page.route("**/api/student/exam/finish", (route) => {
    kept.exam = { status: "finished", due: false, result: true };
    return route.fulfill({ json: RESULT });
  });
  await page.route("**/api/student/exam", (route) => route.fulfill({ json: { open: null, finished: RESULT } }));
  await page.goto("./?lang=es");
  return kept;
}
/** A picture once what moves has stopped: a screen coming in, or a tile going down. */
async function picture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished)));
  await capture(page, info, name);
}
/** Opens a sheet not begun and passes whose turn it is (D92), to its first question. */
async function begin(page: Page) {
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
  await page.locator("#exam-begin").click();
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("a sheet is marked, typed and handed in, and says its result to the family", async ({ page }, info) => {
  const kept = await family(page, { status: "not_started", due: true, result: false });
  await page.getByRole("button", { name: "Entendido" }).click();
  await picture(page, info, "exam-home");
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
  // Whoever opened it is often the parent: it says whose turn it is, and no question shows until «Empezar».
  await expect(page.getByRole("heading", { name: "Ahora le toca a Prueba" })).toBeFocused();
  await expect(page.locator(".exam-handover")).toContainText("Son 3 preguntas. Puede pausar cuando quiera.");
  await expect(page.locator(".exam-option, #exam-unknown, #exam-next")).toHaveCount(0);
  await expect(page.locator("#exam-begin")).toHaveText("Empezar");
  await expect(page.locator("#exam-begin")).toBeInViewport({ ratio: 1 });
  expect(await fits(page)).toBe(true);
  await picture(page, info, "exam-handover");
  await page.locator("#exam-begin").click();
  await expect(page.getByRole("heading", { name: "¿Cuánto es 3 + 4?" })).toBeFocused();
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  await expect(page.locator("#exam-back")).toBeDisabled();
  await expect(page.locator("#exam-next")).toBeDisabled();
  await expect(page.locator(".site-footer")).toBeHidden();
  // How far along it is shows as a bar, and is said in words to who does not see it.
  const along = () => page.locator(".exam-progress").evaluate((bar: HTMLProgressElement) => [bar.value, bar.max]);
  expect(await along()).toEqual([1, 3]);
  await picture(page, info, "exam-question");

  // What is marked can be changed until it is sent.
  const options = page.locator(".exam-option");
  await options.nth(1).click();
  await options.nth(0).click();
  await expect(options.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(options.nth(1)).toHaveAttribute("aria-pressed", "false");
  // Let go, the one marked is up on its edge, in its place beside the others, whose edge pales with them.
  await expect(options.nth(0)).toHaveCSS("box-shadow", "rgb(196, 135, 63) 0px 4px 0px 0px, rgb(196, 135, 63) 0px 0px 0px 3px inset");
  await expect(options.nth(1)).toHaveCSS("box-shadow", /^rgb\(148, 189, 225\) 0px 4px 0px 0px/);
  await expect.poll(() => options.evaluateAll(([one, two]) => one.getBoundingClientRect().top - two.getBoundingClientRect().top)).toBe(0);
  await picture(page, info, "exam-marked");
  expect(kept.sent).toEqual([]);
  await page.locator("#exam-next").click();

  // Long answers go one under another, each a target of its own.
  await expect(page.locator("#exam-title")).toHaveText(QUESTIONS[1].text);
  await expect(page.locator("#exam-title")).toBeFocused();
  const boxes = await options.evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, height }) => ({ left, height })));
  expect(new Set(boxes.map(({ left }) => left)).size).toBe(1);
  for (const { height } of boxes) expect(Math.round(height)).toBeGreaterThanOrEqual(64);
  expect(await fits(page)).toBe(true);
  await picture(page, info, "exam-long");
  await page.locator("#exam-unknown").click();

  // The answer before is kept and shown again.
  await expect(page.locator("#exam-answer")).toBeVisible();
  await page.locator("#exam-back").click();
  await page.locator("#exam-back").click();
  await expect(options.nth(0)).toHaveAttribute("aria-pressed", "true");
  await page.locator("#exam-next").click();
  await page.locator("#exam-next").click();

  const answer = page.getByRole("textbox", { name: "Tu respuesta" });
  await expect(answer).toHaveAttribute("inputmode", "decimal");
  await expect(page.locator('section[data-screen="exam"] svg[role="img"], section[data-screen="exam"] div > svg').last()).toBeVisible();
  await answer.fill("doce");
  kept.fail = "unreadable";
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-status")).toHaveText("Escribe solo el número.");
  kept.fail = "";
  await answer.fill("12");
  await expect(page.locator("#exam-status")).toBeEmpty();
  await picture(page, info, "exam-typed");
  // Its drawing is written in the page's typeface, as the board's are (D81).
  expect(await page.locator('section[data-screen="exam"] svg text').first().evaluate((text) => getComputedStyle(text).fontFamily)).toContain("Source Serif 4");
  expect(await page.locator('section[data-screen="exam"] svg [fill="#111"]').first().evaluate((shape) => getComputedStyle(shape).fill)).toBe("rgb(164, 82, 55)");
  await page.getByRole("button", { name: "Terminar" }).click();

  await expect(page.getByRole("heading", { name: "Prueba está en proceso" })).toBeFocused();
  // The two passed again on the way back to the third went again as they were, each for the time it took (exam-time.ts).
  const passed = [{ question: 1, reply: { choice: 0 } }, { question: 2, reply: {} }];
  expect(kept.sent).toEqual([...passed, ...passed, { question: 3, reply: { typed: "12" } }]);
  const says = page.locator('section[data-screen="exam-result"]');
  await expect(says).toContainText("Respondió bien 12 de 20 preguntas.");
  await expect(page.locator(".exam-levels [aria-current]")).toHaveText("En proceso");
  await expect(page.locator(".exam-areas li").first()).toContainText("3 de 5");
  // What to do comes before the detail, and is on the first screen of a phone without scrolling.
  await expect(page.locator("#exam-review")).toBeInViewport({ ratio: 1 });
  expect(await page.locator("#exam-review").evaluate((go) => go.compareDocumentPosition(document.querySelector(".exam-areas")!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  await expect(says.locator(".plan-topics li")).toHaveText(RESULT.plan.map(({ name }) => name));
  await expect(says).toContainText("no un resultado oficial");
  expect(await fits(page)).toBe(true);
  await picture(page, info, "exam-result");

  // Back does not go into a sheet that was handed in, and the home has its result.
  await page.locator("#exam-home").click();
  await expect(page.locator("#home-title")).toBeVisible();
  await expect(page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" })).toHaveCount(0);
  await page.getByRole("button", { name: "Plan de aprendizaje de Prueba" }).click();
  await expect(page.locator("#plan-title")).toBeFocused();
  await page.getByRole("button", { name: "Ver el diagnóstico" }).click();
  await expect(page.getByRole("heading", { name: "Prueba está en proceso" })).toBeVisible();
});

test("each bar of a chart has its colour, on the sheet as on the session's board, and the device's stay in ink (D93)", async ({ page }, info) => {
  const figure = { kind: "bar_chart", title: "Libros prestados", bars: [12, 9, 15, 6, 11].map((value, i) => ({ label: `Día ${i + 1}`, value })) };
  const questions = [question(1, "¿Qué día se prestaron más libros?", ["Día 1", "Día 3"], { figure })];
  await family(page, { status: "not_started", due: true, result: false }, { questions });
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin(page);
  const drawing = page.locator('section[data-screen="exam"] svg[data-tones]');
  await expect(drawing).toBeVisible();
  await picture(page, info, "exam-bars");
  // The same drawing on the board and on the device's panel, under the page's own style sheet.
  const looks = await drawing.evaluate((svg) => {
    const look = (shown: Element) => ({
      bars: [...shown.querySelectorAll("rect[data-tone]")].map((bar) => [getComputedStyle(bar).fill, getComputedStyle(bar).stroke]),
      words: [...new Set([...shown.querySelectorAll("text")].map((words) => getComputedStyle(words).fill))],
      axis: getComputedStyle(shown.querySelector("line")!).stroke,
    });
    const on = (name: string) => {
      const figure = document.createElement("figure");
      figure.className = name;
      figure.append(svg.cloneNode(true));
      document.body.append(figure);
      const seen = look(figure);
      figure.remove();
      return seen;
    };
    return { sheet: look(svg), board: on("board"), device: on("board device") };
  });
  const tones = [
    ["rgb(233, 173, 109)", "rgb(169, 112, 44)"], ["rgb(148, 189, 225)", "rgb(77, 126, 171)"],
    ["rgb(153, 190, 142)", "rgb(85, 127, 74)"], ["rgb(228, 161, 176)", "rgb(173, 95, 114)"],
  ];
  const painted = { bars: [...tones, tones[0]], words: ["rgb(20, 20, 20)"], axis: "rgb(112, 64, 46)" };
  expect(looks.sheet).toEqual(painted);
  expect(looks.board).toEqual(painted);
  const ink = "rgb(17, 17, 17)";
  expect(looks.device).toEqual({ bars: Array(5).fill([ink, ink]), words: [ink], axis: ink });
});

test("a group named after a colour is seen in it, whichever comes first (D93)", async ({ page }, info) => {
  const chart = (series: string[]) => ({ kind: "bar_chart", title: "Puntos por día", series, bars: [["Lunes", 6, 8], ["Martes", 5, 9], ["Jueves", 7, 4]].map(([label, ...values]) => ({ label, values })) });
  const orders = [["Equipo Azul", "Equipo Verde"], ["Equipo Verde", "Equipo Azul"]];
  const questions = orders.map((series, i) => question(i + 1, "¿Qué equipo hizo más puntos el lunes?", ["Azul", "Verde"], { figure: chart(series) }));
  await family(page, { status: "not_started", due: true, result: false }, { questions });
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin(page);
  const seen = { "Equipo Azul": ["rgb(148, 189, 225)", "rgb(77, 126, 171)"], "Equipo Verde": ["rgb(153, 190, 142)", "rgb(85, 127, 74)"] };
  for (const [i, series] of orders.entries()) {
    if (i) {
      await page.locator(".exam-option").first().click();
      await page.locator("#exam-next").click();
      await expect(page.locator("#exam-place")).toHaveText("2 de 2");
    }
    const drawing = page.locator('section[data-screen="exam"] svg[data-tones]');
    await expect(drawing.locator("text").filter({ hasText: "Equipo" }).first()).toHaveText(series[0]);
    // The legend's two squares, then a pair for each day.
    const looks = await drawing.locator("rect[data-tone]").evaluateAll((all) => all.map((one) => [getComputedStyle(one).fill, getComputedStyle(one).stroke]));
    expect(looks).toEqual(Array(4).fill(series.map((name) => seen[name as keyof typeof seen])).flat());
    await picture(page, info, `exam-teams-${i + 1}`);
  }
});

test("a bar named after a colour has it, those that no place gives too (D93)", async ({ page }, info) => {
  const favourites = ["Rojo", "Azul", "Amarillo", "Verde", "Morado"];
  const teams = ["Equipo Rojo", "Equipo Azul"], cats = ["Negro", "Blanco", "Gris", "Marrón", "Naranja"];
  const one = (title: string, names: string[]) => ({ kind: "bar_chart", title, bars: names.map((label, i) => ({ label, value: [7, 9, 4, 6, 3][i] })) });
  const charts = [
    { figure: one("Color favorito", favourites), names: favourites },
    { figure: { kind: "bar_chart", title: "Puntos por día", series: teams, bars: [["Lunes", 6, 8], ["Martes", 5, 9], ["Jueves", 7, 4]].map(([label, ...values]) => ({ label, values })) }, names: Array(4).fill(teams).flat() },
    { figure: one("Gatos del barrio", cats), names: cats },
  ];
  const questions = charts.map(({ figure }, i) => question(i + 1, "¿Cuál tiene la barra más alta?", ["La primera", "La segunda"], { figure }));
  await family(page, { status: "not_started", due: true, result: false }, { questions });
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin(page);
  const seen: [string, string, string][] = [
    ["Rojo", "rgb(238, 85, 82)", "rgb(155, 20, 32)"], ["Azul", "rgb(148, 189, 225)", "rgb(77, 126, 171)"],
    ["Amarillo", "rgb(247, 224, 90)", "rgb(108, 90, 0)"], ["Verde", "rgb(153, 190, 142)", "rgb(85, 127, 74)"],
    ["Morado", "rgb(122, 95, 173)", "rgb(69, 44, 112)"], ["Naranja", "rgb(233, 173, 109)", "rgb(169, 112, 44)"],
    ["Marrón", "rgb(112, 77, 51)", "rgb(53, 33, 20)"], ["Negro", "rgb(46, 46, 46)", "rgb(0, 0, 0)"],
    ["Blanco", "rgb(255, 255, 255)", "rgb(52, 52, 52)"], ["Gris", "rgb(138, 138, 138)", "rgb(81, 81, 81)"],
  ];
  for (const [i, { names }] of charts.entries()) {
    if (i) {
      await page.locator(".exam-option").first().click();
      await page.locator("#exam-next").click();
      await expect(page.locator("#exam-place")).toHaveText(`${i + 1} de 3`);
    }
    const bars = page.locator('section[data-screen="exam"] svg[data-tones] rect[data-tone]');
    await expect(bars).toHaveCount(names.length);
    const looks = await bars.evaluateAll((all) => all.map((bar) => [getComputedStyle(bar).fill, getComputedStyle(bar).stroke]));
    expect(looks).toEqual(names.map((name) => seen.find(([colour]) => name.endsWith(colour))!.slice(1)));
    await picture(page, info, `exam-colours-${i + 1}`);
  }
});

test("beside a chart's coloured bars the answers are white, all alike but their shapes, and coloured again without one (D93)", async ({ page }, info) => {
  const days = ["Día 1", "Día 2", "Día 3", "Día 4"];
  const figure = { kind: "bar_chart", title: "Libros prestados", bars: days.map((label, i) => ({ label, value: [12, 9, 15, 6][i] })) };
  const questions = [question(1, "¿Qué día se prestaron más libros?", days, { figure }), QUESTIONS[2], question(3, "¿Cuánto es 3 + 4?", ["7", "8", "9", "10"])];
  await family(page, { status: "not_started", due: true, result: false }, { questions });
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin(page);
  const options = page.locator(".exam-option");
  const fills = () => options.evaluateAll((all) => all.map((one) => getComputedStyle(one).backgroundColor));
  const [white, paper, edge, copper] = ["rgb(251, 250, 246)", "rgb(245, 242, 234)", "rgb(217, 211, 196)", "rgb(154, 91, 46)"];
  await expect(options).toHaveCount(4);
  expect(await fills()).toEqual(Array(4).fill(white));
  for (const one of await options.all()) await expect(one).toHaveCSS("box-shadow", `${edge} 0px 4px 0px 0px, ${edge} 0px 0px 0px 1px inset`);
  expect(new Set(await options.evaluateAll((all) => all.map((one) => getComputedStyle(one, "::before").getPropertyValue("-webkit-mask-image")))).size).toBe(4);
  await picture(page, info, "exam-bars-answers");

  // Marked, it is ringed in copper with its check, and the others fade.
  await options.nth(2).click();
  await expect(options.nth(2)).toHaveCSS("box-shadow", `${copper} 0px 4px 0px 0px, ${copper} 0px 0px 0px 3px inset`);
  await expect.poll(fills).toEqual([paper, paper, white, paper]);
  await picture(page, info, "exam-bars-marked");

  // The next questions have no bars, one with a drawing and one with none: their answers have the page's colours.
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  await page.locator("#exam-unknown").click();
  await expect(page.locator("#exam-place")).toHaveText("3 de 3");
  await expect.poll(fills).toEqual(["rgb(233, 173, 109)", "rgb(148, 189, 225)", "rgb(153, 190, 142)", "rgb(228, 161, 176)"]);
});

test("on a phone «No lo sé» and «Siguiente» stay under the thumb, whatever the question and with the keyboard up", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await family(page, { status: "not_started", due: true, result: false });
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin(page);
  const place = () => page.locator("#exam-unknown, #exam-next").evaluateAll((all) => all.map((button) => {
    const { left, top, bottom } = button.getBoundingClientRect();
    return [left, top, bottom].map(Math.round);
  }));
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  // Side by side, 16 px over the foot of the screen, once the screen has come in.
  const foot = (bottom: number) => [[20, bottom - 56, bottom], [158, bottom - 56, bottom]];
  await expect.poll(place).toEqual(foot(624));
  for (const n of [2, 3]) {
    await page.locator("#exam-unknown").click();
    await expect(page.locator("#exam-place")).toHaveText(`${n} de 3`);
    await expect.poll(place).toEqual(foot(624));
  }
  // What a keyboard covers, as the page measures it.
  await page.evaluate(() => document.documentElement.style.setProperty("--keys", "260px"));
  await expect.poll(place).toEqual(foot(624 - 260));
});

// A question read aloud (D88). A test cannot hear: the browser's sound is a stand-in that counts what
// starts and what is stopped, and whose `end` is a recording reaching its end.
async function standIn(page: Page) {
  await page.addInitScript(() => {
    const heard = { started: 0, stopped: 0, end() {} };
    class Sound {
      state = "running";
      destination = {};
      async resume() {}
      async decodeAudioData(bytes: ArrayBuffer) {
        if (!bytes.byteLength) throw new Error("no recording");
        return {};
      }
      createBufferSource() {
        const source = {
          buffer: null,
          onended: null as (() => void) | null,
          connect() {},
          disconnect() {},
          start() {
            heard.started++;
            heard.end = () => source.onended?.();
          },
          stop() {
            heard.stopped++;
          },
        };
        return source;
      }
    }
    Object.defineProperty(window, "AudioContext", { configurable: true, value: Sound });
    Object.assign(window, { heard });
  });
}
const heard = (page: Page) => page.evaluate(() => {
  const { started, stopped }: { started: number; stopped: number } = Reflect.get(window, "heard");
  return { started, stopped };
});
const listen = (page: Page) => page.getByRole("button", { name: "Escuchar la pregunta" });
const asksToHear = (request: { url(): string }) => request.url().endsWith("/exam/audio");
const SHEET = { status: "not_started", due: true, result: false };

for (const [width, height] of [[375, 667], [1280, 720]] as const) {
  test(`at ${width} × ${height} a question with a recording has the way to hear it at the end of its first line`, async ({ page }, info) => {
    await standIn(page);
    await page.setViewportSize({ width, height });
    await family(page, SHEET, { questions: SPOKEN });
    await page.getByRole("button", { name: "Entendido" }).click();
    await begin(page);
    // A question of one line, and one that wraps.
    for (const [n, shown] of [[1, "idle"], [2, "long"]] as const) {
      await expect(page.locator("#exam-place")).toHaveText(`${n} de 3`);
      await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
      await picture(page, info, `exam-listen-${width}x${height}-${shown}`);
      const at = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(document.querySelector("#exam-title")!);
        const lines = Array.from(words.getClientRects());
        const [button, circle, column] = [box("#exam-listen"), box("#exam-listen span"), box(".exam-options")];
        return {
          target: [button.width, button.height], circle: [circle.width, circle.height],
          lines: new Set(lines.map((line) => Math.round(line.top))).size,
          // How far the words end before the button, how far the circle is from the column's edge,
          // and how far its middle is from the middle of the first line.
          clear: button.left - Math.max(...lines.map((line) => line.right)),
          edge: column.right - circle.right,
          middle: (circle.top + circle.bottom) / 2 - (lines[0].top + lines[0].bottom) / 2,
        };
      });
      expect([at.target, at.circle]).toEqual([[44, 44], [40, 40]]);
      expect(at.clear).toBeGreaterThanOrEqual(0);
      expect(Math.abs(at.edge)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(at.middle)).toBeLessThanOrEqual(3);
      expect(n === 1 ? at.lines === 1 : at.lines > 1).toBe(true);
      expect(await fits(page)).toBe(true);
      if (n === 2) break;
      // While it sounds the button says so, and another question stops it.
      await listen(page).click();
      await expect(listen(page)).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => heard(page)).toEqual({ started: 1, stopped: 0 });
      await picture(page, info, `exam-listen-${width}x${height}-playing`);
      await page.locator("#exam-unknown").click();
    }
    expect(await heard(page)).toEqual({ started: 1, stopped: 1 });
  });
}

test("a question is read aloud only on asking, and stops with a second tap, at its end and with its question", async ({ page }) => {
  await standIn(page);
  const kept = await family(page, SHEET, { questions: SPOKEN });
  await begin(page);
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  // Nothing sounds, and nothing is asked for, by itself.
  await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
  expect([kept.asked, await heard(page)]).toEqual([[], { started: 0, stopped: 0 }]);
  await listen(page).click();
  await expect(listen(page)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => heard(page)).toEqual({ started: 1, stopped: 0 });
  expect(kept.asked).toEqual([{ student_id: "synthetic", exam_id: EXAM, question: 1 }]);
  // A second tap stops it.
  await listen(page).click();
  await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
  expect([kept.asked.length, await heard(page)]).toEqual([1, { started: 1, stopped: 1 }]);
  // At its end the button is as it was, and a tap reads the question again.
  await listen(page).click();
  await expect.poll(() => heard(page)).toEqual({ started: 2, stopped: 1 });
  await page.evaluate(() => Reflect.get(window, "heard").end());
  await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
  await listen(page).click();
  await expect.poll(() => heard(page)).toEqual({ started: 3, stopped: 1 });
  // Marking an answer leaves it sounding; the next question stops it.
  await page.locator(".exam-option").first().click();
  await expect(listen(page)).toHaveAttribute("aria-pressed", "true");
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
  expect(await heard(page)).toEqual({ started: 3, stopped: 2 });
  // So does the question before,
  await listen(page).click();
  await expect.poll(() => heard(page)).toEqual({ started: 4, stopped: 2 });
  expect(kept.asked.at(-1)).toEqual({ student_id: "synthetic", exam_id: EXAM, question: 2 });
  await page.locator("#exam-back").click();
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
  expect(await heard(page)).toEqual({ started: 4, stopped: 3 });
  // and «Pausa», which leaves the sheet.
  await listen(page).click();
  await expect.poll(() => heard(page)).toEqual({ started: 5, stopped: 3 });
  await page.locator("#exam-pause").click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(await heard(page)).toEqual({ started: 5, stopped: 4 });
  // A question with no recording has no way to hear it.
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  await expect(listen(page)).toBeVisible();
  await page.locator("#exam-unknown").click();
  await expect(page.locator("#exam-place")).toHaveText("3 de 3");
  await expect(listen(page)).toHaveCount(0);
  expect(kept.asked).toHaveLength(5);
});

test("a recording that cannot be had or played says nothing, and the sheet goes on", async ({ page }) => {
  await standIn(page);
  const kept = await family(page, SHEET, { questions: SPOKEN });
  await begin(page);
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  // The platform has none after all, what comes is no recording, and the page's server cannot be reached.
  for (const [asked, recording] of ([null, Buffer.alloc(0), "unreachable"] as const).entries()) {
    kept.recording = recording;
    const over = recording === "unreachable" ? page.waitForEvent("requestfailed", asksToHear) : page.waitForEvent("requestfinished", asksToHear);
    await listen(page).click();
    await over;
    await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#exam-status")).toBeEmpty();
    await expect(page.locator("#message")).toBeHidden();
    expect(kept.asked).toHaveLength(asked + 1);
  }
  expect(await heard(page)).toEqual({ started: 0, stopped: 0 });
  // The question is whole on the screen, and is answered as any other.
  await expect(page.locator("#exam-title")).toHaveText(SPOKEN[0].text);
  await page.locator(".exam-option").first().click();
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  expect(kept.sent).toEqual([{ question: 1, reply: { choice: 0 } }]);
});

test("a recording sounds to its end in the browser's own player", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || isMobile, "once, in Chromium");
  await page.addInitScript(() => {
    const { start } = AudioBufferSourceNode.prototype;
    const sounded = { started: 0 };
    AudioBufferSourceNode.prototype.start = function (...when) {
      sounded.started++;
      return start.apply(this, when);
    };
    Object.assign(window, { sounded });
  });
  const kept = await family(page, SHEET, { questions: SPOKEN });
  // One of the page's own recordings, a few seconds long, stands for the platform's.
  kept.recording = await readFile(new URL("../../web/public/voice/es/thanks.mp3", import.meta.url));
  await begin(page);
  await listen(page).click();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "sounded").started)).toBe(1);
  await expect(listen(page)).toHaveAttribute("aria-pressed", "true");
  await expect(listen(page)).toHaveAttribute("aria-pressed", "false", { timeout: 15_000 });
});

/**
 * What the sheet's music is told, in order: a test's browser has no one to hear it, and may not play
 * at all. Where `held`, it starts only inside a click or a key, as on a phone with Safari.
 */
async function musicTold(page: Page, held = false) {
  await page.addInitScript((strict) => {
    const told: string[] = [];
    Object.assign(window, { told });
    Object.defineProperty(HTMLMediaElement.prototype, "paused", { configurable: true, get: () => !told.at(-1)?.startsWith("play") });
    HTMLMediaElement.prototype.play = function play() {
      if (strict && !["click", "keydown"].includes(window.event?.type ?? "")) return Promise.reject(new DOMException("no gesture", "NotAllowedError"));
      told.push(`play ${this.loop ? "round" : "once"} ${this.src.split(":")[0]}`);
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause() {
      told.push("pause");
    };
  }, held);
  return () => page.evaluate(() => (window as unknown as { told: string[] }).told);
}

test("the sheet has music from «Empezar»; its button silences it for the visit, and leaving the sheet stops it", async ({ page }, info) => {
  const told = await musicTold(page);
  const last = async () => (await told()).at(-1);
  const fetched = page.waitForEvent("requestfinished", (request) => request.url().includes("/music/"));
  await family(page, { status: "not_started", due: true, result: false });
  await page.getByRole("button", { name: "Entendido" }).click();
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
  // Whose turn it is has none: the file is only brought.
  await fetched;
  await expect(page.getByRole("heading", { name: "Ahora le toca a Prueba" })).toBeVisible();
  expect(await told()).toEqual([]);
  await page.locator("#exam-begin").click();
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  // The page's own file, fetched whole and played round from memory.
  await expect.poll(told).toEqual(["play round blob"]);
  const music = page.getByRole("button", { name: "Música" });
  await expect(music).toHaveAttribute("aria-pressed", "true");
  const { width, height } = (await music.boundingBox())!;
  expect([width, height].map(Math.round)).toEqual([44, 44]);
  expect(await fits(page)).toBe(true);

  // Out of sight it waits, and goes on when the page is looked at again.
  const sight = (hidden: boolean) => page.evaluate((value) => {
    Object.defineProperty(document, "hidden", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await sight(true);
  expect(await last()).toBe("pause");
  await sight(false);
  expect(await last()).toBe("play round blob");

  // Silenced, answering and going on do not bring it back.
  await music.click();
  await expect(music).toHaveAttribute("aria-pressed", "false");
  expect(await last()).toBe("pause");
  await picture(page, info, "exam-music-off");
  await page.locator(".exam-option").first().click();
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  await expect(music).toHaveAttribute("aria-pressed", "false");
  expect(await last()).toBe("pause");

  // Brought back, it goes on from where it was; «Pausa» leaves the sheet, and it stops.
  await music.click();
  await expect(music).toHaveAttribute("aria-pressed", "true");
  expect(await last()).toBe("play round blob");
  await page.locator("#exam-pause").click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(await last()).toBe("pause");
  await page.locator("#home-title").click();
  expect(await last()).toBe("pause");
  // Nothing of it is kept in the browser.
  expect(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => /music/i.test(key)))).toEqual([]);
});

test("a phone that starts no sound outside a tap starts the music with «Empezar», or at the next tap", async ({ page }) => {
  const told = await musicTold(page, true);
  const fetched = page.waitForEvent("requestfinished", (request) => request.url().includes("/music/"));
  await family(page, { status: "not_started", due: true, result: false });
  await page.getByRole("button", { name: "Entendido" }).click();
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
  await fetched;
  expect(await told()).toEqual([]);
  await page.locator("#exam-begin").click();
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  // The file may still be on its way to the player at that tap; a mark can be made again.
  await expect.poll(async () => {
    await page.locator(".exam-option").first().click();
    return told();
  }).toEqual(["play round blob"]);
});

test("the music waits while a question is read aloud, and stays silenced if it was", async ({ page }) => {
  const told = await musicTold(page);
  const last = async () => (await told()).at(-1);
  await standIn(page);
  await family(page, SHEET, { questions: SPOKEN });
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin(page);
  await expect.poll(last).toBe("play round blob");
  await listen(page).click();
  await expect.poll(() => heard(page)).toEqual({ started: 1, stopped: 0 });
  expect(await last()).toBe("pause");
  // A mark made meanwhile does not bring it back; the recording's end does.
  await page.locator(".exam-option").first().click();
  expect(await last()).toBe("pause");
  await page.evaluate(() => Reflect.get(window, "heard").end());
  await expect.poll(last).toBe("play round blob");
  // The next question stops the reading, and the music goes on.
  await listen(page).click();
  await expect.poll(() => heard(page)).toEqual({ started: 2, stopped: 0 });
  expect(await last()).toBe("pause");
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  expect(await last()).toBe("play round blob");
  // Silenced, a reading that ends leaves it silenced.
  await page.getByRole("button", { name: "Música" }).click();
  await listen(page).click();
  await expect.poll(() => heard(page)).toEqual({ started: 3, stopped: 1 });
  await page.evaluate(() => Reflect.get(window, "heard").end());
  await expect(listen(page)).toHaveAttribute("aria-pressed", "false");
  expect(await last()).toBe("pause");
  // «Pausa» while one is read aloud leaves neither sounding.
  await page.getByRole("button", { name: "Música" }).click();
  await listen(page).click();
  await page.locator("#exam-pause").click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(await last()).toBe("pause");
});

for (const [why, hold] of [
  ["will not play the music", (page: Page) => page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("held back", "NotAllowedError"));
  })],
  ["cannot fetch the music", (page: Page) => page.route("**/music/**", (route) => route.abort())],
] as const) {
  test(`a browser that ${why} shows the sheet whole`, async ({ page }) => {
    await hold(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const kept = await family(page, { status: "not_started", due: true, result: false });
    await page.getByRole("button", { name: "Entendido" }).click();
    await begin(page);
    await expect(page.getByRole("button", { name: "Música" })).toHaveAttribute("aria-pressed", "true");
    await page.locator(".exam-option").first().click();
    await page.locator("#exam-next").click();
    await expect(page.locator("#exam-place")).toHaveText("2 de 3");
    expect(kept.sent).toEqual([{ question: 1, reply: { choice: 0 } }]);
    expect(errors).toEqual([]);
  });
}

test("a sheet left halfway says so on the home, and is taken up where it was, with what was marked on leaving", async ({ page }, info) => {
  const kept = await family(page, { status: "in_progress", due: true, result: false }, { answers: { 1: { choice: 0 } } });
  await page.getByRole("button", { name: "Entendido" }).click();
  const resume = page.getByRole("button", { name: "Seguir el diagnóstico de Prueba" });
  await expect(resume).toHaveText("Seguir");
  await expect(page.locator(".student-sessions")).toHaveText("Diagnóstico en pausa");
  expect(await fits(page)).toBe(true);
  await picture(page, info, "exam-paused");
  await resume.click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  await page.locator(".exam-option").nth(2).click();
  await page.locator("#exam-pause").click();
  await expect(page.locator("#home-title")).toBeVisible();
  await expect.poll(() => kept.sent).toEqual([{ question: 2, reply: { choice: 2 } }]);
  await resume.click();
  await expect(page.locator("#exam-place")).toHaveText("3 de 3");
});

test("the result leads to a session about the question it chose, also with no plan", async ({ page }) => {
  const plan = { plan: "none", left: 0, allowed: 0, free_diagnosis: true };
  await family(page, { status: "finished", due: false, result: true }, { plan });
  await page.getByRole("button", { name: /^Repasar con Aule/ }).click();
  await page.locator("#exam-review").click();
  await expect(page.locator("html")).toHaveAttribute("data-screen", "a05");
});

test("a student who has had sessions leads with one, and is offered the exam too", async ({ page }, info) => {
  await family(page, { status: "not_started", due: false, result: false });
  await expect(page.locator(".student-go")).toHaveText("Empezar");
  await page.getByRole("button", { name: "Entendido" }).click();
  // Side by side and alike at every width: one over the other broke the card's order.
  const [first, second] = await page.locator(".student-main button").evaluateAll((all) => all.map((button) => {
    const { top, width, height } = button.getBoundingClientRect();
    return [top, width, height].map(Math.round);
  }));
  expect(second).toEqual(first);
  await picture(page, info, "exam-offered");
  expect(await fits(page)).toBe(true);
  await begin(page);
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
});

test("a student whose diagnosis is not an exam has the home as it was", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/account", (route) => route.fulfill({ json: { signed_in: true, students: [{ id: "synthetic", name: "Prueba", language: "es" }] } }));
  await page.goto("./?lang=es");
  await expect(page.locator(".student-go")).toHaveText("Empezar");
  await expect(page.locator("[data-exam], .student-exam, .student-class")).toHaveCount(0);
});

// How long each question was in front of the student (web/src/exam-time.ts) is on no screen, so a
// test reads it where it goes: with the question's answer. The page's clock is a stand-in that the
// test moves forward: `pass` is that long with the page as it is. The test's own steps take a moment
// too, which counts like any other, so a time is at least what was passed and under `SLACK` more.
const SLACK = 30_000;
async function ownClock(page: Page) {
  await page.addInitScript(() => {
    const real = performance.now.bind(performance);
    let ahead = 0;
    performance.now = () => real() + ahead;
    Object.assign(window, { pass: (ms: number) => void (ahead += ms) });
  });
}
const pass = (page: Page, ms: number) => page.evaluate((ms) => Reflect.get(window, "pass")(ms), ms);
/** The tab hidden or seen again, as the browser says it of a phone whose app goes to the background. */
const tab = (page: Page, state: "hidden" | "visible") => page.evaluate((state) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);
/** Every time the page sends with an answer, by its question. */
function timesSent(page: Page) {
  const times: Record<number, number[]> = {};
  page.on("request", (request) => {
    if (!request.url().endsWith("/api/student/exam/answer")) return;
    const { question, shown_ms } = request.postDataJSON();
    (times[question] ??= []).push(shown_ms);
  });
  return times;
}
function about(time: number | undefined, passed: number) {
  expect(Number.isInteger(time)).toBe(true);
  expect(time).toBeGreaterThanOrEqual(passed);
  expect(time).toBeLessThan(passed + SLACK);
}

test("an answer goes with how long its question was in sight: not hidden, not paused, and each visit's with its own answer", async ({ page }) => {
  await ownClock(page);
  const times = timesSent(page);
  const kept = await family(page, { status: "not_started", due: true, result: false });
  const open = page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" });
  const options = page.locator(".exam-option");
  await page.getByRole("button", { name: "Entendido" }).click();
  await open.click();
  // Nor is what it took to hand the phone over.
  await expect(page.locator("#exam-begin")).toBeVisible();
  await pass(page, 300_000);
  await page.locator("#exam-begin").click();
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");

  // Ten minutes in another app are not the question's.
  await pass(page, 40_000);
  await tab(page, "hidden");
  await pass(page, 600_000);
  await tab(page, "visible");
  await pass(page, 5_000);
  await options.nth(0).click();
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  about(times[1][0], 45_000);

  // Neither is a quarter of an hour with the sheet paused. What is marked on leaving goes with its time.
  await pass(page, 20_000);
  await options.nth(2).click();
  await page.locator("#exam-pause").click();
  await expect(page.locator("#home-title")).toBeVisible();
  await expect.poll(() => kept.sent.length).toBe(2);
  about(times[2][0], 20_000);
  await pass(page, 900_000);
  await open.click();
  await expect(page.locator("#exam-place")).toHaveText("3 de 3");

  // Going back: a question passed again as it was sends that visit's time, and so does one whose
  // answer changes. The platform adds each to what the question took before.
  await pass(page, 7_000);
  await page.locator("#exam-back").click();
  await page.locator("#exam-back").click();
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  await pass(page, 4_000);
  await page.locator("#exam-next").click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  await pass(page, 10_000);
  await options.nth(1).click();
  await page.locator("#exam-next").click();
  // The third had seven seconds before the way back, which wait for its answer.
  await expect(page.locator("#exam-place")).toHaveText("3 de 3");
  await pass(page, 3_000);
  await page.getByRole("textbox", { name: "Tu respuesta" }).fill("12");
  await page.getByRole("button", { name: "Terminar" }).click();
  await expect(page.getByRole("heading", { name: "Prueba está en proceso" })).toBeFocused();
  expect(kept.sent).toEqual([
    { question: 1, reply: { choice: 0 } }, { question: 2, reply: { choice: 2 } },
    { question: 1, reply: { choice: 0 } }, { question: 2, reply: { choice: 1 } }, { question: 3, reply: { typed: "12" } },
  ]);
  expect([times[1].length, times[2].length, times[3].length]).toEqual([2, 2, 1]);
  about(times[1][1], 4_000);
  about(times[2][1], 10_000);
  about(times[3][0], 10_000);

  // What the sheet says is no question: nothing is counted there, and nothing more is sent.
  await pass(page, 600_000);
  await page.locator("#exam-home").click();
  await expect(page.locator("#home-title")).toBeVisible();
  expect(kept.sent).toHaveLength(5);
});

test("no clock shows on the sheet: while a question's time is counted nothing on the screen changes, and what the sheet says has no time", async ({ page }) => {
  await ownClock(page);
  const times = timesSent(page);
  await family(page, { status: "not_started", due: true, result: false });
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin(page);
  await expect(page.getByRole("heading", { name: QUESTIONS[0].text })).toBeFocused();
  // The bar of the sheet is none: it says the question, and stays where it is while time goes by.
  const clocks = 'time, progress:not(.exam-progress), meter, [role="timer"], [role="progressbar"]';
  const told = /\d:\d\d|segundo|minuto|tiempo/i;
  const sheet = page.locator('section[data-screen="exam"]');
  const drawn = await sheet.innerHTML();
  // Four minutes by the page's clock, and by the wall's long enough for a clock that ticked to tick.
  await pass(page, 240_000);
  await page.waitForTimeout(1_100);
  expect(await sheet.innerHTML()).toBe(drawn);
  await expect(sheet.locator(clocks)).toHaveCount(0);
  expect(await sheet.locator(".exam-progress").evaluate((bar: HTMLProgressElement) => [bar.value, bar.max])).toEqual([1, 3]);
  await expect(sheet).not.toContainText(told);
  // The four minutes were counted all the same.
  for (const n of [1, 2, 3]) {
    await expect(page.locator("#exam-place")).toHaveText(`${n} de 3`);
    await page.locator("#exam-unknown").click();
  }
  about(times[1][0], 240_000);
  const says = page.locator('section[data-screen="exam-result"]');
  await expect(says).toContainText("Respondió bien 12 de 20 preguntas.");
  await expect(says.locator(clocks)).toHaveCount(0);
  await expect(says).not.toContainText(told);
});
