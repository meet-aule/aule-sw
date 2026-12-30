// The diagnosis as an exam on the screen (FIGMA.md D86), with an invented student and invented questions.
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { capture } from "./captures.ts";
import type { ExamReply, ExamResult, ExamSheet } from "../../web/src/contracts/exam.ts";

test.use({ locale: "es-PE" });

const EXAM = "00000000-0000-4000-8000-0000000000e1";
const same = (name: string) => ({ es: name, en: name });
const question = (n: number, text: string, options: string[], more: object = {}) =>
  ({ n, text, options, figure: null, unit: "", keys: "decimal" as const, ...more });
const QUESTIONS: ExamSheet["questions"] = [
  question(1, "¿Cuánto es 3 + 4?", ["7", "8", "9", "10"]),
  question(2, "Rosa ordena sus cuentas de colores. ¿Qué hizo primero?", [
    "Las separó por color antes de contarlas", "Las contó todas juntas", "Las guardó en una caja", "Las repartió con su hermano",
  ]),
  question(3, "¿Cuánto mide la cinta?", [], { unit: "cm", figure: { kind: "number_line", from: 0, to: 14, step: 2, marks: [12] } }),
];
const RESULT: ExamResult = {
  id: EXAM, grade: "P4", right: 12, total: 20, level: 2,
  levels: ["Previo al inicio", "En inicio", "En proceso", "Satisfactorio"].map(same),
  areas: [["Cantidad", 3], ["Regularidad", 4], ["Forma", 2], ["Datos", 3]].map(([name, right]) => ({ name: same(name as string), right: right as number, total: 5 })),
  reinforce: ["Comparar fracciones", "Medir con regla"], review: 2, againAt: null, before: null,
};

type Standing = { status: string; due: boolean; result: boolean };
/** A family with one student whose diagnosis is an exam, and the platform's side of it kept in memory. */
async function family(page: Page, exam: Standing, { plan, answers = {} }: { plan?: object; answers?: Record<string, ExamReply> } = {}) {
  const kept = { exam, answers: { ...answers }, sent: [] as { question: number; reply: ExamReply }[], fail: "" };
  await page.route("**/api/**", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/account", (route) => route.fulfill({ json: {
    signed_in: true, plan, students: [{ id: "synthetic", name: "Prueba", grade: "P4", language: "es", interests: [], note: "", freeDiagnosis: true, exam: kept.exam }],
  } }));
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/student/exam/start", (route) => route.fulfill({ json: { id: EXAM, questions: QUESTIONS, answers: kept.answers } }));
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
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("a sheet is marked, typed and handed in, and says its result to the family", async ({ page }, info) => {
  const kept = await family(page, { status: "not_started", due: true, result: false });
  await page.getByRole("button", { name: "Entendido" }).click();
  await picture(page, info, "exam-home");
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
  await expect(page.getByRole("heading", { name: "¿Cuánto es 3 + 4?" })).toBeFocused();
  await expect(page.locator("#exam-place")).toHaveText("1 de 3");
  await expect(page.locator("#exam-back")).toBeDisabled();
  await expect(page.locator("#exam-next")).toBeDisabled();
  await expect(page.locator(".site-footer")).toBeHidden();
  await picture(page, info, "exam-question");

  // What is marked can be changed until it is sent.
  const options = page.locator(".exam-option");
  await options.nth(1).click();
  await options.nth(0).click();
  await expect(options.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(options.nth(1)).toHaveAttribute("aria-pressed", "false");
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
  await expect(page.locator(".exam-reinforce li")).toHaveText(RESULT.reinforce);
  await expect(says).toContainText("no un resultado oficial");
  expect(await fits(page)).toBe(true);
  await picture(page, info, "exam-result");

  // Back does not go into a sheet that was handed in, and the home has its result.
  await page.locator("#exam-home").click();
  await expect(page.locator("#home-title")).toBeVisible();
  await expect(page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" })).toHaveCount(0);
  await page.getByRole("button", { name: "Diagnóstico de Prueba: ver el resultado" }).click();
  await expect(page.getByRole("heading", { name: "Prueba está en proceso" })).toBeVisible();
});

test("on a phone «No lo sé» and «Siguiente» stay under the thumb, whatever the question and with the keyboard up", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await family(page, { status: "not_started", due: true, result: false });
  await page.getByRole("button", { name: "Entendido" }).click();
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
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

test("a sheet left halfway is taken up where it was, with what was marked on leaving", async ({ page }) => {
  const kept = await family(page, { status: "in_progress", due: true, result: false }, { answers: { 1: { choice: 0 } } });
  await page.getByRole("button", { name: "Diagnóstico de Prueba: seguir" }).click();
  await expect(page.locator("#exam-place")).toHaveText("2 de 3");
  await page.locator(".exam-option").nth(2).click();
  await page.locator("#exam-pause").click();
  await expect(page.locator("#home-title")).toBeVisible();
  await expect.poll(() => kept.sent).toEqual([{ question: 2, reply: { choice: 2 } }]);
  await page.getByRole("button", { name: "Diagnóstico de Prueba: seguir" }).click();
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
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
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
  const begin = page.getByRole("button", { name: /^Diagnóstico de Prueba: (empezar|seguir)$/ });
  const options = page.locator(".exam-option");
  await page.getByRole("button", { name: "Entendido" }).click();
  await begin.click();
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
  await begin.click();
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
  await page.getByRole("button", { name: "Diagnóstico de Prueba: empezar" }).click();
  await expect(page.getByRole("heading", { name: QUESTIONS[0].text })).toBeFocused();
  const clocks = 'time, progress, meter, [role="timer"], [role="progressbar"]';
  const told = /\d:\d\d|segundo|minuto|tiempo/i;
  const sheet = page.locator('section[data-screen="exam"]');
  const drawn = await sheet.innerHTML();
  // Four minutes by the page's clock, and by the wall's long enough for a clock that ticked to tick.
  await pass(page, 240_000);
  await page.waitForTimeout(1_100);
  expect(await sheet.innerHTML()).toBe(drawn);
  await expect(sheet.locator(clocks)).toHaveCount(0);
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
