// A photo of the homework read into a sheet the student approves (homework-photo.ts, D59): what the
// screen takes from the tutor, and how it draws the sheet. The sheets and states here are invented.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Window } from "happy-dom";

import { isSheet, stateFrom } from "../web/src/contracts/homework.ts";
import { drawSheet, setupHomeworkPhoto, type HomeworkPage } from "../web/src/homework-photo.ts";
import { testWindow } from "./support/dom.ts";

const SHEET = {
  revision: 2,
  photo: { source: "phone", width: 768, height: 1024 },
  title: "Tarea de fracciones",
  items: [
    { label: "1", read: "clear", text: "1/2 + 1/4 =", expression: "1/2 + 1/4" },
    { label: "2", read: "unsure", text: "Pinta 2/3 de la barra", figure: true },
    { label: "3", read: "illegible" },
  ],
  more: true,
};

const words: Record<string, string> = {
  homework_unsure: "¿Dice esto?",
  homework_illegible: "No pude leer esta parte.",
  homework_more: "Hay más ejercicios en la hoja: tómales otra foto.",
};
const say = (key: string) => words[key] ?? key;

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

function session(overrides: Partial<HomeworkPage> = {}) {
  const document = new (testWindow().DOMParser)().parseFromString(html, "text/html");
  // Only calls to draw count here. Browser tests check what the pixels show.
  Object.defineProperty(Object.getPrototypeOf(document.createElement("canvas")), "getContext", {
    configurable: true, value: () => ({ drawImage() {} }),
  });
  const $ = (id: string) => document.getElementById(id)!;
  const notices: string[] = [];
  const homework = setupHomeworkPhoto({
    $, say, language: () => "es", session: () => "synthetic", passing: (key) => notices.push(key),
    aim() {}, staged() {}, shown() {},
    fetch: async () => new Response(null, { status: 404 }),
    decode: async () => { throw new Error("no picture"); },
    ...overrides,
  });
  return { homework, $, notices, document };
}

// Regression: #602, a file still decoding when the session ended went to the next room.
test("a late file is closed without showing or sending it in the next session", async () => {
  const picture = Promise.withResolvers<ImageBitmap>();
  const { homework, notices, $ } = session({ decode: () => picture.promise });
  const sent: string[] = [];
  const room = (name: string) => ({
    sendPhoto: async () => { sent.push(name); return "photo"; },
    ask: async () => JSON.stringify({ state: "failed", reason: "no_photo" }),
  });
  homework.connect(room("first"));
  const pending = homework.fromFile(new Blob());
  homework.reset();
  homework.connect(room("second"));
  let closed = false;
  picture.resolve({ width: 40, height: 50, close() { closed = true; } });
  await pending;
  assert.equal(closed, true);
  assert.deepEqual(sent, []);
  assert.deepEqual(notices, []);
  assert.equal(($("homework-photo") as HTMLCanvasElement).width, 0);
});

// Regression: #602. The full-size view may never outlive the review or keep a second canvas.
test("leaving a review closes the full-size photo and erases its only canvas", async () => {
  const { homework, document, $ } = session();
  homework.connect({ sendPhoto: async () => "photo", ask: async () => JSON.stringify({ state: "reading", revision: 2 }) });
  const photo = $("homework-photo") as HTMLCanvasElement;
  const dialog = $("homework-focus") as HTMLDialogElement;
  await homework.fromCamera(document.createElement("canvas"));
  $("homework-expand").click();
  assert.equal(dialog.open, true);
  assert.equal(dialog.querySelector("canvas"), photo);
  homework.reset();
  assert.equal(dialog.open, false);
  assert.equal(dialog.querySelector("canvas"), null);
  assert.equal($("homework-photo"), photo);
  assert.deepEqual([photo.width, photo.height], [0, 0]);
});

test("a browser unable to open the photo dialog leaves the preview and the review controls in place", async () => {
  const { homework, document, $ } = session();
  const dialog = $("homework-focus") as HTMLDialogElement;
  dialog.showModal = () => { throw new Error("dialog unavailable"); };
  homework.connect({ sendPhoto: async () => "photo", ask: async () => JSON.stringify({ state: "reading", revision: 2 }) });
  await homework.fromCamera(document.createElement("canvas"));
  $("homework-expand").click();
  homework.told(JSON.stringify({ state: "proposed", revision: 2, sheet: SHEET }));
  assert.ok($("homework-photo").closest(".homework-panel"));
  assert.equal(dialog.open, false);
  assert.equal(($("homework-approve") as HTMLButtonElement).disabled, false);
  assert.equal(($("homework-retake") as HTMLButtonElement).disabled, false);
  homework.reset();
});

// Regression: #602, the page kept the photo after leaving review, and accepted a different revision.
test("only approval of this reading can put up a sheet, and review releases the photo", async () => {
  const { homework, document, $, notices } = session();
  homework.connect({
    sendPhoto: async () => "photo",
    ask: async ({ action }) => JSON.stringify(action === "read" ? { state: "reading", revision: 2 } : { state: "approved", revision: 3 }),
  });
  await homework.fromCamera(document.createElement("canvas"));
  homework.told(JSON.stringify({ state: "proposed", revision: 2, sheet: SHEET }));
  assert.ok($("homework-sheet").childElementCount);
  $("homework-approve").click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal($("board-swap").hidden, true);
  assert.deepEqual(notices, ["homework_unseen"]);
  assert.equal($("homework-sheet").childElementCount, 0);
  assert.equal(($("homework-photo") as HTMLCanvasElement).width, 0);
});

const settled = () => new Promise((resolve) => setImmediate(resolve));

const reading = JSON.stringify({ state: "reading", revision: 2 });
const proposal = JSON.stringify({ state: "proposed", revision: 2, sheet: SHEET });
const approved = JSON.stringify({ state: "approved", revision: 2, sheet: SHEET });

// Regression: #602. The stream and the RPC travel independently. A fast reading was lost
// when the stream reached the page before the RPC identified the photo.
test("an early sheet or failure waits for the matching photo number", async (t) => {
  for (const result of [proposal, JSON.stringify({ state: "failed", revision: 2, reason: "no_homework" })]) {
    const { homework, $, document, notices } = session();
    t.after(homework.reset);
    const reply = Promise.withResolvers<string>();
    homework.connect({ sendPhoto: async () => "photo", ask: () => reply.promise });
    const sent = homework.fromCamera(document.createElement("canvas"));
    await settled();
    homework.told(result);
    homework.told(JSON.stringify({ state: "discarded", revision: 1 }));
    assert.equal($("homework-sheet").hidden, true);
    assert.deepEqual(notices, []);
    reply.resolve(reading);
    await sent;
    assert.equal($("homework-sheet").hidden, result !== proposal);
    assert.equal(homework.choosing(), result !== proposal);
    assert.deepEqual(notices, result === proposal ? [] : ["homework_unread"]);
  }
});

// Regression: #602. A stuck byte stream kept the photo on screen indefinitely.
test("a stalled upload lets go of the photo and never starts a late reading", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { homework, $, document, notices } = session();
  const upload = Promise.withResolvers<string>();
  const asked: string[] = [];
  homework.connect({
    sendPhoto: () => upload.promise,
    ask: async ({ action }) => { asked.push(action); return reading; },
  });
  const sent = homework.fromCamera(document.createElement("canvas"));
  t.mock.timers.tick(30_000);
  assert.equal($("homework-review").hidden, true);
  assert.equal(($("homework-photo") as HTMLCanvasElement).width, 0);
  assert.deepEqual(notices, ["homework_unseen"]);
  upload.resolve("late");
  await sent;
  assert.deepEqual(asked, []);
});

// Regression: #602. A lost proposal used to make a student send the same photo again.
test("a missing sheet is requested once before the deadline, without a second photo", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { homework, $, document, notices } = session();
  const asked: string[] = [];
  homework.connect({
    sendPhoto: async () => "photo",
    ask: async ({ action }) => { asked.push(action); return action === "read" ? reading : proposal; },
  });
  await homework.fromCamera(document.createElement("canvas"));
  t.mock.timers.tick(25_000);
  await settled();
  t.mock.timers.tick(30_000);
  assert.deepEqual(asked, ["read", "sync"]);
  assert.equal($("homework-sheet").hidden, false);
  assert.equal(($("homework-approve") as HTMLButtonElement).disabled, false);
  assert.deepEqual(notices, []);
});

// Regression: #602. A delayed sync must never replace the next photo or authorize a new sheet.
test("a timed-out reading cannot return through a late sync", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { homework, $, document, notices } = session();
  const reply = Promise.withResolvers<string>();
  homework.connect({ sendPhoto: async () => "photo", ask: async ({ action }) => action === "read" ? reading : reply.promise });
  await homework.fromCamera(document.createElement("canvas"));
  t.mock.timers.tick(30_000);
  reply.resolve(proposal);
  await settled();
  assert.equal($("homework-review").hidden, true);
  assert.equal($("board-swap").hidden, true);
  assert.deepEqual(notices, ["homework_unseen"]);
});

// Regression: #602. When the approval response was lost the student and tutor disagreed.
test("a lost approval response recovers the same approved reading without a second approval", async () => {
  const { homework, $, document, notices } = session();
  const asked: string[] = [];
  homework.connect({
    sendPhoto: async () => "photo",
    ask: async ({ action }) => {
      asked.push(action);
      if (action === "approve") throw new Error("disconnected");
      return action === "read" ? reading : approved;
    },
  });
  await homework.fromCamera(document.createElement("canvas"));
  homework.told(proposal);
  $("homework-approve").click();
  await settled();
  assert.deepEqual(asked, ["read", "approve", "sync"]);
  assert.equal($("board-swap").hidden, false);
  assert.equal(($("homework-photo") as HTMLCanvasElement).width, 0);
  assert.deepEqual(notices, []);
});

// Regression: #602. A reload dropped the student's approved work even though the tutor kept it.
test("only a resumed session restores its approved sheet, with no photo or fresh approval", async () => {
  for (const [resumed, state] of [[false, approved], [true, proposal], [true, approved], [true, "invalid"]] as const) {
    const { homework, $ } = session();
    const asked: string[] = [];
    homework.connect({
      sendPhoto: async () => "unused",
      ask: async ({ action }) => { asked.push(action); return state; },
    }, resumed);
    homework.ready();
    homework.ready();
    await settled();
    assert.deepEqual(asked, resumed ? ["sync"] : []);
    assert.equal($("board-swap").hidden, !(resumed && state === approved));
    assert.equal($("homework-review").hidden, true);
    assert.equal(($("homework-photo") as HTMLCanvasElement).width, 0);
    if (!$("board-swap").hidden) {
      $("board-swap").click();
      assert.match($("homework-big").textContent ?? "", /Tarea de fracciones/);
    }
  }
});

test("a late restoration does not bring the old sheet into a different session", async () => {
  const { homework, $ } = session();
  const reply = Promise.withResolvers<string>();
  homework.connect({ sendPhoto: async () => "unused", ask: () => reply.promise }, true);
  homework.ready();
  homework.reset();
  homework.connect({ sendPhoto: async () => "unused", ask: async () => approved });
  reply.resolve(approved);
  await settled();
  assert.equal($("board-swap").hidden, true);
  assert.equal($("homework-big").childElementCount, 0);
});

test("reconnection checks only the pending reading and waits for the student's approval", async (t) => {
  const { homework, $, document } = session();
  t.after(homework.reset);
  const asked: string[] = [];
  const reply = Promise.withResolvers<string>();
  homework.connect({
    sendPhoto: async () => "photo",
    ask: async ({ action }) => { asked.push(action); return action === "read" ? reading : reply.promise; },
  });
  await homework.syncReading();
  await homework.fromCamera(document.createElement("canvas"));
  const first = homework.syncReading();
  const second = homework.syncReading();
  reply.resolve(proposal);
  await Promise.all([first, second]);
  await homework.syncReading();
  assert.deepEqual(asked, ["read", "sync"]);
  assert.equal($("homework-sheet").hidden, false);
  assert.equal($("board-swap").hidden, true);
});

test("a sheet returned for another revision cannot replace a missing proposal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { homework, $, document, notices } = session();
  homework.connect({
    sendPhoto: async () => "photo",
    ask: async ({ action }) => action === "read" ? reading : JSON.stringify({
      state: "proposed", revision: 1, sheet: { ...SHEET, revision: 1 },
    }),
  });
  await homework.fromCamera(document.createElement("canvas"));
  await homework.syncReading();
  assert.equal($("homework-sheet").hidden, true);
  t.mock.timers.tick(30_000);
  assert.deepEqual(notices, ["homework_unseen"]);
});

// Regression: a photo taken again before the tutor's answer to "read" brought its number was never
// told to the tutor, which went on reading it and answered the next photo that it was busy: the
// screen said it could not look at the homework and went back to the board.
test("a photo taken again before its reading has a number is told to the tutor when the number comes", async () => {
  const { homework, document, $ } = session();
  const asked: unknown[] = [];
  const reading = Promise.withResolvers<string>();
  homework.connect({
    sendPhoto: async () => "photo",
    ask: async (request) => {
      asked.push(request);
      return asked.length === 1 ? reading.promise : JSON.stringify({ state: "discarded", revision: 2 });
    },
  });
  const first = homework.fromCamera(document.createElement("canvas"));
  await settled();
  assert.equal($("homework-review").hidden, false);
  // «Volver a tomar foto» while the tutor has not answered: there is no number to name yet.
  $("homework-retake").click();
  assert.deepEqual(asked, [{ action: "read", stream: "photo", source: "camera" }]);
  assert.equal($("photo-choose").hidden, false);
  reading.resolve(JSON.stringify({ state: "reading", revision: 2 }));
  await first;
  assert.deepEqual(asked, [{ action: "read", stream: "photo", source: "camera" }, { action: "retake", revision: 2 }]);
  // The ways to take a photo stay, and nothing of that reading shows.
  assert.equal($("photo-choose").hidden, false);
  assert.equal($("homework-review").hidden, true);
});

test("a reading given up as its session ended is not told to the next session's tutor", async () => {
  const { homework, document } = session();
  const asked: string[] = [];
  const reading = Promise.withResolvers<string>();
  const room = (name: string) => ({
    sendPhoto: async () => "photo",
    ask: async ({ action }: { action: string }) => {
      asked.push(`${name} ${action}`);
      return name === "first" ? reading.promise : JSON.stringify({ state: "none" });
    },
  });
  homework.connect(room("first"));
  const first = homework.fromCamera(document.createElement("canvas"));
  await settled();
  homework.reset();
  homework.connect(room("second"));
  reading.resolve(JSON.stringify({ state: "reading", revision: 2 }));
  await first;
  assert.deepEqual(asked, ["first read"]);
});

// Regression: «Volver a tomar foto» took a press while «Aprobar contenido» was on its way: the tutor
// kept the approved sheet and the screen went back to the ways to take a photo, with no «Tarea».
test("while the sheet is being approved the photo is not taken again", async () => {
  const { homework, document, $ } = session();
  const asked: string[] = [];
  const approval = Promise.withResolvers<string>();
  homework.connect({
    sendPhoto: async () => "photo",
    ask: async ({ action }) => {
      asked.push(action);
      if (action === "read") return JSON.stringify({ state: "reading", revision: 2 });
      return action === "approve" ? approval.promise : JSON.stringify({ state: "discarded", revision: 2 });
    },
  });
  const retake = $("homework-retake") as HTMLButtonElement, approve = $("homework-approve") as HTMLButtonElement;
  await homework.fromCamera(document.createElement("canvas"));
  homework.told(JSON.stringify({ state: "proposed", revision: 2, sheet: SHEET }));
  assert.deepEqual([retake.disabled, approve.disabled], [false, false]);
  approve.click();
  assert.deepEqual([retake.disabled, approve.disabled], [true, true]);
  // A press that reaches it all the same changes nothing.
  retake.dispatchEvent(new (document.defaultView!.Event)("click"));
  assert.deepEqual(asked, ["read", "approve"]);
  assert.equal($("photo-choose").hidden, true);
  approval.resolve(JSON.stringify({ state: "approved", revision: 2 }));
  await settled();
  assert.equal($("board-swap").hidden, false);
  assert.equal($("homework-review").hidden, true);
  // The next photo's review has both its tabs again.
  homework.open();
  assert.equal(retake.disabled, false);
});

// Regression: two quick taps on «Cámara» among the tools skipped the ways to take a photo. The
// chooser's own camera stands where that tile was, and took the second tap as it showed.
test("the chooser's camera takes no press for a moment after it shows", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let aimed = 0;
  const { homework, $ } = session({ aim: () => { aimed += 1; } });
  homework.connect({ sendPhoto: async () => "photo", ask: async () => JSON.stringify({ state: "none" }) });
  homework.open();
  assert.equal(homework.choosing(), true);
  $("photo-here").click();
  t.mock.timers.tick(599);
  $("photo-here").click();
  assert.equal(aimed, 0);
  assert.equal(homework.choosing(), true);
  t.mock.timers.tick(1);
  $("photo-here").click();
  assert.equal(aimed, 1);
  assert.equal(homework.choosing(), false);
});

test("a state is taken only as the contract has it, and anything else changes nothing", () => {
  const proposed = JSON.stringify({ state: "proposed", revision: 2, sheet: SHEET });
  assert.deepEqual(stateFrom(proposed), { state: "proposed", revision: 2, sheet: SHEET });
  assert.deepEqual(stateFrom('{"state":"reading","revision":2}'), { state: "reading", revision: 2 });
  assert.deepEqual(stateFrom('{"state":"failed","reason":"unreadable","revision":2}'), { state: "failed", reason: "unreadable", revision: 2 });
  assert.deepEqual(stateFrom('{"state":"approved","revision":2}'), { state: "approved", revision: 2 });
  for (const text of [
    "",
    "not json",
    "[]",
    '{"state":"reading"}',
    '{"state":"reading","revision":0}',
    '{"state":"reading","revision":2.5}',
    '{"state":"failed","reason":"broken"}',
    '{"state":"none","extra":1}',
    // A sheet of another reading than the state's.
    JSON.stringify({ state: "proposed", revision: 3, sheet: SHEET }),
    // Markup where a field is text, or a field the contract has not.
    JSON.stringify({ state: "proposed", revision: 2, sheet: { ...SHEET, html: "<b>1</b>" } }),
    // An exercise that could not be read carries no text: nothing is guessed in its place.
    JSON.stringify({ state: "proposed", revision: 2, sheet: { ...SHEET, items: [{ label: "1", read: "illegible", text: "1 + 1" }] } }),
    // Two exercises with one label, a label longer than the page's, a line break in the text.
    JSON.stringify({ state: "proposed", revision: 2, sheet: { ...SHEET, items: [SHEET.items[0], SHEET.items[0]] } }),
    JSON.stringify({ state: "proposed", revision: 2, sheet: { ...SHEET, items: [{ ...SHEET.items[0], label: "1234" }] } }),
    JSON.stringify({ state: "proposed", revision: 2, sheet: { ...SHEET, items: [{ ...SHEET.items[0], text: "1/2\n+ 1/4" }] } }),
    // More than a sheet holds.
    JSON.stringify({ state: "proposed", revision: 2, sheet: { ...SHEET, items: Array.from({ length: 13 }, (_, i) => ({ label: String(i + 1), read: "illegible" })) } }),
    "x".repeat(20_000),
  ]) {
    assert.equal(stateFrom(text), null, text.slice(0, 80));
  }
  assert.equal(stateFrom({ state: "none" }), null, "a state comes as the text it travels as");
  assert.equal(isSheet(SHEET), true);
});

test("the sheet is drawn as text: its heading, each exercise with its label, a fraction stacked, and what may be wrong or could not be read", () => {
  const { document } = new Window();
  const into = document.createElement("article");
  drawSheet(into as unknown as HTMLElement, SHEET as never, say);
  assert.equal(into.querySelector("h3.homework-title")?.textContent, "Tarea de fracciones");
  const rows = [...into.querySelectorAll("li.homework-item")];
  assert.deepEqual(rows.map((row) => row.getAttribute("data-read")), ["clear", "unsure", "illegible"]);
  assert.deepEqual(rows.map((row) => row.querySelector(".homework-label")?.textContent), ["1", "2", "3"]);
  // «1/2 + 1/4 =»: two fractions stacked, each read out as written, and a box for the answer.
  const fractions = [...rows[0].querySelectorAll(".homework-fraction")];
  assert.deepEqual(fractions.map((one) => [one.querySelector(".homework-num")?.textContent, one.querySelector(".homework-den")?.textContent]), [["1", "2"], ["1", "4"]]);
  assert.deepEqual(fractions.map((one) => one.getAttribute("aria-label")), ["1/2", "1/4"]);
  assert.ok(rows[0].querySelector(".homework-answer"));
  assert.equal(rows[1].querySelector(".homework-unsure")?.textContent, "¿Dice esto?");
  assert.equal(rows[1].querySelector(".homework-answer"), null, "no box where code cannot check an answer");
  assert.equal(rows[2].querySelector(".homework-illegible")?.textContent, "No pude leer esta parte.");
  assert.equal(rows[2].querySelector(".homework-text"), null);
  assert.equal(into.querySelector(".homework-more")?.textContent, "Hay más ejercicios en la hoja: tómales otra foto.");
});

test("what a photo says is never markup: a tag in it stays its letters", () => {
  const { document } = new Window();
  const into = document.createElement("article");
  const sheet = { ...SHEET, title: "<img src=x onerror=alert(1)>", items: [{ label: "1", read: "clear", text: "<script>x()</script> & 3/4 <b>" }] };
  assert.equal(isSheet(sheet), true, "the contract takes any printable text: the screen keeps it text");
  drawSheet(into as unknown as HTMLElement, sheet as never, say);
  assert.equal(into.querySelectorAll("img, script, b").length, 0);
  assert.equal(into.querySelector(".homework-title")?.textContent, "<img src=x onerror=alert(1)>");
  assert.match(into.querySelector(".homework-text")?.textContent ?? "", /^<script>x\(\)<\/script> & 34 <b>$/);
});
