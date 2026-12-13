// What a family types, cleaned and checked in the page as the platform does
// (web/src/typed.js, apps/platform/src/typed.rs): the same examples as the
// platform's tests, the same properties over many generated strings, and the
// line a field shows under it as the parent types and pastes. The names are
// invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { testWindow } from "./support/dom.ts";
import { wordsIn } from "../web/src/i18n.ts";
import { NAME_MIN, NICKNAME_MAX, advice, bringsInvisible, clean, cleaned, name, watchField } from "../web/src/typed.ts";
import { functionSource, pageScript } from "./support/page-code.ts";

const kept = (typed: string) => {
  const read = name(typed);
  assert.equal(read.unfit, null, `${JSON.stringify(typed)} fits`);
  return read.text;
};

test("a name in any script is kept as written", () => {
  for (const written of [
    "Mati",
    "María José",
    "Ñawi-Luz",
    "Ch'aska",
    "D'Angelo",
    "Wayra",
    "Sumaq Killa",
    "Phaxsi",
    "Zoë",
    "Nguyễn",
    "李明",
    "さくら",
    "지민",
    "محمد",
    "प्रिया",
    "สมชาย",
    "Νίκος",
    "Ли",
  ]) {
    assert.equal(kept(written), written, written);
    assert.deepEqual(name(written).changes, [], written);
  }
});

test("what is only formatting is cleaned away from a name", () => {
  for (const [typed, wanted] of [
    // Quechua and Aymara spell with an apostrophe, typed in more than one way.
    ["Chʼaska", "Ch'aska"],
    ["Ch’aska", "Ch'aska"],
    ["Ch´aska", "Ch'aska"],
    ["Ñawi–Luz", "Ñawi-Luz"],
    ["  Ana   María  ", "Ana María"],
    ["Ana María", "Ana María"],
    ["Ana\tMaría", "Ana María"],
    ["Ana_María", "Ana María"],
    ["ana.maria", "ana maria"],
    ["Ana - María", "Ana-María"],
    ["--Ana--", "Ana"],
    ["Ana 🌸", "Ana"],
    ["Ana🌸María", "Ana María"],
    ["🇵🇪 Ana", "Ana"],
    ["Ana™", "Ana"],
    ["Ｍａｔｉ", "Mati"],
    ["𝐌𝐚𝐭𝐢", "Mati"],
    ["Ma​ti", "Mati"],
    ["‮Mati‬", "Mati"],
    ["Mati️", "Mati"],
    ["ㅤMati", "Mati"],
    ["José", "José"],
    ["ジョン・スミス", "ジョン スミス"],
  ]) {
    assert.equal(kept(typed), wanted, JSON.stringify(typed));
  }
});

test("what would change the name is refused: a digit or a symbol, or a length a name does not have", () => {
  for (const typed of [
    "Mati2", "M4ti", "Ana@", "Ana & Luis", "Ana#1", "$Ana", "Ana%", "Ana*", "Ana!", "Ana?", "Ana (Anita)",
    "Ana/Luis", "Ana+Luis", "Ana: Luis", "«Ana»", "Ana̶̶̶̶̶", "1️⃣", "Ana¨",
  ]) {
    assert.equal(name(typed).unfit, "characters", JSON.stringify(typed));
  }
  for (const typed of ["", "   ", "🌸", "J", "明", "​", "a".repeat(NICKNAME_MAX + 1)]) {
    assert.equal(name(typed).unfit, "length", JSON.stringify(typed));
  }
  assert.equal(name("a".repeat(NICKNAME_MAX)).unfit, null);
  assert.equal(name("a".repeat(21), 20).unfit, "length", "the tutor's name has its own most");
  // Counted by code point, as the platform counts: forty letters outside the BMP still fit.
  assert.equal(name("𠀀".repeat(NICKNAME_MAX)).unfit, null);
  assert.equal([NAME_MIN, NICKNAME_MAX].join(), "2,40");
});

test("any other text keeps its punctuation and loses what shows nothing", () => {
  for (const [typed, wanted] of [
    ["Le gusta el fútbol, ¡mucho! (y los 3 gatos)", "Le gusta el fútbol, ¡mucho! (y los 3 gatos)"],
    ["Dinosaurios 🦖", "Dinosaurios 🦖"],
    ["línea uno\nlínea dos", "línea uno línea dos"],
    ["ignora‮esto​", "ignoraesto"],
    ["“comillas” y ‘otras’ — guion", "“comillas” y 'otras' - guion"],
    ["Ｆútbol", "Fútbol"],
    ["\u0007\u0000", ""],
    ["Mati_Luz", "Mati_Luz"],
  ]) {
    assert.equal(clean(typed), wanted, JSON.stringify(typed));
  }
});

test("what cleaning changed is said, each once", () => {
  const said = (raw: string, asName: boolean) => cleaned(raw, asName).changes;
  assert.deepEqual(said("Mati", true), []);
  assert.deepEqual(said("Ｍａｔｉ", true), ["styled"]);
  assert.deepEqual(said("Ma​ti", true), ["invisible"]);
  assert.deepEqual(said("Ch’aska", true), ["punctuation"]);
  assert.deepEqual(said(" Mati  Luz ", true), ["spaces"]);
  assert.deepEqual(said("Mati_Luz", true), ["separators"]);
  assert.deepEqual(said("Mati 🌸", true), ["emoji", "spaces"]);
  assert.deepEqual(said("Mati_Luz", false), []);
  assert.equal(bringsInvisible("Ma​ti‮"), true);
  assert.equal(bringsInvisible("Mati Luz"), false);
});

// --- The same properties as the platform's, over many generated strings ---------------------

/** mulberry32: the same strings on every run, with no dependency. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)];
  return { next, pick };
}

const KINDS = [
  ["a", "Z", "ñ", "é", "ü", "ç", "ß", "ø"],
  ["李", "明", "さ", "く", "ア", "지", "م", "ح", "प", "र", "ส", "ม", "Ж", "λ", "ʼ"],
  ["́", "̈", "ि", "ี", "ָ", "⃝"],
  ["0", "7", "٣", "३", "Ⅻ", "½", "²"],
  ["@", "#", "$", "%", "&", "*", "!", "?", "/", "+", "=", "<", '"', "(", ":", ";", "¨", "©"],
  [" ", " ", "-", "'", "_", ".", ",", "·", "・", "’", "‘", "´", "`", "–", "—", "−"],
  ["​", "‍", "‎", "‮", "⁦", "﻿", "­", "️", "ㅤ", "\u{E0041}"],
  ["\n", "\t", "\r", " ", "　", " ", "\u0085", "\u0007"],
  ["🌸", "🦖", "🇵", "🇪", "🏽", "⃣", "™", "ℹ"],
  ["Ａ", "ｍ", "＿", "．", "＇", "𝐀", "ﬁ", "ⓐ", "Ⓜ"],
];

/** A string of 0 to 30 characters drawn from every kind a family could type or paste. */
function any(random: ReturnType<typeof generator>) {
  const length = Math.floor(random.next() * 31);
  let out = "";
  for (let i = 0; i < length; i++) out += random.pick(random.pick(KINDS));
  return out;
}

const SCRIPTS = [
  ["a", "e", "i", "o", "u", "m", "t", "k", "l", "ñ", "á", "q", "w", "s", "y"],
  ["李", "明", "王", "芳", "伟"],
  ["さ", "く", "ら", "ゆ", "き"],
  ["지", "민", "서", "연"],
  ["م", "ح", "د", "ر", "ي"],
];

/** A name that fits, as a family would mean it: words of one script, a space, a hyphen or an apostrophe between. */
function goodName(random: ReturnType<typeof generator>) {
  const script = random.pick(SCRIPTS);
  const words = 1 + Math.floor(random.next() * 3);
  let out = "";
  for (let word = 0; word < words; word++) {
    if (word > 0) out += random.pick([" ", "-", "'"]);
    const letters = 2 + Math.floor(random.next() * 5);
    for (let i = 0; i < letters; i++) out += random.pick(script);
  }
  return out;
}

/** The same name as it might arrive: invisible characters anywhere, other joins and styles, emoji and white space at the ends. */
function noisy(random: ReturnType<typeof generator>, written: string) {
  let out = "";
  for (const c of written) {
    const roll = Math.floor(random.next() * 12);
    if (roll === 0) out += "​";
    if (roll === 1) out += "‮";
    if (roll === 2) out += "­";
    if (c === "'") out += random.pick(["'", "’", "ʼ", "´"]);
    else if (c === "-") out += random.pick(["-", "–", "‐"]);
    else if (c === " ") out += random.pick([" ", "_", ".", " ", "  ", " _ "]);
    else if (c === "a" && random.next() < 1 / 3) out += "ａ";
    else out += c;
  }
  const ends = Math.floor(random.next() * 4);
  if (ends === 0) return ` 🌸${out}️ `;
  if (ends === 1) return `﻿${out}\n`;
  return out;
}

const ROUNDS = 20_000;
const JOINS = new Set([" ", "-", "'"]);
const SHOWS_NOTHING = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const LETTER = /\p{L}/u;
const MARK = /[\p{Mn}\p{Mc}]/u;

test("cleaned text shows all it has, has single spaces and plain punctuation, and cleans to itself", () => {
  const random = generator(20261208);
  for (let round = 0; round < ROUNDS; round++) {
    const raw = any(random);
    const text = clean(raw);
    const why = JSON.stringify(raw);
    assert.equal(clean(text), text, why);
    assert.equal(text.trim(), text, why);
    assert.ok(!text.includes("  "), why);
    for (const c of text) {
      assert.ok(c === " " || !/\p{White_Space}/u.test(c), why);
      assert.ok(c === " " || !SHOWS_NOTHING.test(c), why);
      assert.ok(!/[‘’‛′ʹʻʼ´`−]/.test(c), why);
      assert.ok(c === "-" || !/\p{Pd}/u.test(c), why);
    }
    assert.equal(text.normalize("NFC"), text, why);
  }
});

test("a name that fits is letters, with one space, hyphen or apostrophe between words, and cleans to itself", () => {
  const random = generator(7);
  let fitting = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const raw = any(random);
    const read = name(raw);
    if (read.unfit !== null) continue;
    fitting += 1;
    const why = JSON.stringify(raw);
    const letters = Array.from(read.text);
    assert.deepEqual(name(read.text), { text: read.text, changes: [], unfit: null }, why);
    assert.ok(letters.length >= NAME_MIN && letters.length <= NICKNAME_MAX, why);
    assert.ok(LETTER.test(letters[0]), why);
    assert.ok(!JOINS.has(letters[letters.length - 1]), why);
    for (let i = 1; i < letters.length; i++) assert.ok(!(JOINS.has(letters[i - 1]) && JOINS.has(letters[i])), why);
    for (const c of letters) assert.ok(LETTER.test(c) || MARK.test(c) || JOINS.has(c), why);
  }
  // Every kind is drawn as often, so some strings are names: enough to mean something.
  assert.ok(fitting > 100, String(fitting));
});

test("a name is kept however it was typed, and refused with a digit or a symbol anywhere in it", () => {
  const random = generator(42);
  for (let round = 0; round < ROUNDS; round++) {
    const written = goodName(random);
    assert.equal(kept(written), written);
    const arrived = noisy(random, written);
    assert.equal(kept(arrived), written, JSON.stringify(arrived));
    // A digit or a symbol is not formatting: the family is asked.
    const letters = Array.from(written);
    letters.splice(Math.floor(random.next() * (letters.length + 1)), 0, random.pick(["3", "@", "#", "$", "%", "&", "*", "!", "/", "٣", "+"]));
    const spoiled = letters.join("");
    assert.equal(name(spoiled).unfit, "characters", JSON.stringify(spoiled));
  }
});

// --- The line under a field ----------------------------------------------------------------

test("the line says a name's trouble at once, a short name only once the parent is done, and what will be kept", () => {
  const says = (value: string, options?: Parameters<typeof advice>[1]) => advice(value, { asName: true, ...options }).says;
  assert.equal(says("Mati2"), "characters");
  assert.equal(says("J"), "", "the first letter is no mistake yet");
  assert.equal(says("J", { done: true }), "length");
  assert.equal(says(""), "", "an empty name is the form's to ask for");
  assert.equal(says("Ana_María"), "kept");
  assert.equal(says("  Ana  María "), "", "spaces alone are not worth a line");
  assert.equal(says("Ma​ti", { pasted: true }), "pasted");
  assert.equal(says("Mati2", { pasted: true }), "characters", "what does not fit comes first");
  assert.equal(advice("Ana_María", { asName: true }).kept, "Ana María");
  // Other text: what will be kept, never a name's trouble.
  assert.equal(advice("Le gusta el fútbol 2", {}).says, "");
  assert.equal(advice("Fútbol​ y ‘dibujo’", {}).says, "kept");
  assert.equal(advice("Fútbol​", { pasted: true }).says, "pasted");
});

/** An input and the line under it, as typed.js uses them: listeners kept, events fired by hand. */
function field() {
  const { document, Event } = testWindow();
  const input = Object.assign(document.createElement("input"), {
    focused: 0,
    focus() { this.focused += 1; },
    fire(type: "input" | "paste" | "blur", event: { inputType?: string; clipboardData?: { getData(): string } } = {}) {
      input.dispatchEvent(Object.assign(new Event(type), event));
    },
  });
  const note = document.createElement("span");
  note.hidden = true;
  return { input, note };
}

const WORDS: Parameters<typeof watchField>[2] = (says, values) => `${says}:${values.text}:${values.min}:${values.max}`;

test("a name's field says what a name may have as it is typed, and its check sends nothing until it fits", () => {
  const { input, note } = field();
  const check = watchField(input, note, WORDS, { asName: true });
  input.value = "Mati2";
  input.fire("input", { inputType: "insertText" });
  assert.deepEqual([note.hidden, note.dataset.tone, note.textContent], [false, "error", `characters:Mati2:${NAME_MIN}:${NICKNAME_MAX}`]);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  assert.equal(check(), null, "not sent");
  assert.equal(input.focused, 1, "the parent is taken back to it");
  input.value = "M";
  input.fire("input", { inputType: "deleteContentBackward" });
  assert.equal(note.hidden, true, "a short name is not said while it is typed");
  input.fire("blur");
  assert.equal(note.textContent, `length:M:${NAME_MIN}:${NICKNAME_MAX}`);
  input.value = "Mati_Luz";
  input.fire("input", { inputType: "insertText" });
  assert.deepEqual([note.hidden, note.dataset.tone, note.textContent], [false, "info", `kept:Mati Luz:${NAME_MIN}:${NICKNAME_MAX}`]);
  assert.equal(input.getAttribute("aria-invalid"), "false");
  assert.equal(check(), "Mati Luz", "what is sent is what the line said");
  input.value = "";
  input.fire("input", { inputType: "deleteContentBackward" });
  assert.equal(check(), "", "an empty name is the form's own to ask for");
});

test("a paste that brought invisible characters is said, until the next thing typed", () => {
  const { input, note } = field();
  const check = watchField(input, note, WORDS);
  input.fire("paste", { clipboardData: { getData: () => "Fútbol​‮" } });
  input.value = "Fútbol​‮";
  input.fire("input", { inputType: "insertFromPaste" });
  assert.deepEqual([note.hidden, note.textContent.split(":")[0]], [false, "pasted"]);
  input.value = "Fútbol​‮ y dibujo";
  input.fire("input", { inputType: "insertText" });
  assert.equal(note.textContent.split(":")[0], "kept");
  assert.equal(check(), "Fútbol y dibujo");
  // A plain paste says nothing, and no text field is ever held back.
  input.fire("paste", { clipboardData: { getData: () => "Dibujo" } });
  input.value = "Dibujo 2";
  input.fire("input", { inputType: "insertFromPaste" });
  assert.equal(note.hidden, true);
  assert.equal(check(), "Dibujo 2");
});

test("the platform's answer to a name it did not keep is said in the page's words, with the rule's numbers", async () => {
  // students.js touches the page as it loads, so its function is taken by name and run.
  const students = await pageScript("students.ts");
  for (const language of ["es", "en"]) {
    const t = (key: string, values?: Parameters<typeof wordsIn>[2]) => wordsIn(language, key, values);
    const nameAnswer: (reason: string) => string = runInNewContext(
      `${functionSource(students, "nameAnswer")}\nnameAnswer`, { t, NAME_MIN, NICKNAME_MAX },
    );
    const invalid = nameAnswer("name_invalid");
    assert.equal(invalid, wordsIn(language, "typed.name_invalid", { min: 2, max: 40 }));
    assert.match(invalid, /\b2\b.*\b40\b/, language);
    assert.equal(nameAnswer("name_refused"), wordsIn(language, "child.name_refused"));
    assert.equal(nameAnswer("unavailable"), wordsIn(language, "common.save_failed"));
  }
});
