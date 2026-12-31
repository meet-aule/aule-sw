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

import type { WobnimoMascotElement } from "wobnimo/element";
import { testWindow } from "./support/dom.ts";
import { aule, customCharacters } from "../web/src/characters/index.ts";
import { cuy } from "../web/src/cuy.ts";
import { DEFAULT_MASCOT, MASCOTS } from "../web/src/mascots.ts";
import { levelOf } from "../web/src/first-steps.ts";
import { RESTORE_WAIT_MS, SPRITE, canDrawFaces, drawWhole, leaveOut, pixelsFor } from "../web/src/pixels.ts";
import { functionSource, pageScript, statementSource } from "./support/page-code.ts";

const html = await pageScript("index.html");
const css = await pageScript("style.css");
const app = await pageScript("app.ts");

/** A top-level `const NAME = …;` of app.ts, as written there, to run with the functions that use it. */
function constantSource(name: string) {
  return statementSource(app, `const ${name}`);
}
const MASCOT_STATE: Record<string, string> = runInNewContext(`(${constantSource("MASCOT_STATE").replace(/^\s*const MASCOT_STATE\s*=\s*/, "").replace(/;$/, "")})`);

/** The page's face for the tutor's state, its voice meter and the meter's audio, with stand-ins for the rest. */
function voicePage({ apple = false } = {}) {
  const { document } = testWindow();
  const elements = new Map<string, HTMLElement>();
  const $ = (id: string) => {
    if (!elements.has(id)) elements.set(id, Object.assign(document.createElement("div"), { id }));
    return elements.get(id)!;
  };
  // Every connection the meter's audio made, as [from, to]; and the speakers, which none may reach.
  const audio = {
    contexts: [] as AudioContext[], connections: [] as [unknown, unknown][],
    frames: [] as (() => void)[], level: 128,
  };
  class AudioContext {
    destination = { name: "speakers" };
    constructor() {
      audio.contexts.push(this);
    }
    createAnalyser() {
      return { name: "analyser", fftSize: 0, getByteTimeDomainData: (samples: Uint8Array) => samples.fill(audio.level), connect: (to: unknown) => audio.connections.push(["analyser", to]) };
    }
    createMediaStreamSource(stream: MediaStream) {
      return { connect: (to: unknown) => { audio.connections.push([stream, to]); return to; } };
    }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  }
  class MediaStream {
    tracks: { kind: string }[];
    constructor(tracks: { kind: string }[]) { this.tracks = tracks; }
  }
  const page = { $, audio, AudioContext, MediaStream, levelOf, now: 0 };
  const run: {
    followVoice(track: { mediaStreamTrack: { kind: string } }): void;
    heardTutor(heard: boolean): void;
    forgetVoice(): void;
    setTutorState(state: string): void;
    metered(): boolean;
  } = runInNewContext(
    `${constantSource("STATE_KEYS")}
    const wanted = { mic: true }, handoff = { active: false };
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
    ${constantSource("AWAY")}
    let voiceMeter = null;
    let voiceAt = -Infinity;
    let voiceSounds = false;
    ${["appleTouch", "startMeter", "stopMeter", "followVoice", "heardTutor", "forgetVoice", "setTutorState", "labelTalk"].map((name) => app.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0] ?? assert.fail(name)).join("\n")}
    ({ followVoice, heardTutor, forgetVoice, setTutorState, metered: () => voiceMeter !== null })`,
    page,
  );
  return { ...run, page, audio, face: () => $("mascot").getAttribute("state") };
}

for (const id of Object.keys(customCharacters)) {
  const path = id === "cuy" || id === "axolotl" ? id : "characters/" + id;
  test(`the ${id} passes the engine's own check, with no error and no warning`, async () => {
    const cli = join(dirname(createRequire(import.meta.url).resolve("wobnimo/package.json")), "dist", "cli.js");
    // With an error the check exits with 1 and still prints its report.
    const report: { ok: boolean; issues: { level: string; where: string; message: string }[] } = await promisify(execFile)(process.execPath, [cli, "check", fileURLToPath(new URL(`../web/src/${path}.ts`, import.meta.url)), "--json"]).then(
      ({ stdout }) => JSON.parse(stdout),
      (failed) => JSON.parse(failed.stdout),
    );
    const problems = report.issues.filter(({ level }) => level === "error" || level === "warning");
    assert.deepEqual(problems.map(({ where, message }) => `${where}: ${message}`), []);
    assert.equal(report.ok, true);
  });
}

test("a face that looks at you talks without the engine's speech marks, which on its cheeks read as tears; the hummingbird, with a bill, keeps them (D67)", () => {
  for (const id of ["cuy", "axolotl", "miso", "hop", "bao", "rex", "spinosaurus", "velociraptor", "platypus"] as const) {
    const fx = customCharacters[id]?.fx;
    assert.deepEqual(fx?.syllable, [], id);
    assert.ok(fx?.replace?.includes("syllable"), id);
  }
  assert.equal(customCharacters.hummingbird?.fx?.replace?.includes("syllable") ?? false, false);
  // Every mascot is Aule's own and answers to its id; Aule's face is the cuy's.
  assert.deepEqual(MASCOTS.map((id) => customCharacters[id]?.id), [...MASCOTS]);
  assert.equal(aule, customCharacters.cuy);
  assert.equal(aule.id, cuy.id);
});

test("the cuy acts out every state the page asks its face for", () => {
  assert.equal(cuy.id, "cuy");
  const bones = new Set(cuy.bones.map((bone) => bone.name));
  for (const part of cuy.parts) assert.ok(bones.has(part.bone), `a part is on "${part.bone}"`);
  for (const anchor of ["top", "mouth", "ear", "feet"] as const) assert.ok(cuy.anchors[anchor], anchor);
  // Every face app.ts's MASCOT_STATE asks of the session's face, and A05's check's own two.
  for (const state of new Set([...Object.values(MASCOT_STATE), "listening", "speaking"])) assert.ok(Object.entries(cuy.acting).some(([name, action]) => name === state && action), state);
  // It wears the glasses Aule's first icon had: two rings and their bridge.
  assert.equal(cuy.parts.filter((part) => part.shape === "frame" && part.material === "rims").length, 2);
});

test("a face is drawn at about SPRITE pixels and enlarged a whole number of times", () => {
  // The stage, from a phone to a desktop, on a screen with two pixels for each of the page's.
  for (const box of [120, 160, 200, 240]) {
    const pixels = pixelsFor(box, 2);
    assert.ok(pixels);
    const { side, times, line } = pixels;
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
  const drawn: [string, number, number, number][] = [];
  const mascot = {
    name: "cuy",
    tick(dt: number, time: number, quality: number) {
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

test("a face is not drawn while the browser has taken its drawing away, and after a while the engine gets another", () => {
  // The part of the engine that pixels.ts reads: the one context every face is drawn with.
  const context = (lost: boolean) => ({ lost, isContextLost() { return this.lost; }, enable() {}, clearColor() {}, getExtension: () => null });
  const given: ReturnType<typeof context>[] = [];
  let gives = true;
  const canvas = (): object => ({ ownerDocument: { createElement: canvas }, getContext: () => {
    if (!gives) return null;
    given.push(context(false));
    return given.at(-1);
  } });
  const first = context(false);
  const engine = { canvas: canvas(), gl: first, parallel: null, programs: new Map([["cuy", "ready"]]) };
  let drawn = 0;
  let now = 0;
  const mascot = { renderer: { gpu: engine }, tick() { drawn += 1; } };
  drawWhole(mascot, () => true, () => now);
  const tick = (at: number) => {
    now = at;
    const before = drawn;
    mascot.tick();
    return drawn > before;
  };
  assert.ok(tick(0));
  // Drawn now, the engine would copy an empty canvas over the face: it keeps its last picture instead.
  first.lost = true;
  assert.ok(!tick(100));
  // Given back by the browser, it goes on with the same one.
  first.lost = false;
  assert.ok(tick(200));
  assert.equal(engine.gl, first);
  // Not given back: another, once the browser has had its time, with every shader still to make.
  first.lost = true;
  assert.ok(!tick(1000));
  assert.ok(!tick(1000 + RESTORE_WAIT_MS - 1));
  assert.ok(tick(1000 + RESTORE_WAIT_MS));
  assert.equal(engine.gl, given[0]);
  assert.equal(engine.programs.size, 0);
  // The next time it waits twice as long, and a browser with none to give is asked again later.
  given[0].lost = true;
  gives = false;
  assert.ok(!tick(10_000));
  assert.ok(!tick(10_000 + RESTORE_WAIT_MS));
  assert.ok(!tick(10_000 + 2 * RESTORE_WAIT_MS));
  gives = true;
  assert.ok(!tick(10_000 + 5 * RESTORE_WAIT_MS));
  assert.ok(tick(10_000 + 6 * RESTORE_WAIT_MS));
  assert.equal(engine.gl, given[1]);
});

/** app.ts's start for the faces, run once as the page loads, with WebGL2 or without it. */
async function loadFaces(webgl2: boolean) {
  const { document } = testWindow();
  type Face = WobnimoMascotElement;
  const elements = new Map<string, Face>();
  const $ = (id: string) => {
    if (!elements.has(id)) {
      const face = document.createElement("wobnimo-mascot");
      face.id = id;
      document.createElement("div").append(face);
      elements.set(id, face);
    }
    return elements.get(id)!;
  };
  const pets = MASCOTS.map((id) => `pet-${id}`);
  const mascots = ["mascot", "check-face", "ended-face", "entry-face", "sign-face", ...pets].map($);
  // What the start did, in order (`did`), and what each face's box is to say when it has another size (`fitted`).
  const seen = {
    asked: 0, pixelated: [] as [string, Face["spec"]][], left: [] as Face[],
    worn: [] as string[], stills: [] as string[], did: [] as string[], fitted: new Map<string, () => void>(),
  };
  const start = app.match(/\nif \(canDrawFaces\(\)\) \{[^]*?\n\}\n/)?.[0];
  assert.ok(start, "the faces' start");
  runInNewContext(start, {
    $, aule, customCharacters, MASCOTS, DEFAULT_MASCOT,
    worn: "rex",
    wear: (mascot: string) => { seen.worn.push(mascot); seen.did.push("wear"); },
    dressPromise: () => seen.did.push("promise"),
    faces: { still: (id: string) => seen.stills.push(id), draw: () => seen.did.push("draw") },
    canDrawFaces: () => { seen.asked += 1; return webgl2; },
    customElements: { whenDefined: () => Promise.resolve() },
    pixelate: (face: Face, fitted?: () => void) => {
      seen.pixelated.push([face.id, face.spec]);
      if (fitted) seen.fitted.set(face.id, fitted);
    },
    leaveOut: (faces: Face[]) => seen.left.push(...faces),
    document: { querySelectorAll: (selector: string) => (selector === "wobnimo-mascot" ? mascots : []) },
  });
  await new Promise((resolve) => setImmediate(resolve));
  return { ...seen, $ };
}

test("with WebGL2 the five faces are the cuy, given before their pixels, and the entry's panel shows once it can be drawn", async () => {
  const faces = await loadFaces(true);
  assert.equal(faces.asked, 1, "asked once");
  const pets = MASCOTS.map((id) => `pet-${id}`);
  assert.deepEqual(faces.pixelated.map(([id]) => id), ["mascot", "check-face", "ended-face", "entry-face", "sign-face", ...pets]);
  for (const [id, spec] of faces.pixelated.slice(0, 5)) assert.equal(spec, aule, id);
  for (const [id, spec] of faces.pixelated.slice(5)) {
    const mascot = MASCOTS.find((name) => id === `pet-${name}`);
    assert.ok(mascot, id);
    assert.equal(spec, customCharacters[mascot], id);
  }
  assert.ok(faces.$("pets").classList.contains("has-mascot"), "the tiles show their faces");
  // A mascot chosen on A05 before the engine was ready is worn once it is.
  assert.deepEqual(faces.worn, ["rex"]);
  assert.deepEqual(faces.left, []);
  // Each tile's box asks for that tile's still when it has another size; the five faces, drawn every frame, ask for nothing.
  assert.deepEqual([...faces.fitted.keys()], pets);
  for (const id of pets) faces.fitted.get(id)!();
  assert.deepEqual(faces.stills, pets);
  // The engine builds every face moving: once all are given and worn, the page says which are drawn (faces.ts).
  assert.deepEqual(faces.did, ["wear", "promise", "draw"]);
  assert.ok(faces.$("entry-face").parentElement!.classList.contains("ready"));
  for (const id of ["ended-face", "sign-face"]) assert.ok(faces.$(id).parentElement!.classList.contains("ready"), id);
});

test("without WebGL2 every face is left out and none is given to the engine", async () => {
  const faces = await loadFaces(false);
  assert.equal(faces.asked, 1, "asked once");
  assert.deepEqual(faces.pixelated, []);
  assert.deepEqual(faces.left.map((face) => face.id), ["mascot", "check-face", "ended-face", "entry-face", "sign-face", ...MASCOTS.map((id) => `pet-${id}`)]);
  assert.ok(!faces.$("entry-face").parentElement!.classList.contains("ready"), "the entry's panel stays hidden");
  assert.ok(!faces.$("pets").classList.contains("has-mascot"), "A05's tiles keep their names alone");
  assert.deepEqual(faces.worn, []);
  assert.deepEqual(faces.did, [], "and no face is asked to be drawn");
});

test("the check, session, farewell, entry and promise faces share the cuy and its pixel rendering", () => {
  for (const [id, box] of [
    ["mascot", "mascot"],
    ["check-face", "check-face"],
    ["ended-face", "ended-face"],
    ["entry-face", "entry-picture"],
    ["sign-face", "sign-face"],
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
  page.audio.frames.pop()!();
  assert.equal(page.face(), "speaking");
  page.page.audio.level = 128;
  page.page.now = 2000;
  page.audio.frames.pop()!();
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

test("a browser with no WebGL2 is asked once, before the engine loads, and keeps no face for the engine to build", async (t) => {
  // What it guards against: the engine throws where it cannot get WebGL2, each time it builds a face.
  const engine = await readFile(join(dirname(createRequire(import.meta.url).resolve("wobnimo/package.json")), "dist", "wobnimo.js"), "utf8");
  assert.match(engine, /getContext\("webgl2"/);
  assert.match(engine, /throw new Error\("WebGL2 is not available"\)/);

  const asked: unknown[][] = [];
  let returned = 0;
  const gl = { getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext: () => { returned += 1; } } : null) };
  const page = (context: () => typeof gl | null) => {
    const { document } = testWindow();
    t.mock.method(document, "createElement", (tag: string) => ({
      getContext(...how: unknown[]) {
        asked.push([tag, ...how]);
        return context();
      },
    }));
    return document;
  };
  assert.equal(canDrawFaces(page(() => gl)), true);
  assert.deepEqual(asked, [["canvas", "webgl2", { antialias: false, depth: false, stencil: false }]]);
  assert.equal(returned, 1, "the context it asked for is given back");
  assert.equal(canDrawFaces(page(() => ({ getExtension: () => null }))), true, "one that cannot be given back is still one");
  assert.equal(canDrawFaces(page(() => null)), false, "no WebGL2");
  assert.equal(canDrawFaces(page(() => { throw new Error("blocked"); })), false, "and nothing is thrown on");

  // Left out: each face gives its place and its id to an element that shows nothing.
  const { document } = testWindow();
  document.body.innerHTML = '<wobnimo-mascot id="mascot"></wobnimo-mascot><wobnimo-mascot id="check-face"></wobnimo-mascot>';
  leaveOut(document.querySelectorAll("wobnimo-mascot"), document);
  const placed = [...document.body.children].map((node) => [node.id, { tag: node.localName, id: node.id, hidden: node.hasAttribute("hidden") }]);
  assert.deepEqual(placed, [
    ["mascot", { tag: "span", id: "mascot", hidden: true }],
    ["check-face", { tag: "span", id: "check-face", hidden: true }],
  ]);

  // In the page: asked once; with it the faces are drawn as before, without it every face is left out (run above).
  assert.equal(html.match(/<wobnimo-mascot /g)?.length, 5 + MASCOTS.length, "the five faces and A05's mascots, and no other for the engine to find");
  // The state of a face that was left out is still set, on what took its place: setTutorState finds it by its id (run above).
  // The engine's script runs after the session's, so the faces are gone before it looks for them: the page
  // loads neither itself, and its entry (main.tsx) loads the engine once the session's script has run.
  const loaded = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => src);
  assert.ok(!loaded.includes("app.js") && !loaded.includes("wobnimo.js"));
  const main = await readFile(new URL("../web/src/main.tsx", import.meta.url), "utf8");
  const loads: string[] = [];
  const session = Promise.withResolvers<void>();
  const startSession = runInNewContext(
    `const ENGINE = ${main.match(/\nconst ENGINE = ("[^"]+");/)![1]};\n${functionSource(main, "startSession").replaceAll("import(", "load(")}\nstartSession`,
    { load: (what: string) => (loads.push(what), what === "./app.ts" ? session.promise : Promise.resolve()) },
  );
  startSession();
  assert.deepEqual(loads, ["./app.ts"], "the session's script first");
  session.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(loads, ["./app.ts", "./wobnimo.js"], "then the engine");
  // Without a face its box is not shown, and the dot is: the same as where the engine cannot run.
  assert.match(css, /\.mascot \{\s*display: none;/);
  assert.match(css, /\.ended-face \{\s*display: none;/);
  assert.match(css, /\.tutor\.has-mascot \.orb \{\s*display: none;\s*\}/);
});
