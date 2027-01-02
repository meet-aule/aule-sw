// A turn after which Aule is not heard: the page waits, asks for it again, and then says so.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { SESSION_CLIPS } from "../web/src/contracts/voice.ts";
import { TAP_MS } from "../web/src/first-steps.ts";
import { ReplyWatch, SILENCE_MS } from "../web/src/reply-watch.ts";

test("each turn with nothing heard after it is told once, and counted until Aule speaks", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const told: number[] = [];
  const replies = new ReplyWatch({ silent: (times) => told.push(times) });
  replies.expect();
  t.mock.timers.tick(SILENCE_MS - 1);
  assert.deepEqual(told, []);
  t.mock.timers.tick(1);
  assert.deepEqual(told, [1]);
  t.mock.timers.tick(10 * SILENCE_MS);
  assert.deepEqual(told, [1], "nobody is asked twice about one turn");
  replies.expect();
  t.mock.timers.tick(SILENCE_MS);
  assert.deepEqual(told, [1, 2]);
  replies.heard();
  replies.expect();
  t.mock.timers.tick(SILENCE_MS);
  assert.deepEqual(told, [1, 2, 1], "once Aule spoke, the next silence is the first again");
});

test("nothing is waited for once Aule speaks, nor while the student talks", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const told: number[] = [];
  const replies = new ReplyWatch({ silent: (times) => told.push(times) });
  replies.expect();
  replies.heard();
  t.mock.timers.tick(SILENCE_MS);
  replies.expect();
  replies.hold();
  t.mock.timers.tick(SILENCE_MS);
  assert.deepEqual(told, []);
});

test("a tap of the talk button is no turn, and does not forget the one before it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const told: number[] = [];
  const replies = new ReplyWatch({ silent: (times) => told.push(times) });
  replies.hold();
  replies.expect(TAP_MS - 1);
  t.mock.timers.tick(SILENCE_MS);
  assert.deepEqual(told, []);
  replies.expect(2_000);
  replies.hold();
  replies.expect(TAP_MS - 1);
  t.mock.timers.tick(SILENCE_MS);
  assert.deepEqual(told, [1]);
});

test("what the page says for Aule is recorded in every language of a session", async () => {
  for (const clip of Object.values(SESSION_CLIPS)) {
    for (const { file, text } of Object.values(clip)) {
      assert.ok(text.trim());
      const take = await readFile(new URL(`../web/public/${file}`, import.meta.url));
      assert.ok(take.length > 1_000, file);
      assert.deepEqual(await readFile(new URL(`../public/${file}`, import.meta.url)), take);
    }
  }
});
