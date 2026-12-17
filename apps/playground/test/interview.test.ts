// Only static, approved recordings. These tests never call a speech provider.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type AddressInfo } from "node:net";
import { test } from "node:test";

import { fingerprint } from "../src/assets.ts";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { INTERESTS, MAX_INTERESTS, TONES } from "../web/src/contracts/student.ts";
import { CLIPS, type Clip } from "../web/src/contracts/voice.ts";
import { LANGUAGES, wordsIn } from "../web/src/i18n.ts";
import { GOALS, MAX_GOALS } from "../web/src/interview.ts";
import { COMPLETE } from "./fixtures.ts";

test("each spoken line still matches its recording and all twelve MP3s ship", async () => {
  assert.deepEqual(Object.keys(CLIPS), ["likes", "expect", "tone", "thanks"]);
  for (const key of Object.keys(CLIPS) as Clip[]) {
    const clip = CLIPS[key];
    assert.equal(clip.words, `voice.${key}`);
    for (const lang of ["es", "en", "fr"] as const) {
      const { file, text } = clip[lang];
      assert.equal(file, `voice/${lang}/${key}.mp3`);
      assert.ok(text.trim());
      if (lang !== "fr") {
        assert.equal(LANGUAGES[lang].voice[key], text, `Re-record ${file} when changing ${clip.words}`);
        assert.equal(wordsIn(lang, clip.words), text);
      }
      const take = await readFile(new URL(`../web/public/${file}`, import.meta.url));
      assert.ok(take.length > 0, file);
      assert.deepEqual(await readFile(new URL(`../public/${file}`, import.meta.url)), take);
    }
  }
});

test("only the listed clips are served and the page uses cacheable, fingerprinted addresses", async t => {
  const server = createPlayground(readSettings(COMPLETE));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground/`;
  const bundle = await (await fetch(base + "family.js")).text();
  for (const clip of Object.values(CLIPS)) {
    for (const { file } of [clip.es, clip.en, clip.fr]) {
      const expected = await readFile(new URL(`../web/public/${file}`, import.meta.url));
      const versioned = `${file}?v=${fingerprint(expected)}`;
      assert.ok(bundle.includes(versioned), versioned);
      const response = await fetch(base + versioned);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "audio/mpeg");
      assert.match(response.headers.get("cache-control") ?? "", /immutable/);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
      const plain = await fetch(base + file, { method: "HEAD" });
      assert.equal(plain.headers.get("cache-control"), "no-cache");
    }
  }
  assert.equal((await fetch(base + "voice/es/other.mp3")).status, 404);
  assert.equal((await fetch(base + "api/student/interview", { method: "POST" })).status, 404);
});

test("the editor's interests and tones and every pair of goals have short labels in both languages", () => {
  assert.equal(new Set(INTERESTS).size, 12);
  assert.equal(MAX_INTERESTS, 10);
  assert.equal(MAX_GOALS, 2);
  assert.equal(GOALS.length, 5);
  for (const lang of ["es", "en"] as const) {
    for (const interest of INTERESTS) assert.ok(LANGUAGES[lang].interest[interest]);
    for (const tone of TONES) {
      assert.ok(LANGUAGES[lang].tone[tone]);
      assert.ok(LANGUAGES[lang].tone[`${tone}_about`]);
    }
    for (const goal of GOALS) {
      const line = LANGUAGES[lang].goal[goal];
      assert.ok(line && !line.includes("\n"));
      for (const other of GOALS) assert.ok(`${line}. ${LANGUAGES[lang].goal[other]}.`.length <= 200);
    }
  }
});
