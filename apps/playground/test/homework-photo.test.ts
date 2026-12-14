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
