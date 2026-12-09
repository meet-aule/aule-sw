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
import { runInNewContext } from "node:vm";

import { cuy } from "../web/src/cuy.js";
import { DEFAULT_MASCOT, MASCOTS } from "../web/src/mascots.js";
import { levelOf } from "../web/src/first-steps.js";
import { SPRITE, canDrawFaces, drawWhole, leaveOut, pixelsFor } from "../web/src/pixels.js";
import { functionSource } from "./support/page-code.mjs";

const pub = new URL("../public/", import.meta.url);
const src = new URL("../web/src/", import.meta.url);
// The page's scripts are read from their sources; the page and its stylesheet as the build writes them.
const read = (name) => readFile(new URL(name, name.endsWith(".js") ? src : pub), "utf8");
const html = await read("index.html");
const css = await read("style.css");
const app = await read("app.js");

/** A top-level `const NAME = …;` of app.js, as written there, to run with the functions that use it. */
function constantSource(name) {
  const found = app.match(new RegExp(`\\nconst ${name} = (?:\\{[^}]*\\}|[^\\n]*);`))?.[0];
  assert.ok(found, name);
  return found;
}
const MASCOT_STATE = runInNewContext(`(${constantSource("MASCOT_STATE").replace(/^\s*const MASCOT_STATE = /, "").replace(/;$/, "")})`);

/** The page's face for the tutor's state, its voice meter and the meter's audio, with stand-ins for the rest. */
function voicePage({ apple = false } = {}) {
  const elements = new Map();
  const $ = (id) => {
    if (!elements.has(id)) {
      const attributes = {};
      elements.set(id, {
        id, dataset: {}, textContent: "", lang: "",
        getAttribute: (name) => attributes[name] ?? null,
        setAttribute: (name, value) => { attributes[name] = String(value); },
        removeAttribute: (name) => { delete attributes[name]; },
      });
    }
    return elements.get(id);
  };
  // Every connection the meter's audio made, as [from, to]; and the speakers, which none may reach.
  const audio = { contexts: [], connections: [], frames: [] };
  class AudioContext {
    constructor() {
      this.destination = { name: "speakers" };
      audio.contexts.push(this);
    }
    createAnalyser() {
      return { name: "analyser", fftSize: 0, getByteTimeDomainData: (samples) => samples.fill(audio.level ?? 128), connect: (to) => audio.connections.push(["analyser", to]) };
    }
    createMediaStreamSource(stream) {
      return { connect: (to) => { audio.connections.push([stream, to]); return to; } };
    }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  }
  class MediaStream {
    constructor(tracks) { this.tracks = tracks; }
  }
  const page = { $, audio, AudioContext, MediaStream, levelOf, now: 0 };
  const run = runInNewContext(
    `${constantSource("STATE_KEYS")}
    const wanted = { mic: true };
    let manualTurns = false, talking = false, closingTurn = false;
    const performance = { now: () => now };
    const requestAnimationFrame = (draw) => audio.frames.push(draw);
    const cancelAnimationFrame = () => {};
    const navigator = { userAgent: ${JSON.stringify(apple ? "Mozilla/5.0 (iPad; CPU OS 15_8 like Mac OS X)" : "Mozilla/5.0 (X11; Linux x86_64)")}, platform: "", maxTouchPoints: 0 };
    function nextTutorQuestion() {}
    const sessionLanguage = () => "es";
    const words = (key) => key;
    function write(element, text) { element.textContent = text; }
    ${constantSource("AULE_VOICE")}
    ${constantSource("AULE_PAUSE_MS")}
    ${constantSource("MASCOT_STATE")}
    let voiceMeter = null;
    let voiceAt = -Infinity;
    let voiceSounds = false;
    ${["appleTouch", "startMeter", "stopMeter", "followVoice", "heardTutor", "forgetVoice", "setTutorState"].map((name) => app.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0] ?? assert.fail(name)).join("\n")}
    ({ followVoice, heardTutor, forgetVoice, setTutorState, metered: () => voiceMeter !== null })`,
    page,
  );
  return { ...run, page, audio, face: () => $("mascot").getAttribute("state") };
}

test("the cuy passes the engine's own check, with no error and no warning", async () => {
  const cli = join(dirname(createRequire(import.meta.url).resolve("wobnimo/package.json")), "dist", "cli.js");
  // With an error the check exits with 1 and still prints its report.
  const report = await promisify(execFile)(process.execPath, [cli, "check", fileURLToPath(new URL("cuy.js", src)), "--json"]).then(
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
  // Every face app.js's MASCOT_STATE asks of the session's face, and A05's check's own two.
  for (const state of new Set([...Object.values(MASCOT_STATE), "listening", "speaking"])) assert.ok(cuy.acting[state], state);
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
  // The page gives a face its character before its pixels, so the mascot that is kept whole is the cuy's: below.
});

/** app.js's start for the faces, run once as the page loads, with WebGL2 or without it. */
async function loadFaces(webgl2) {
  const elements = new Map();
  const $ = (id) => {
    if (!elements.has(id)) {
      const classes = new Set();
      const parent = new Set();
      elements.set(id, { id, classes, classList: { add: (name) => classes.add(name) }, parentElement: { classes: parent, classList: { add: (name) => parent.add(name) } } });
    }
    return elements.get(id);
  };
  const pets = MASCOTS.map((id) => `pet-${id}`);
  const mascots = ["mascot", "check-face", "ended-face", "entry-face", ...pets].map($);
  // What the start did, in order (`did`), and what each face's box is to say when it has another size (`fitted`).
  const seen = { asked: 0, pixelated: [], left: [], worn: [], stills: [], did: [], fitted: new Map() };
  const start = app.match(/\nif \(canDrawFaces\(\)\) \{[^]*?\n\}\n/)?.[0];
  assert.ok(start, "the faces' start");
  runInNewContext(start, {
    $, cuy, MASCOTS, DEFAULT_MASCOT,
    worn: "rex",
    wear: (mascot) => { seen.worn.push(mascot); seen.did.push("wear"); },
    faces: { still: (id) => seen.stills.push(id), draw: () => seen.did.push("draw") },
    canDrawFaces: () => { seen.asked += 1; return webgl2; },
    customElements: { whenDefined: () => Promise.resolve() },
    pixelate: (face, fitted) => {
      seen.pixelated.push([face.id, face.spec]);
      if (fitted) seen.fitted.set(face.id, fitted);
    },
    leaveOut: (faces) => seen.left.push(...faces),
    document: { querySelectorAll: (selector) => (selector === "wobnimo-mascot" ? mascots : []) },
  });
  await new Promise((resolve) => setImmediate(resolve));
  return { ...seen, $ };
}

test("with WebGL2 the four faces are the cuy, given before their pixels, and the entry's panel shows once it can be drawn", async () => {
  const faces = await loadFaces(true);
  assert.equal(faces.asked, 1, "asked once");
  const pets = MASCOTS.map((id) => `pet-${id}`);
  assert.deepEqual(faces.pixelated.map(([id]) => id), ["mascot", "check-face", "ended-face", "entry-face", ...pets]);
  for (const [id, spec] of faces.pixelated.slice(0, 4)) assert.equal(spec, cuy, id);
  // A05's mascots: the cuy is given its character, the others are the engine's by name (index.html); all in pixels.
  assert.equal(faces.pixelated[4][1], cuy);
  for (const [id, spec] of faces.pixelated.slice(5)) assert.equal(spec, undefined, id);
  assert.ok(faces.$("pets").classes.has("has-mascot"), "the tiles show their faces");
  // A mascot chosen on A05 before the engine was ready is worn once it is.
  assert.deepEqual(faces.worn, ["rex"]);
  assert.deepEqual(faces.left, []);
  // Each tile's box asks for that tile's still when it has another size; the four faces, drawn every frame, ask for nothing.
  assert.deepEqual([...faces.fitted.keys()], pets);
  for (const id of pets) faces.fitted.get(id)();
  assert.deepEqual(faces.stills, pets);
  // The engine builds every face moving: once all are given and worn, the page says which are drawn (faces.js).
  assert.deepEqual(faces.did, ["wear", "draw"]);
  assert.ok(faces.$("entry-face").parentElement.classes.has("ready"));
  assert.ok(faces.$("ended-face").parentElement.classes.has("ready"));
});

test("without WebGL2 every face is left out and none is given to the engine", async () => {
  const faces = await loadFaces(false);
  assert.equal(faces.asked, 1, "asked once");
  assert.deepEqual(faces.pixelated, []);
  assert.deepEqual(faces.left.map((face) => face.id), ["mascot", "check-face", "ended-face", "entry-face", ...MASCOTS.map((id) => `pet-${id}`)]);
  assert.ok(!faces.$("entry-face").parentElement.classes.has("ready"), "the entry's panel stays hidden");
  assert.ok(!faces.$("pets").classes.has("has-mascot"), "A05's tiles keep their names alone");
  assert.deepEqual(faces.worn, []);
  assert.deepEqual(faces.did, [], "and no face is asked to be drawn");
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
  // Each is given the cuy and its pixels as the page loads (run above). Beside the sign-in the cuy dances.
  assert.ok(Object.keys(cuy.acting).includes("celebrating"));
  // The filter the style sheet names is in the page, and takes no room.
  const filter = html.match(/<svg class="([\w-]+)" width="0" height="0" aria-hidden="true" focusable="false">\s*<filter id="flat"/);
  assert.ok(filter, "the SVG filter takes no room in the document");
  assert.match(css, /\.face-box\.pixels > wobnimo-mascot \{[^}]*filter: url\(#flat\) drop-shadow\(var\(--line\) 0 0 var\(--device-ink\)\)/);
  assert.match(css, new RegExp(`\\.${filter[1]} \\{\\s*position: absolute;\\s*\\}`));
  // A box shows as a grid, so the small face sits in its middle.
  assert.match(css, /\.tutor\.has-mascot \.mascot \{\s*display: grid;\s*\}/);
  assert.match(css, /\.mic-check\.has-mascot \.check-face \{\s*display: grid;\s*\}/);
});

test("the mouth moves while Aule's voice sounds, and rests in its pauses once the voice was heard", () => {
  const page = voicePage();
  const track = { mediaStreamTrack: { kind: "audio" } };
  // Until the voice has been heard once the face talks for the whole of «speaking», as where it cannot be measured.
  page.followVoice(track);
  page.setTutorState("speaking");
  assert.equal(page.face(), "speaking");
  // The voice sounds: the mouth moves; it goes quiet past the gap in a word: the face rests.
  page.page.audio.level = 255;
  page.page.now = 1000;
  page.audio.frames.pop()();
  assert.equal(page.face(), "speaking");
  page.page.audio.level = 128;
  page.page.now = 2000;
  page.audio.frames.pop()();
  assert.equal(page.face(), "idle");
  // Every other state is its own face, whatever the voice does; one the page has no face for rests.
  for (const [state, face] of Object.entries(MASCOT_STATE)) {
    if (state === "speaking") continue;
    page.setTutorState(state);
    assert.equal(page.face(), face, state);
  }
  page.setTutorState("unknown");
  assert.equal(page.face(), "idle");
  // Let go (the track or the session ended), the meter stops and the next voice starts as the first did.
  page.forgetVoice();
  assert.equal(page.metered(), false);
  page.setTutorState("speaking");
  assert.equal(page.face(), "speaking");
});

test("what the voice meter hears stays a level: its analyser never reaches the speakers", () => {
  const page = voicePage();
  page.followVoice({ mediaStreamTrack: { kind: "audio" } });
  assert.equal(page.metered(), true, "the meter runs");
  assert.equal(page.audio.contexts.length, 1);
  const speakers = page.audio.contexts[0].destination;
  assert.ok(page.audio.connections.length > 0);
  for (const [, to] of page.audio.connections) assert.notEqual(to, speakers);
  // Source check kept: the meter neither plays, sends nor keeps what it hears (a child's room);
  // what is absent from a function cannot be run, so its source is read.
  for (const name of ["followVoice", "startMeter"]) {
    const body = app.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}`))?.[0] ?? "";
    assert.ok(body, name);
    assert.doesNotMatch(body, /\.destination|fetch\(|publishData|sendText|localStorage|MediaRecorder/, name);
  }
});

test("on an iPhone or an iPad the tutor's voice is never read with Web Audio, which silences it; the room's speakers tell the pauses", () => {
  const page = voicePage({ apple: true });
  page.followVoice({ mediaStreamTrack: { kind: "audio" } });
  assert.equal(page.metered(), false);
  assert.equal(page.audio.contexts.length, 0, "no audio context reads the call");
  page.setTutorState("speaking");
  assert.equal(page.face(), "speaking");
  // LiveKit says who is speaking: the face rests between sentences and comes back with the voice.
  page.page.now = 500;
  page.heardTutor(true);
  assert.equal(page.face(), "speaking");
  page.heardTutor(false);
  assert.equal(page.face(), "idle");
  page.heardTutor(true);
  assert.equal(page.face(), "speaking");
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

  // In the page: asked once; with it the faces are drawn as before, without it every face is left out (run above).
  assert.equal(html.match(/<wobnimo-mascot /g).length, 4 + MASCOTS.length, "the four faces and A05's mascots, and no other for the engine to find");
  // The state of a face that was left out is still set, on what took its place: setTutorState finds it by its id (run above).
  // The engine's script runs after the session's, so the faces are gone before it looks for them: the page
  // loads neither itself, and its entry (main.tsx) loads the engine once the session's script has run.
  const loaded = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => src);
  assert.ok(!loaded.includes("app.js") && !loaded.includes("wobnimo.js"));
  const main = await readFile(new URL("../web/src/main.tsx", import.meta.url), "utf8");
  const loads = [];
  let session;
  const startSession = runInNewContext(
    `const ENGINE = ${main.match(/\nconst ENGINE = ("[^"]+");/)[1]};\n${functionSource(main, "startSession").replaceAll("import(", "load(")}\nstartSession`,
    { load: (what) => (loads.push(what), what === "./app.js" ? new Promise((resolve) => { session = resolve; }) : Promise.resolve()) },
  );
  startSession();
  assert.deepEqual(loads, ["./app.js"], "the session's script first");
  session();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(loads, ["./app.js", "./wobnimo.js"], "then the engine");
  // Without a face its box is not shown, and the dot is: the same as where the engine cannot run.
  assert.match(css, /\.mascot \{\s*display: none;/);
  assert.match(css, /\.ended-face \{\s*display: none;/);
  assert.match(css, /\.tutor\.has-mascot \.orb \{\s*display: none;\s*\}/);
});
