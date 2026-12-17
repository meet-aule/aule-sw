// The tutor's message that an answer was checked and is not right yet
// (contracts/not-yet, web/src/not-yet.ts): what the page takes, from whom and
// how often. The sound it plays is answer-sounds.test.ts's.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { TOPIC, hearNotYet, notYetOf } from "../web/src/not-yet.ts";
import { TOPIC as RIGHT_TOPIC, rightAnswerOf } from "../web/src/right-answer.ts";

const contract = new URL("../../../contracts/not-yet/", import.meta.url);
const schema = JSON.parse(readFileSync(new URL("not-yet.v1.schema.json", contract), "utf8"));
const examples = readdirSync(new URL("examples/", contract)).map((file) =>
  JSON.parse(readFileSync(new URL(`examples/${file}`, contract), "utf8")),
);
const NOT_YET = examples[0];

// --- the message --------------------------------------------------------------------------

test("the page reads the contract's message: an id and nothing else", () => {
  assert.ok(examples.length > 0);
  for (const example of examples) assert.equal(notYetOf(example), example.id);
  // The page's own reading is the contract's: the same field, the same id.
  assert.deepEqual(schema.required, ["id"]);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties), ["id"]);
  const id = new RegExp(schema.properties.id.pattern);
  for (const value of ["not_yet_61507f4b8e3a", "a".repeat(8), "A-b_9".repeat(12), "x".repeat(64)]) {
    assert.ok(id.test(value));
    assert.equal(notYetOf({ id: value }), value);
  }
  for (const value of ["", "short", "cinco octavos", "x".repeat(65), "not.yet.61507f4b", 42, null, ["not_yet_61507f4b8e3a"]]) {
    assert.ok(typeof value !== "string" || !id.test(value));
    assert.equal(notYetOf({ id: value }), null, String(value));
  }
});

test("it says nothing of what was said, of the answer or of how wrong it was, and it is no right answer", () => {
  for (const more of [{ said: "5/8" }, { answer: "7/8" }, { verdict: "incorrect" }, { tries: 2 }, { light: true }, { right: false }]) {
    assert.equal(notYetOf({ ...NOT_YET, ...more }), null, JSON.stringify(more));
  }
  for (const nothing of [null, undefined, "", "not yet", 7, true, [], [NOT_YET], {}]) {
    assert.equal(notYetOf(nothing), null, JSON.stringify(nothing));
  }
  // Its own topic: a wrong answer is never heard as a right one, nor a right one as wrong.
  assert.notEqual(TOPIC, RIGHT_TOPIC);
  assert.equal(rightAnswerOf({ id: NOT_YET.id }), NOT_YET.id, "the same shape of id");
});

test("the topic is the one the tutor sends on, as the contract names it", async () => {
  assert.equal(TOPIC, "aule.not_yet");
  // apps/agent not_yet.py TOPIC, and the contract's own page.
  const agent = await readFile(new URL("../../agent/src/aule_agent/not_yet.py", import.meta.url), "utf8");
  assert.equal(agent.match(/^TOPIC = "([^"]+)"$/m)?.[1], TOPIC);
  const readme = await readFile(new URL("README.md", new URL("../", contract)), "utf8");
  assert.ok(readme.includes(`\`${TOPIC}\``));
});

// --- who is heard, and how often ------------------------------------------------------------

const TUTOR = "agent-AJ_tutor";

type Handler = (reader: { readAll(): Promise<string> }, participant?: { identity: string }) => Promise<void>;

/** A room whose one topic handler can be sent messages; `told` counts the answers not right yet. */
function room({ tutor = (identity: string): boolean => identity === TUTOR } = {}) {
  const handlers: Record<string, Handler> = {};
  const receiver: Parameters<typeof hearNotYet>[0] = {
    registerTextStreamHandler(topic, handler) {
      handlers[topic] = handler as Handler;
    },
  };
  const count = { told: 0 };
  hearNotYet(receiver, tutor, () => (count.told += 1));
  return {
    count,
    topics: Object.keys(handlers),
    /** One message on the topic: `text` as it arrives, from `identity` (none with `null`). */
    send: (text: string | (() => never), identity: string | null = TUTOR) =>
      handlers[TOPIC](
        { readAll: async () => (typeof text === "string" ? text : text()) },
        identity === null ? undefined : { identity },
      ),
  };
}

test("an answer the tutor says is not right yet is told once, and each answer on its own", async () => {
  const session = room();
  assert.deepEqual(session.topics, [TOPIC]);
  await session.send(JSON.stringify(NOT_YET));
  assert.equal(session.count.told, 1);
  // The same message again: not again.
  await session.send(JSON.stringify(NOT_YET));
  assert.equal(session.count.told, 1);
  await session.send(JSON.stringify({ id: "not_yet_000000000002" }));
  assert.equal(session.count.told, 2);
});

test("only the tutor is heard, and what the page cannot read is skipped", async () => {
  const session = room();
  for (const identity of ["child-7", "operator-x", "agent-other", "", null]) {
    await session.send(JSON.stringify(NOT_YET), identity);
  }
  for (const text of ["", "{", "null", "[]", "{}", '{"id":"short"}', JSON.stringify({ ...NOT_YET, said: "5/8" })]) {
    await session.send(text);
  }
  await session.send(() => {
    throw new Error("cut");
  });
  assert.equal(session.count.told, 0);
  // A tutor that left while its message was read.
  let here = true;
  const leaving = room({ tutor: (identity) => here && identity === TUTOR });
  const reading = leaving.send(JSON.stringify(NOT_YET));
  here = false;
  await reading;
  assert.equal(leaving.count.told, 0);
  // The tutor's own message still counts once it can be read.
  await session.send(JSON.stringify(NOT_YET));
  assert.equal(session.count.told, 1);
});
