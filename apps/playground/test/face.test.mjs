// Aule's face: the cuy is a character the mascot's engine accepts with nothing
// to fix, the arithmetic that shows it in pixels, and its wiring in the page.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { cuy } from "../public/cuy.js";
import { SPRITE, canDrawFaces, drawWhole, leaveOut, pixelsFor } from "../public/pixels.js";

const pub = new URL("../public/", import.meta.url);
const read = (name) => readFile(new URL(name, pub), "utf8");
const html = await read("index.html");
const css = await read("style.css");
const app = await read("app.js");

test("the cuy passes the engine's own check, with no error and no warning", async () => {
  const cli = join(dirname(createRequire(import.meta.url).resolve("wobnimo/package.json")), "dist", "cli.js");
  // With an error the check exits with 1 and still prints its report.
  const report = await promisify(execFile)(process.execPath, [cli, "check", fileURLToPath(new URL("cuy.js", pub)), "--json"]).then(
    ({ stdout }) => JSON.parse(stdout),
    (failed) => JSON.parse(failed.stdout),
  );
  const problems = report.issues.filter(({ level }) => level === "error" || level === "warning");
  assert.deepEqual(problems.map(({ where, message }) => `${where}: ${message}`), []);
  assert.equal(report.ok, true);
});

test("the cuy acts out every state the page asks its face for", () => {
  assert.equal(cuy.id, "cuy");
  const bones = new Set(cuy.bones.map((bone) => bone.name));
  for (const part of cuy.parts) assert.ok(bones.has(part.bone), `a part is on "${part.bone}"`);
  for (const anchor of ["top", "mouth", "ear", "feet"]) assert.ok(cuy.anchors[anchor], anchor);
  // app.js MASCOT_STATE and A05's check, and the pause inside an answer.
  const asked = [...app.matchAll(/(?:waiting|initializing|listening|thinking|speaking|missing|left|reconnecting): "(\w+)"/g)].map(([, state]) => state);
  assert.deepEqual([...new Set(asked)].sort(), ["listening", "sad", "sleeping", "speaking", "surprised", "thinking"]);
  for (const state of ["listening", "speaking", "sleeping", "sad", "surprised", "thinking"]) assert.ok(cuy.acting[state], state);
  // It wears the glasses Aule's first icon had: two rings and their bridge.
  assert.equal(cuy.parts.filter((part) => part.shape === "frame" && part.material === "rims").length, 2);
});

test("a face is drawn at about SPRITE pixels and enlarged a whole number of times", () => {
  // The stage, from a phone to a desktop, on a screen with two pixels for each of the page's.
  for (const box of [120, 160, 200, 240]) {
    const { side, times, line } = pixelsFor(box, 2);
    assert.ok(Number.isInteger(times) && times >= 2, `${box}: ${times} times`);
    assert.ok(side * times <= box && side * times > box - times, `${box}: it fills its box`);
    assert.ok(Math.abs(side * 2 - SPRITE) <= SPRITE / 4, `${box}: ${side * 2} pixels a side`);
    assert.equal(line, 0.5);
  }
  assert.deepEqual(pixelsFor(240, 2), { side: 40, times: 6, line: 0.5 });
  assert.deepEqual(pixelsFor(240, 1), { side: 80, times: 3, line: 1 });
  // A screen finer than the engine draws: as with two.
  assert.deepEqual(pixelsFor(240, 3), pixelsFor(240, 2));
  // The band beside a drawing: still pixels where there are enough of them, the face as it is where not.
  assert.deepEqual(pixelsFor(52, 2), { side: 26, times: 2, line: 0.5 });
  assert.equal(pixelsFor(52, 1), null);
  // A box that is not showing has no size.
  assert.equal(pixelsFor(0, 2), null);
});

test("in pixels a face is drawn whole, however slowly the frames come", () => {
  // The engine's mascot, as far as its clock sees it: it is told how much of itself to draw.
  const drawn = [];
  const mascot = {
    name: "cuy",
    tick(dt, time, quality) {
      drawn.push([this.name, dt, time, quality]);
    },
  };
  let pixels = true;
  drawWhole(mascot, () => pixels);
  // At thirty frames a second the engine asks for 55 % of the pixels: a face in pixels keeps them all.
  mascot.tick(1 / 30, 2, 0.55);
  // Too small for pixels, it is the engine's to draw as it sees fit.
  pixels = false;
  mascot.tick(1 / 30, 3, 0.55);
  assert.deepEqual(drawn, [
    ["cuy", 1 / 30, 2, 1],
    ["cuy", 1 / 30, 3, 0.55],
  ]);
  // The page gives a face its character before its pixels, so the mascot that is kept whole is the cuy's.
  assert.match(app, /face\.spec = cuy;\s*pixelate\(face\);/);
});

test("the check, session, farewell and entry faces share the cuy and its pixel rendering", () => {
  for (const [id, box] of [
    ["mascot", "mascot"],
    ["check-face", "check-face"],
    ["ended-face", "ended-face"],
    ["entry-face", "entry-picture"],
  ]) {
    const tag = new RegExp(`<div class="${box} face-box">\\s*<wobnimo-mascot id="${id}" character="mochi" state="\\w+" floor="0" aria-hidden="true"></wobnimo-mascot>\\s*</div>`);
    assert.match(html, tag, id);
  }
  assert.match(app, /for \(const face of \[\$\("mascot"\), \$\("check-face"\), \$\("ended-face"\), \$\("entry-face"\)\]\) \{\s*face\.spec = cuy;\s*pixelate\(face\);\s*\}/);
  // Beside the sign-in the cuy dances, and its panel shows only once it can be drawn.
  assert.ok(Object.keys(cuy.acting).includes("celebrating"));
  assert.match(app, /\$\("entry-face"\)\.parentElement\.classList\.add\("ready"\);/);
  // The filter the style sheet names is in the page, and takes no room.
  assert.match(html, /<svg class="filters" width="0" height="0" aria-hidden="true" focusable="false">\s*<filter id="flat"/);
  assert.match(css, /\.face-box\.pixels > wobnimo-mascot \{[^}]*filter: url\(#flat\) drop-shadow\(var\(--line\) 0 0 var\(--device-ink\)\)/);
  assert.match(css, /\.filters \{\s*position: absolute;\s*\}/);
  // A box shows as a grid, so the small face sits in its middle.
  assert.match(css, /\.tutor\.has-mascot \.mascot \{\s*display: grid;\s*\}/);
  assert.match(css, /\.mic-check\.has-mascot \.check-face \{\s*display: grid;\s*\}/);
});

test("the mouth moves while Aule's voice sounds, and what is heard stays a level", () => {
  // Only the tutor's voice is followed, and it is let go when the track or the session ends.
  assert.match(app, /if \(participant\?\.kind === ParticipantKind\.AGENT\) \{\s*tutorVoiceCame = true;\s*report\("tutor voice received"\);\s*followVoice\(track\);\s*reportVoice\(voice, connectedRoom\);/);
  assert.match(app, /if \(track\.kind === Track\.Kind\.Audio && participant\?\.kind === ParticipantKind\.AGENT\) forgetVoice\(\);/);
  assert.match(app, /leaving\.disconnect\(\);\s*forgetVoice\(\);/);
  // In a pause of the answer the face rests. Until the voice has been heard once, and where it cannot be
  // measured, the face talks for the whole of «speaking», as it did.
  assert.match(app, /let voiceAt = -Infinity;/);
  assert.match(app, /const pause = state === "speaking" && Number\.isFinite\(voiceAt\) && !voiceSounds;\s*const face = pause \? "idle" : \(MASCOT_STATE\[state\] \?\? "idle"\);/);
  // The meter is A05's: an analyser that is never connected to the speakers.
  const follow = app.slice(app.indexOf("function followVoice(track)"), app.indexOf("function forgetVoice()"));
  assert.match(follow, /voiceMeter = startMeter\(new MediaStream\(\[track\.mediaStreamTrack\]\), null, \(level, now\) => \{/);
  assert.doesNotMatch(follow, /destination|fetch\(|publishData|sendText|localStorage/);
  // Never on an iPhone or an iPad, where reading the call's voice silences it: there the
  // room's active speakers tell the pauses, so the face still rests and hops back.
  assert.ok(follow.indexOf("if (appleTouch()) return;") < follow.indexOf("voiceMeter = startMeter("));
  assert.match(app, /if \(room === connectedRoom && appleTouch\(\)\) heardTutor\(participants\.some\(p => p\.kind === ParticipantKind\.AGENT\)\);/);
});

test("a browser with no WebGL2 is asked once, before the engine loads, and keeps no face for the engine to build", async () => {
  // What it guards against: the engine throws where it cannot get WebGL2, each time it builds a face.
  const engine = await readFile(join(dirname(createRequire(import.meta.url).resolve("wobnimo/package.json")), "dist", "wobnimo.js"), "utf8");
  assert.match(engine, /getContext\("webgl2"/);
  assert.match(engine, /throw new Error\("WebGL2 is not available"\)/);

  const asked = [];
  let returned = 0;
  const page = (context) => ({ createElement: (tag) => ({ getContext: (...how) => { asked.push([tag, ...how]); return context(); } }) });
  const gl = { getExtension: (name) => (name === "WEBGL_lose_context" ? { loseContext: () => { returned += 1; } } : null) };
  assert.equal(canDrawFaces(page(() => gl)), true);
  assert.deepEqual(asked, [["canvas", "webgl2", { antialias: false, depth: false, stencil: false }]]);
  assert.equal(returned, 1, "the context it asked for is given back");
  assert.equal(canDrawFaces(page(() => ({ getExtension: () => null }))), true, "one that cannot be given back is still one");
  assert.equal(canDrawFaces(page(() => null)), false, "no WebGL2");
  assert.equal(canDrawFaces(page(() => { throw new Error("blocked"); })), false, "and nothing is thrown on");

  // Left out: each face gives its place and its id to an element that shows nothing.
  const placed = [];
  const face = (id) => ({ id, replaceWith: (other) => placed.push([id, other]) });
  leaveOut([face("mascot"), face("check-face")], { createElement: (tag) => ({ tag }) });
  assert.deepEqual(placed, [
    ["mascot", { tag: "span", id: "mascot", hidden: true }],
    ["check-face", { tag: "span", id: "check-face", hidden: true }],
  ]);

  // In the page: asked once; with it the faces are drawn as before, without it every face is left out.
  assert.equal(app.match(/canDrawFaces\(/g).length, 1);
  assert.match(app, /if \(canDrawFaces\(\)\) \{\s*customElements\.whenDefined\("wobnimo-mascot"\)\.then\(/);
  assert.match(app, /\} else \{\s*leaveOut\(document\.querySelectorAll\("wobnimo-mascot"\)\);\s*\}/);
  assert.equal(html.match(/<wobnimo-mascot /g).length, 4, "the four faces, and no other for the engine to find");
  // The state of a face that was left out is still set, on what took its place: by its id.
  assert.match(app, /\$\("mascot"\)\.setAttribute\("state", face\)/);
  assert.match(app, /\$\("check-face"\)\.setAttribute\("state", face\)/);
  // The engine's script runs after the page's own, so the faces are gone before it looks for them.
  const loaded = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => src);
  assert.ok(loaded.indexOf("app.js") !== -1 && loaded.indexOf("app.js") < loaded.indexOf("wobnimo.js"));
  // Without a face its box is not shown, and the dot is: the same as where the engine cannot run.
  assert.match(css, /\.mascot \{\s*display: none;/);
  assert.match(css, /\.ended-face \{\s*display: none;/);
  assert.match(css, /\.tutor\.has-mascot \.orb \{\s*display: none;\s*\}/);
});
