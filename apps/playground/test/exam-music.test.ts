// The music of the exam's sheet (FIGMA.md D89; web/src/exam-music.ts): the file ships with the note
// that says whose it is, stays small, and is asked for at a fingerprinted address. How the sheet
// plays it is test/browser/exam.spec.ts's.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type AddressInfo } from "node:net";
import { test } from "node:test";

import { fingerprint } from "../src/assets.ts";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { EXAM_MUSIC } from "../web/src/contracts/music.ts";
import { COMPLETE } from "./fixtures.ts";

const { file } = EXAM_MUSIC;

test("the track ships as it was made, small, with the note of its public-domain dedication", async () => {
  assert.equal(file, "music/first-snow.mp3");
  const track = await readFile(new URL(`../web/public/${file}`, import.meta.url));
  assert.deepEqual(await readFile(new URL(`../public/${file}`, import.meta.url)), track);
  // A phone on mobile data fetches it whole: under two megabytes.
  assert.ok(track.length > 100_000 && track.length < 2_000_000, String(track.length));
  // An MP3 with its tag, which every browser the page keeps working in plays.
  assert.equal(track.subarray(0, 3).toString("latin1"), "ID3");
  const note = await readFile(new URL("../web/public/music/first-snow.txt", import.meta.url), "utf8");
  assert.match(note, /HoliznaCC0/);
  assert.match(note, /CC0 1\.0 Universal/);
  assert.match(note, /creativecommons\.org\/publicdomain\/zero\/1\.0\//);
});

test("the page asks for it at a fingerprinted address that is kept, and its note is not served", async (t) => {
  const server = createPlayground(readSettings(COMPLETE));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground/`;
  const expected = await readFile(new URL(`../web/public/${file}`, import.meta.url));
  const versioned = `${file}?v=${fingerprint(expected)}`;
  const scripts = await Promise.all(["main.js", "family.js", "app.js"].map(async (name) => (await fetch(base + name)).text()));
  assert.equal(scripts.filter((script) => script.includes(versioned)).length, 1, versioned);
  for (const script of scripts) assert.doesNotMatch(script, /music\/first-snow\.mp3(?!\?v=)/);
  const response = await fetch(base + versioned);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/mpeg");
  assert.match(response.headers.get("cache-control") ?? "", /immutable/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
  assert.equal((await fetch(base + file, { method: "HEAD" })).headers.get("cache-control"), "no-cache");
  assert.equal((await fetch(base + "music/first-snow.txt")).status, 404);
  assert.equal((await fetch(base + "music/other.mp3")).status, 404);
});
