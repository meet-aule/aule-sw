// Standing notices of a first meeting on Aule's card (contracts/notice, web/src/notices.ts,
// FIGMA.md D79): the tutor's message, who is heard, the card's two places, and which of the
// tutor's lines stay out of the conversation. The page with them in a browser is
// browser/notices.spec.ts. Every line here is invented.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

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

test("the card has two places: notices take them as they come, never the same one twice", () => {
  const card = cardNotices();
  assert.equal(PLACES, 2);
  assert.deepEqual(card.shown(), []);
  assert.equal(card.told(WHO), true);
  assert.deepEqual(card.shown(), [WHO]);
  // Said again after it was cut off: it is on the card already, and nothing there changes.
  assert.equal(card.told(WHO), false);
  assert.equal(card.told(MAY), true);
  assert.deepEqual(card.shown(), [WHO, MAY]);
  // A third has no place on the card: it is a line of the conversation, as every line was.
  const third = "Another invented notice.";
  assert.equal(card.told(third), false);
  assert.deepEqual(card.shown(), [WHO, MAY]);
  assert.equal(card.saying(third), false);
  // A new session starts with the card's own lines.
  card.clear();
  assert.deepEqual(card.shown(), []);
  assert.equal(card.saying(WHO), false);
});

test("a notice the card cannot hold is left to the conversation, and is asked about with those before it", () => {
  const card = cardNotices();
  const asked: (readonly string[])[] = [];
  const holds = (fits: boolean) => (lines: readonly string[]) => {
    asked.push(lines);
    return fits;
  };
  // A short phone with no room for it: the card keeps its own lines, and the line is conversation.
  assert.equal(card.told(WHO, holds(false)), false);
  assert.deepEqual(card.shown(), []);
  assert.equal(card.saying(WHO), false);
  assert.equal(card.told(WHO, holds(true)), true);
  assert.equal(card.told(MAY, holds(false)), false);
  assert.deepEqual(card.shown(), [WHO]);
  assert.equal(card.saying(MAY), false);
  // One that is on the card already is not measured again, and still stays out of the conversation.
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
  // Once it has been said, the same words later are conversation again; the card keeps the notice.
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
