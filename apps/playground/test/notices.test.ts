// Standing notices of a first meeting, behind the (i) of Aule's card (contracts/notice,
// web/src/notices.ts, FIGMA.md D82 and D83): the tutor's message, who is heard, the two places,
// and which of the tutor's lines stay out of the conversation; then the (i) itself
// (web/src/card-info.ts) on the session's own markup in a page of happy-dom, and what it writes
// in bold (web/src/emphasis.ts). The page with them in a browser is browser/notices.spec.ts.
// Every line here is invented.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { testWindow } from "./support/dom.ts";
import { setupCardInfo } from "../web/src/card-info.ts";
import { inBold, pieces } from "../web/src/emphasis.ts";
import { words } from "../web/src/first-steps.ts";
import { PLACES, TOPIC, cardNotices, hearNotices, noticeOf } from "../web/src/notices.ts";

const contract = new URL("../../../contracts/notice/", import.meta.url);
const schema = JSON.parse(readFileSync(new URL("notice.v1.schema.json", contract), "utf8"));
const examples = readdirSync(new URL("examples/", contract)).map((file) =>
  JSON.parse(readFileSync(new URL(`examples/${file}`, contract), "utf8")),
);
const TUTOR = "agent-AJ_tutor";
const HELLO = "Synthetic greeting.";
const WHO = "Invented notice: I am an artificial intelligence. Your family gets a summary.";
const MAY = "Made-up notice: you can pass, ask me to repeat or stop.";

// --- the message --------------------------------------------------------------------------

test("the page reads the contract's message: the notice's words and nothing else", () => {
  assert.ok(examples.length > 0);
  for (const example of examples) assert.equal(noticeOf(example), example.text);
  // The page's own reading is the contract's: the same field, the same limits.
  assert.deepEqual(schema.required, ["text"]);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties), ["text"]);
  const longest: number = schema.properties.text.maxLength;
  assert.equal(noticeOf({ text: "x".repeat(longest) }), "x".repeat(longest));
  const nothing = [
    null, undefined, "", WHO, 7, true, [], [{ text: WHO }], {}, { text: "" }, { text: "   " }, { text: 7 },
    { text: "x".repeat(longest + 1) }, { text: WHO, html: "<b>Synthetic</b>" }, { text: WHO, said: "tres cuartos" },
  ];
  for (const one of nothing) assert.equal(noticeOf(one), null, JSON.stringify(one));
});

test("the topic is the one the tutor sends on, as the contract names it", async () => {
  assert.equal(TOPIC, "aule.notice");
  // apps/agent notice.py TOPIC, and the contract's own page.
  const agent = await readFile(new URL("../../agent/src/aule_agent/notice.py", import.meta.url), "utf8");
  assert.equal(agent.match(/^TOPIC = "([^"]+)"$/m)?.[1], TOPIC);
  const readme = await readFile(new URL("README.md", new URL("../", contract)), "utf8");
  assert.ok(readme.includes(`\`${TOPIC}\``));
});

// --- who is heard ---------------------------------------------------------------------------

type Handler = (reader: { readAll(): Promise<string> }, participant?: { identity: string }) => Promise<void>;

/** A room whose one topic handler can be sent messages; `heard` keeps the notices the page was told of. */
function room(tutor = (identity: string): boolean => identity === TUTOR) {
  const handlers: Record<string, Handler> = {};
  const receiver: Parameters<typeof hearNotices>[0] = {
    registerTextStreamHandler(topic, handler) {
      handlers[topic] = handler as Handler;
    },
  };
  const heard: string[] = [];
  hearNotices(receiver, tutor, (text) => {
    heard.push(text);
  });
  return {
    heard,
    topics: Object.keys(handlers),
    /** One message on the topic: `text` as it arrives, from `identity`, or from nobody. */
    send: (text: string, identity: string | null = TUTOR) =>
      handlers[TOPIC]({ readAll: async () => text }, identity === null ? undefined : { identity }),
  };
}

test("only the tutor's notices are heard, and what the page cannot read is skipped", async () => {
  const session = room();
  assert.deepEqual(session.topics, [TOPIC]);
  for (const identity of ["child-7", "operator-x", "agent-other", "", null]) {
    await session.send(JSON.stringify({ text: WHO }), identity);
  }
  for (const broken of ["", "not json", "[]", JSON.stringify({ text: "" }), JSON.stringify({ text: WHO, more: 1 })]) {
    await session.send(broken);
  }
  assert.deepEqual(session.heard, []);
  await session.send(JSON.stringify({ text: WHO }));
  await session.send(JSON.stringify({ text: MAY }));
  assert.deepEqual(session.heard, [WHO, MAY]);
  // A tutor that left while the message was read is not heard either.
  let here = true;
  const leaving = room((identity) => here && identity === TUTOR);
  const sent = leaving.send(JSON.stringify({ text: WHO }));
  here = false;
  await sent;
  assert.deepEqual(leaving.heard, []);
});

// --- the card's places ------------------------------------------------------------------------

test("there are two places behind the card's (i): notices take them as they come, never the same one twice", () => {
  const card = cardNotices();
  assert.equal(PLACES, 2);
  assert.deepEqual(card.shown(), []);
  assert.equal(card.told(WHO), true);
  assert.deepEqual(card.shown(), [WHO]);
  // Said again after it was cut off: it is there already, and nothing there changes.
  assert.equal(card.told(WHO), false);
  assert.equal(card.told(MAY), true);
  assert.deepEqual(card.shown(), [WHO, MAY]);
  // A third has no place there: it is a line of the conversation, as every line was.
  const third = "Another invented notice.";
  assert.equal(card.told(third), false);
  assert.deepEqual(card.shown(), [WHO, MAY]);
  assert.equal(card.saying(third), false);
  // A new session starts with the card's own introduction.
  card.clear();
  assert.deepEqual(card.shown(), []);
  assert.equal(card.saying(WHO), false);
});

test("a notice the (i)'s panel cannot hold is left to the conversation, and is asked about with those before it", () => {
  const card = cardNotices();
  const asked: (readonly string[])[] = [];
  const holds = (fits: boolean) => (lines: readonly string[]) => {
    asked.push(lines);
    return fits;
  };
  // A short phone with no room for it: the card keeps its own introduction, and the line is conversation.
  assert.equal(card.told(WHO, holds(false)), false);
  assert.deepEqual(card.shown(), []);
  assert.equal(card.saying(WHO), false);
  assert.equal(card.told(WHO, holds(true)), true);
  assert.equal(card.told(MAY, holds(false)), false);
  assert.deepEqual(card.shown(), [WHO]);
  assert.equal(card.saying(MAY), false);
  // One that is there already is not measured again, and still stays out of the conversation.
  assert.equal(card.told(WHO, holds(false)), false);
  assert.equal(card.saying(WHO), true);
  assert.deepEqual(asked, [[WHO], [WHO], [WHO, MAY]]);
});

// --- what stays out of the conversation -----------------------------------------------------

test("the line that says a notice stays out of the conversation as it comes, and no other line does", () => {
  const card = cardNotices();
  // Until the tutor says which line is a notice, every line is conversation.
  assert.equal(card.saying(WHO), false);
  card.told(WHO);
  // The voice's words come in pieces, and one sentence can come against the next.
  const pieces = ["Invented", "Invented notice: I am an", WHO.replace(". Your", ".Your"), WHO, `  ${WHO.toUpperCase()} `];
  for (const sofar of pieces) assert.equal(card.saying(sofar), true, sofar);
  for (const other of ["", "   ", "…", HELLO, "Invented notice: I am a robot", `${WHO} And more.`]) {
    assert.equal(card.saying(other), false, other);
  }
  // Once it has been said, the same words later are conversation again; the notice stays behind the (i).
  card.said(WHO);
  assert.equal(card.saying(WHO), false);
  assert.deepEqual(card.shown(), [WHO]);
});

test("a notice cut off and said again stays out both times, and a line's end takes no other notice with it", () => {
  const card = cardNotices();
  card.told(WHO);
  assert.equal(card.saying("Invented notice: I am"), true);
  card.said("Invented notice: I am");
  assert.equal(card.saying("Invented notice: I am"), false);
  card.told(WHO);
  assert.equal(card.saying(WHO), true);
  // The next notice may be told of before the line before it is over.
  card.told(MAY);
  card.said(WHO);
  assert.equal(card.saying(MAY), true);
  // Another line's end changes nothing, and neither does a line with no words.
  card.said(HELLO);
  card.said("");
  assert.equal(card.saying(MAY), true);
  card.said(MAY);
  assert.equal(card.saying(MAY), false);
});

// --- what is written in bold ------------------------------------------------------------------

const plain = (text: string) => ({ text, strong: false });
const bold = (text: string) => ({ text, strong: true });

test("words between quotation marks are in bold without the marks, and so is the phrase asked for", () => {
  assert.deepEqual(pieces("Invented: say «one made-up word» or «another»."), [
    plain("Invented: say "), bold("one made-up word"), plain(" or "), bold("another"), plain("."),
  ]);
  // English writes them “so”.
  assert.deepEqual(pieces("Invented: say “made up”."), [plain("Invented: say "), bold("made up"), plain(".")]);
  // The phrase that says what Aule is, whatever its capitals and the space between its words; the line's own are kept.
  assert.deepEqual(pieces("I am an Artificial\u00a0 Intelligence, a synthetic one.", "artificial intelligence"), [
    plain("I am an "), bold("Artificial\u00a0 Intelligence"), plain(", a synthetic one."),
  ]);
  assert.deepEqual(pieces("«Synthetic» first, an invented phrase last", "invented phrase"), [
    bold("Synthetic"), plain(" first, an "), bold("invented phrase"), plain(" last"),
  ]);
  // A phrase is words, never a pattern; and with none, or one the line does not have, nothing is in bold.
  assert.deepEqual(pieces("a.b (c) a+b", "a.b (c)"), [bold("a.b (c)"), plain(" a+b")]);
  assert.deepEqual(pieces("axb", "a.b"), [plain("axb")]);
  for (const phrase of ["", "   ", "absent words"]) assert.deepEqual(pieces("Invented line.", phrase), [plain("Invented line.")]);
  // A mark with no partner, and marks around nothing, are the line's own text.
  for (const odd of ["Synthetic « alone", "alone » here", "«» and “”", "mixed «marks”"]) assert.deepEqual(pieces(odd), [plain(odd)]);
  assert.deepEqual(pieces(""), []);
});

test("the hints that name a button keep their bold: each language's own marks, and nothing else", () => {
  // app.ts `microphoneHint` writes these with the same pieces, after it takes its [icon] out.
  const hints = ["mic_intro", "mic_intro_safari", "mic_safari_menu", "mic_safari_menu_touch", "mic_site_allow", "mic_blocked_help"];
  for (const [language, marks] of [["es", /«([^»]+)»/g], ["en", /“([^”]+)”/g]] as const) {
    for (const key of hints) {
      const line = words(key, language);
      const named = Array.from(line.matchAll(marks), ([, label]) => label);
      const found = pieces(line);
      assert.deepEqual(found.filter((piece) => piece.strong).map((piece) => piece.text), named, `${language} ${key}`);
      // Nothing of the line is lost but the marks.
      assert.equal(found.map((piece) => piece.text).join(""), line.replace(/[«»“”]/g, ""), `${language} ${key}`);
    }
    assert.deepEqual(pieces(words("mic_site_allow", language)).filter((piece) => piece.strong).length, 2);
  }
});

test("a line is written as text and <strong>, and no markup is read from it", () => {
  const { document } = testWindow();
  const line = document.createElement("p");
  line.append(...inBold(document, 'Invented <b>markup</b> <img src="x"> and «a <i>made-up</i> word».', "invented"));
  assert.equal(line.textContent, 'Invented <b>markup</b> <img src="x"> and a <i>made-up</i> word.');
  assert.deepEqual(Array.from(line.querySelectorAll("*"), (node) => node.tagName), ["STRONG", "STRONG"]);
  assert.deepEqual(Array.from(line.querySelectorAll("strong"), (node) => node.textContent), ["Invented", "a <i>made-up</i> word"]);
});

// --- the card's (i) ---------------------------------------------------------------------------

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const markup = html.slice(html.indexOf('<section class="screen" data-screen="session"'), html.indexOf('data-screen="session-end"'));
const OWN = ["Invented introduction: I am an artificial intelligence.", "Made-up line for the family."];
const SAY = "Made-up notice: you can say «one made-up word» or «another».";

/** The session's screen with the card's (i) wired, and a mouse, a finger and a keyboard for it. */
function card(language = "es") {
  const window = testWindow();
  const { document } = window;
  document.body.innerHTML = `${markup}></section>`;
  const $ = (id: string) => {
    const found = document.getElementById(id);
    assert.ok(found, id);
    return found;
  };
  const state = { language };
  const info = setupCardInfo($, () => state.language);
  const button = $("card-info"), panel = $("card-info-panel"), box = $("card-info-words");
  /** A pointer's event on `on`: a mouse's unless told, coming from or going to `other`. */
  const pointer = (type: string, on: Element, pointerType = "mouse", other: Element | null = null) =>
    on.dispatchEvent(new window.PointerEvent(type, { bubbles: !/enter|leave/.test(type), pointerType, relatedTarget: other }));
  const key = (name: string) => button.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true }));
  /** Whether the words show: the panel and what the button says of it agree. */
  const open = () => {
    assert.equal(button.getAttribute("aria-expanded"), String(!panel.hidden));
    return !panel.hidden;
  };
  const lines = () => Array.from(box.children, (line) => line.textContent);
  const strong = () => Array.from(box.querySelectorAll("strong"), (word) => word.textContent);
  return { window, document, $, state, info, button, panel, box, pointer, key, open, lines, strong };
}

test("the card's (i) is there only while there are words behind it, a paragraph each, and they show only when asked for", () => {
  const { $, info, button, panel, box, open, lines } = card();
  const around = $("avatar-card");
  // A session's screen starts with none: a hidden button, an empty panel, and the card as it was.
  assert.equal(button.hidden, true);
  assert.equal(open(), false);
  assert.equal(box.childNodes.length, 0);
  assert.equal(around.hasAttribute("data-info"), false);
  info.show(OWN);
  assert.equal(button.hidden, false);
  assert.equal(around.getAttribute("data-info"), "", "the style sheet gives the (i) its column");
  assert.deepEqual(lines(), OWN);
  assert.deepEqual(Array.from(box.children, (line) => line.tagName), ["P", "P"]);
  assert.equal(open(), false, "having words does not show them");
  // No paragraph of the card holds them: they are in the panel, which is outside the card.
  assert.equal(around.contains(panel), false);
  assert.equal(around.nextElementSibling, panel);
  assert.equal($("session-intro").textContent, "");
  // The notices take their place, and with none there is no (i) again.
  info.show([SAY]);
  assert.deepEqual(lines(), ["Made-up notice: you can say one made-up word or another."]);
  info.show([]);
  assert.equal(button.hidden, true);
  assert.equal(around.hasAttribute("data-info"), false);
  assert.equal(box.childNodes.length, 0);
});

test("behind the (i), the words a line names and the phrase that says what Aule is are in bold, in the session's language", () => {
  const spanish = card();
  spanish.info.show(["Aviso inventado: soy una Inteligencia Artificial.", "Aviso inventado: puedes decir «una palabra inventada»."]);
  assert.deepEqual(spanish.strong(), ["Inteligencia Artificial", "una palabra inventada"]);
  assert.deepEqual(spanish.lines(), ["Aviso inventado: soy una Inteligencia Artificial.", "Aviso inventado: puedes decir una palabra inventada."]);
  // English has its own phrase and its own marks; Spanish's phrase is not looked for.
  const english = card("en");
  english.info.show([...OWN, "Invented: say “made up”, not inteligencia artificial."]);
  assert.deepEqual(english.strong(), ["artificial intelligence", "made up"]);
  // The card's own introduction has the phrase in each language: it is written in bold too.
  for (const language of ["es", "en"]) {
    const own = card(language);
    own.info.show([words("intro_line", language), words("intro_parent", language)]);
    assert.deepEqual(own.strong(), [words("intro_ai", language)], language);
  }
  // No markup is read from a line.
  spanish.info.show(['Sintético <b>marcado</b> <img src="x">']);
  assert.equal(spanish.box.querySelector("b, img"), null);
  assert.deepEqual(spanish.lines(), ['Sintético <b>marcado</b> <img src="x">']);
});

test("a mouse on the (i) shows its words, which stay while it is on them and go when it leaves", () => {
  const { $, info, button, panel, box, pointer, open } = card();
  info.show(OWN);
  pointer("pointerenter", button);
  assert.equal(open(), true);
  // Down onto the words: it left the button for the panel, and has not left them.
  pointer("pointerleave", button, "mouse", box);
  pointer("pointerenter", panel, "mouse", button);
  assert.equal(open(), true);
  pointer("pointerleave", panel, "mouse", button);
  assert.equal(open(), true, "back on the (i)");
  pointer("pointerleave", button, "mouse", $("whiteboard"));
  assert.equal(open(), false);
  // A click while the mouse holds the words open leaves them so: only its leaving puts them away.
  pointer("pointerenter", button);
  button.click();
  assert.equal(open(), true);
  pointer("pointerleave", button);
  assert.equal(open(), false);
  // A finger does not hover: what it enters and leaves changes nothing.
  pointer("pointerenter", button, "touch");
  assert.equal(open(), false);
  button.click();
  pointer("pointerleave", button, "touch");
  assert.equal(open(), true);
});

test("a tap shows the words and the next one puts them away; so does a press anywhere else, and Escape", () => {
  const { window, $, info, button, box, pointer, key, open } = card();
  info.show(OWN);
  button.click();
  assert.equal(open(), true);
  button.click();
  assert.equal(open(), false);
  button.click();
  // A press on the words keeps them, even as it takes the focus from the button: a mouse's while it
  // is down, and a finger's once it is over, which is when a browser moves the focus for a tap.
  pointer("pointerdown", box.firstElementChild!);
  button.dispatchEvent(new window.Event("blur"));
  assert.equal(open(), true);
  pointer("pointerup", box.firstElementChild!);
  pointer("pointerdown", box.firstElementChild!, "touch");
  pointer("pointerup", box.firstElementChild!, "touch");
  button.dispatchEvent(new window.Event("blur"));
  assert.equal(open(), true);
  // A press on the (i) itself is its click's to answer.
  pointer("pointerdown", button, "touch");
  assert.equal(open(), true);
  pointer("pointerup", button, "touch");
  // After a press, the keyboard moving on still puts them away.
  key("Tab");
  button.dispatchEvent(new window.Event("blur"));
  assert.equal(open(), false);
  button.click();
  assert.equal(open(), true);
  // Anywhere else, the words go.
  pointer("pointerdown", $("whiteboard"), "touch");
  assert.equal(open(), false);
  pointer("pointerup", $("whiteboard"), "touch");
  button.click();
  key("Enter");
  assert.equal(open(), true, "only Escape is a key of its own: Enter and Space are the button's click");
  key("Escape");
  assert.equal(open(), false);
});

test("the keyboard's focus on the (i) shows the words, and moving on puts them away", () => {
  const { $, info, button, open } = card();
  info.show(OWN);
  button.focus();
  assert.equal(open(), true);
  // Enter and Space press the button: the words go, and come back.
  button.click();
  assert.equal(open(), false);
  button.click();
  assert.equal(open(), true);
  $("typed").focus();
  assert.equal(open(), false);
  // When the words go away under the keyboard, its place goes to the card's title, not to nowhere.
  button.focus();
  assert.equal(open(), true);
  info.show([]);
  assert.equal(open(), false);
  assert.equal(button.hidden, true);
  assert.equal(button.ownerDocument.activeElement, $("session-title"));
});

test("with no words behind it nothing shows, whatever reaches the button", () => {
  const { info, button, pointer, open } = card();
  pointer("pointerenter", button);
  button.click();
  button.focus();
  assert.equal(open(), false);
  // Words that go while they show take the panel with them, and a mouse that was on it counts no more.
  info.show(OWN);
  pointer("pointerenter", button);
  assert.equal(open(), true);
  info.show([]);
  assert.equal(open(), false);
  info.show(OWN);
  assert.equal(open(), false);
  button.click();
  assert.equal(open(), true);
  button.click();
  assert.equal(open(), false, "the mouse was not on it any more: a click puts the words away");
});

test("the (i) is a disclosure named in the session's language, whose description is its words; new words are said once", () => {
  const { $, state, info, button, panel, box } = card();
  const said = $("card-info-said");
  assert.equal(button.tagName, "BUTTON");
  assert.equal(button.getAttribute("type"), "button");
  assert.equal(button.getAttribute("aria-controls"), panel.id);
  assert.equal(button.getAttribute("aria-describedby"), panel.id);
  assert.equal(panel.hasAttribute("role"), false, "a disclosure's panel, not a tooltip: a tap opens it and it says so");
  assert.equal(said.getAttribute("role"), "status");
  assert.equal(said.className, "sr-only");
  assert.equal($("session-intro").getAttribute("role"), "status");
  info.show(OWN);
  assert.equal(button.getAttribute("aria-label"), "Sobre Aule");
  assert.deepEqual([button.lang, box.lang, said.lang], ["es", "es", "es"]);
  // The card's own introduction is said as it comes, as the card's line was.
  assert.equal(said.textContent, OWN.join(" "));
  // The same words again are not written again: a screen reader is told once.
  const once = said.firstChild;
  info.show([...OWN]);
  assert.equal(said.firstChild, once);
  // Each notice is said as it takes its place, and only it.
  info.show([SAY]);
  assert.equal(said.textContent, SAY);
  info.show([SAY, OWN[1]]);
  assert.equal(said.textContent, OWN[1]);
  info.show([]);
  assert.equal(said.textContent, "");
  // In English the button has its English name, and the words are marked as English.
  state.language = "en";
  info.show(OWN);
  assert.equal(button.getAttribute("aria-label"), "About Aule");
  assert.deepEqual([button.lang, box.lang, said.lang], ["en", "en", "en"]);
  assert.equal(words("intro_about", "es"), "Sobre Aule");
  assert.equal(words("intro_about", "en"), "About Aule");
});

test("asking whether the panel would hold some lines leaves everything as it was", () => {
  const { $, info, button, panel, box, open } = card();
  const around = $("avatar-card");
  // With no words yet: the (i) stays away, and the panel empty and closed.
  assert.equal(info.holds([SAY]), true);
  assert.equal(button.hidden, true);
  assert.equal(around.hasAttribute("data-info"), false);
  assert.equal(box.childNodes.length, 0);
  assert.equal(open(), false);
  assert.equal(panel.style.visibility, "");
  // With words showing: the same paragraphs, still showing. A panel that would end under the
  // screen's foot does not hold them (a page of happy-dom has no layout: the foot is stood in for).
  info.show(OWN);
  button.click();
  const before = [...box.childNodes];
  panel.getBoundingClientRect = () => ({ bottom: 100_000 }) as DOMRect;
  assert.equal(info.holds([...OWN, SAY]), false);
  assert.deepEqual([...box.childNodes], before);
  assert.equal(open(), true);
  assert.equal(button.hidden, false);
  assert.equal(around.hasAttribute("data-info"), true);
  assert.equal(panel.style.visibility, "");
});
