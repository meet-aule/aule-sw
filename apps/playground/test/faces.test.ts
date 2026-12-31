// Which faces are drawn, and when (web/src/faces.ts): a face only while its
// screen shows and once that screen has painted, of A05's tiles only the chosen
// one moving, the others stills drawn one at a time; and how pixels.ts stops a
// face, draws it again from rest, and says when its box has another size. The
// engine and the browser are stood in for: test/browser/mascots.spec.ts runs
// the page itself in browsers.
import assert from "node:assert/strict";
import { pageScript, statementSource } from "./support/page-code.ts";
import { test } from "node:test";

import { pixelFace, testFace } from "./support/face.ts";
import { rex } from "../web/src/characters/rex.ts";
import { Faces, STILL_WAIT_MS } from "../web/src/faces.ts";
import { MASCOTS } from "../web/src/mascots.ts";
import { pixelate, redraw, run } from "../web/src/pixels.ts";

const [html, app, css, own] = await Promise.all(["index.html", "app.ts", "style.css", "faces.ts"].map(pageScript));

const SCREENS = { "entry-face": ["p01", "p03"], "check-face": ["a05"], mascot: ["session"], "ended-face": ["session-end"], "sign-face": ["days-sign"] };
const TILES = MASCOTS.map((id) => `pet-${id}`);
// One frame to prepare each still and one to draw it, plus the initial screen paint.
const DRAW_ALL = 2 * TILES.length + 2;

/**
 * The page's faces with stand-ins for the engine and the browser. A face is
 * built again, moving, each time it is given a character, as the engine's
 * element builds it; its mascot is drawn in a frame if it moves, its screen
 * shows and its shader is made, and says so the first time. A frame runs the
 * engine's turn first, as its loop asked first, then what the page asked for;
 * what was put off follows the frame, as it follows the browser's painting.
 */
function page({ screens = SCREENS, tiles = TILES, built = true } = {}) {
  // The screens each face is on: the tiles are A05's.
  const on: Record<string, string[]> = { ...screens, ...Object.fromEntries(tiles.map((id) => [id, ["a05"]])) };
  const state = {
    screen: null as string | null, now: 0, asked: [] as (() => void)[],
    put: [] as { work(): void; at: number }[], unmade: new Set<string>(), drawn: [] as string[],
  };
  function build(id: string) {
    const heard: (() => void)[] = [];
    return {
      moves: true,
      ready: false,
      frames: 0,
      play() {
        this.moves = true;
      },
      pause() {
        this.moves = false;
      },
      on(event: string, listener: () => void) {
        assert.equal(event, "ready");
        heard.push(listener);
      },
      tick() {},
      frame() {
        if (!this.moves || !state.screen || !on[id].includes(state.screen) || state.unmade.has(id)) return;
        this.frames += 1;
        state.drawn.push(id);
        if (this.ready) return;
        this.ready = true;
        for (const listener of heard) listener();
      },
    };
  }
  function element(id: string) {
    const face = {
      id,
      parentElement: { classList: { contains: () => true } },
      builds: 0,
      mascot: null as ReturnType<typeof build> | null,
      character: { id },
      get spec() {
        return this.character;
      },
      set spec(character) {
        this.character = character;
        this.builds += 1;
        this.mascot = build(id);
      },
    };
    if (built) face.spec = face.character;
    return face;
  }
  const elements = new Map(Object.keys(on).map((id) => [id, element(id)]));
  const faces = new Faces({
    screens,
    tiles,
    tilesOn: "a05",
    find: (id) => elements.has(id) ? testFace(elements.get(id)!) : null,
    frame: (work) => state.asked.push(work),
    later: (work, ms) => state.put.push({ work, at: state.now + ms }),
  });
  /** What was put off and is due, in the order it was put off. */
  const due = () => {
    for (;;) {
      const next = state.put.findIndex(({ at }) => at <= state.now);
      if (next === -1) return;
      state.put.splice(next, 1)[0].work();
    }
  };
  return {
    faces,
    state,
    face(id: string) {
      const face = elements.get(id);
      assert.ok(face?.mascot, id);
      return { builds: face.builds, mascot: face.mascot };
    },
    /** The screen changes as screens.ts has it: the one that showed is told first, if it has faces. */
    go(screen: string) {
      const faced = (name: string) => Object.values(on).flat().includes(name);
      if (state.screen && state.screen !== screen && faced(state.screen)) faces.hide();
      state.screen = screen;
      if (faced(screen)) faces.show(screen);
    },
    /** One frame, and what follows it: the faces drawn in it, by id. */
    frame() {
      state.now += 16;
      state.drawn = [];
      const asked = state.asked.splice(0);
      for (const face of elements.values()) face.mascot?.frame();
      for (const work of asked) work();
      due();
      return state.drawn;
    },
    /** Time passes with no frame the page asked for running: only what was put off. */
    wait(ms: number) {
      state.now += ms;
      due();
    },
    moving: () => [...elements.values()].filter((face) => face.mascot?.moves).map((face) => face.id),
  };
}

test("a face is drawn only while a screen it is on shows, and only once that screen has painted", () => {
  const { faces, face, go, frame, moving } = page();
  // As the engine builds them every face moves; told so, the page stops all but those of the screen showing.
  assert.equal(moving().length, Object.keys(SCREENS).length + TILES.length);
  faces.draw();
  assert.deepEqual(moving(), [], "no screen shows yet");

  go("p01");
  assert.deepEqual(moving(), [], "the entry has not painted");
  // The first frame is the screen's own: its face is drawn in the next, and from then on.
  assert.deepEqual(frame(), []);
  assert.deepEqual(moving(), ["entry-face"]);
  assert.deepEqual(frame(), ["entry-face"]);
  assert.deepEqual(frame(), ["entry-face"]);

  // The code step has the same panel beside it: the face goes on, a frame after it shows.
  go("p03");
  assert.deepEqual(moving(), []);
  assert.deepEqual(frame(), []);
  assert.deepEqual(frame(), ["entry-face"]);

  // A screen with no face (the home): none is drawn.
  go("home");
  assert.deepEqual(moving(), []);
  assert.deepEqual(frame(), []);
  assert.deepEqual(frame(), []);

  // The session and its farewell: each its own face, and never the other's.
  go("session");
  frame();
  assert.deepEqual(frame(), ["mascot"]);
  go("session-end");
  frame();
  assert.deepEqual(frame(), ["ended-face"]);
  assert.equal(face("check-face").mascot.frames, 0, "A05's check was never on a screen that showed");
});

test("a screen that gives way before it has painted has none of its faces drawn, whatever was put off for it", () => {
  const { go, frame, moving, state } = page();
  go("p01");
  // The frame it asked for runs after the home took its place.
  const asked = state.asked.splice(0);
  go("home");
  for (const work of asked) work();
  frame();
  assert.deepEqual(moving(), []);
});

test("the selected mascot gets its first picture before the other tiles compile their shaders", () => {
  const { faces, face, go, frame, state } = page();
  faces.move("pet-cuy");
  state.unmade.add("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  for (let n = 0; n < 6; n++) frame();
  assert.equal(face("pet-rex").mascot.frames, 0);
  // Selecting another mascot releases the wait, even if the original shader never finishes.
  faces.move("pet-hop");
  for (let n = 0; n < DRAW_ALL; n++) frame();
  assert.ok(face("pet-hop").mascot.ready);
  state.unmade.clear();
  for (let n = 0; n < DRAW_ALL; n++) frame();
  assert.ok(face("pet-rex").mascot.ready);
});

test("a selected shader that never becomes ready eventually releases the other tiles", () => {
  const { faces, face, go, frame, wait, state } = page();
  faces.move("pet-cuy");
  state.unmade.add("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  for (let n = 0; n < 6; n++) frame();
  assert.equal(face("pet-rex").mascot.ready, false);
  wait(STILL_WAIT_MS);
  for (let n = 0; n < DRAW_ALL; n++) frame();
  assert.equal(face("pet-cuy").mascot.ready, false);
  for (const id of TILES.slice(1)) assert.ok(face(id).mascot.ready, id);
});

test("of A05's tiles the chosen one moves; the others are stills, each drawn once, at rest, one at a time", () => {
  const { faces, face, go, frame, moving } = page();
  faces.draw();
  // As the page has it: the latest mascot is worn before A05 shows, and each tile's box says its size once it shows.
  faces.move("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  assert.deepEqual(moving(), [], "nothing moves before A05 has painted");

  const frames = [];
  for (let n = 0; n < DRAW_ALL; n += 1) frames.push(frame());
  // A05's own frame first; then its check and the chosen tile, and one still's only frame at a time, in the tiles' order.
  assert.deepEqual(frames[0], []);
  assert.deepEqual(frames[1], ["check-face", "pet-cuy"]);
  const stills = frames.flatMap((drawn) => drawn.filter((id) => id !== "check-face" && id !== "pet-cuy"));
  assert.deepEqual(stills, TILES.filter(id => id !== "pet-cuy"));
  for (const drawn of frames) assert.ok(drawn.filter((id) => id !== "check-face" && id !== "pet-cuy").length <= 1, `one still a frame: ${drawn}`);
  // From then on only the check and the chosen tile cost a frame.
  assert.deepEqual(frames.at(-1), ["check-face", "pet-cuy"]);
  assert.deepEqual(moving(), ["check-face", "pet-cuy"]);
  for (const id of TILES.filter(id => id !== "pet-cuy")) {
    assert.equal(face(id).mascot.frames, 1, `${id} is drawn once`);
    assert.equal(face(id).mascot.ready, true);
  }
  // The chosen tile's face is the one the engine built: it was not built again.
  assert.equal(face("pet-cuy").builds, 1);
});

test("a tap on another tile: it moves at once, keeping the hop the tap gave it, and the one that moved rests again", () => {
  const { faces, face, go, frame, moving } = page();
  faces.draw();
  faces.move("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  for (let n = 0; n < DRAW_ALL; n += 1) frame();
  const tapped = face("pet-hop").mascot;
  const moved = face("pet-cuy").mascot;
  assert.ok(moved.frames > 1, "the cuy moved");

  faces.move("pet-hop");
  // The same mascot the tap poked goes on from its still, at once.
  assert.equal(face("pet-hop").mascot, tapped);
  assert.deepEqual(moving(), ["check-face", "pet-hop"]);
  // The cuy stopped as it was caught; in the frames that follow it is built again and drawn once, at rest.
  const frames = [frame(), frame(), frame(), frame()];
  assert.notEqual(face("pet-cuy").mascot, moved, "built again");
  assert.equal(face("pet-cuy").mascot.frames, 1);
  assert.equal(frames.flat().filter((id) => id === "pet-cuy").length, 1);
  assert.deepEqual(moving(), ["check-face", "pet-hop"]);
  // The other stills are as they were: nothing asked for them.
  for (const id of ["pet-rex", "pet-miso", "pet-bao"]) assert.equal(face(id).mascot.frames, 1, id);

  // Chosen again and again, the tile that moves is the last one, and each one left rests.
  faces.move("pet-rex");
  faces.move("pet-bao");
  for (let n = 0; n < 8; n += 1) frame();
  assert.deepEqual(moving(), ["check-face", "pet-bao"]);
  for (const id of ["pet-cuy", "pet-rex", "pet-miso", "pet-hop"]) assert.equal(face(id).mascot.moves, false, id);
  // Choosing the one that moves already asks for nothing.
  const builds = TILES.map((id) => face(id).builds);
  faces.move("pet-bao");
  for (let n = 0; n < 4; n += 1) frame();
  assert.deepEqual(TILES.map((id) => face(id).builds), builds);
});

test("a tile chosen while its still is being drawn goes on moving, and the others are drawn after it", () => {
  const { faces, face, go, frame, moving } = page();
  faces.draw();
  faces.move("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  // A05's own frame, then the chosen tile's, after which the dinosaur's still is started: not drawn yet.
  frame();
  frame();
  assert.equal(face("pet-rex").builds, 2);
  assert.equal(face("pet-rex").mascot.ready, false);
  faces.move("pet-rex");
  for (let n = 0; n < DRAW_ALL; n += 1) frame();
  assert.deepEqual(moving(), ["check-face", "pet-rex"]);
  assert.ok(face("pet-rex").mascot.frames > 1, "it was not stopped at its first frame");
  for (const id of ["pet-cuy", "pet-miso", "pet-hop", "pet-bao"]) assert.equal(face(id).mascot.frames, 1, id);
});

test("a still whose shader is not made lets the next be drawn after a while, and is stopped when it is drawn at last", () => {
  const { faces, face, go, frame, wait, moving, state } = page();
  faces.draw();
  faces.move("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  state.unmade.add("pet-rex");
  for (let n = 0; n < DRAW_ALL; n += 1) frame();
  // The dinosaur's turn came first: while it is waited for, no other still is started.
  for (const id of ["pet-miso", "pet-hop", "pet-bao"]) assert.equal(face(id).mascot.frames, 0, id);
  assert.deepEqual(moving(), ["check-face", "pet-cuy", "pet-rex"]);

  wait(STILL_WAIT_MS);
  for (let n = 0; n < DRAW_ALL; n += 1) frame();
  for (const id of ["pet-miso", "pet-hop", "pet-bao"]) assert.equal(face(id).mascot.frames, 1, id);
  // It still waits for its shader, and is drawn once when it has it.
  assert.deepEqual(moving(), ["check-face", "pet-cuy", "pet-rex"]);
  state.unmade.clear();
  frame();
  frame();
  assert.equal(face("pet-rex").mascot.frames, 1);
  assert.deepEqual(moving(), ["check-face", "pet-cuy"]);
});

test("A05 left while its stills are drawn: nothing is drawn until it shows again, and then what was left", () => {
  const { faces, face, go, frame, moving } = page();
  faces.draw();
  faces.move("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  // A05's frame, the chosen tile's, the dinosaur's still started and drawn.
  for (let n = 0; n < 4; n += 1) frame();
  assert.equal(face("pet-rex").mascot.frames, 1);
  const left = ["pet-miso", "pet-hop", "pet-bao"].filter((id) => face(id).mascot.frames === 0);
  assert.ok(left.length >= 2, "some are not drawn yet");

  go("home");
  assert.deepEqual(moving(), []);
  for (let n = 0; n < 6; n += 1) assert.deepEqual(frame(), []);

  go("a05");
  for (let n = 0; n < DRAW_ALL; n += 1) frame();
  assert.deepEqual(moving(), ["check-face", "pet-cuy"]);
  for (const id of TILES.filter(id => id !== "pet-cuy")) assert.equal(face(id).mascot.frames, 1, id);
  // The dinosaur's still was drawn before A05 was left: it is as it was, not drawn again.
  assert.equal(face("pet-rex").builds, 2);
});

test("a tile whose box has another size has its still drawn again; the tile that moves is drawn anyway", () => {
  const { faces, face, go, frame } = page();
  faces.draw();
  faces.move("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  for (let n = 0; n < DRAW_ALL; n += 1) frame();
  const builds = Object.fromEntries(TILES.map((id) => [id, face(id).builds]));

  // The phone is turned: every box says so.
  for (const id of TILES) faces.still(id);
  // Asked twice before it is drawn, a still is drawn once.
  faces.still("pet-bao");
  for (let n = 0; n < DRAW_ALL; n += 1) frame();
  assert.equal(face("pet-cuy").builds, builds["pet-cuy"], "the one that moves is not built again");
  for (const id of TILES.filter(id => id !== "pet-cuy")) {
    assert.equal(face(id).builds, builds[id] + 1, id);
    assert.equal(face(id).mascot.frames, 1, id);
    assert.equal(face(id).mascot.moves, false, id);
  }
});

test("where the engine built no face, nothing is asked of one", () => {
  // A browser with no WebGL2 (the faces are left out), or the engine's script not there yet.
  const { faces, go, frame, moving } = page({ built: false });
  faces.draw();
  faces.move("pet-cuy");
  go("a05");
  for (const id of TILES) faces.still(id);
  for (let n = 0; n < 8; n += 1) assert.deepEqual(frame(), []);
  assert.deepEqual(moving(), []);
  // And an id the page has no element for.
  const none = new Faces({ screens: { gone: ["a05"] }, tiles: ["pet-gone"], tilesOn: "a05", find: () => null, frame: (work) => work(), later: (work) => work() });
  none.move("pet-gone");
  none.still("pet-gone");
  none.show("a05");
  none.hide();
});

test("pixels.ts stops a face and has it move again, and draws one again from rest for the character it has", () => {
  const calls: string[] = [];
  const mascot = { play: () => calls.push("play"), pause: () => calls.push("pause") };
  run(testFace({ mascot }), false);
  run(testFace({ mascot }), true);
  assert.deepEqual(calls, ["pause", "play"]);
  // No face built, or no element: nothing to stop.
  run(testFace({}), false);
  run(null, true);

  // Drawn again: the element builds its mascot again for the same character, and that one too is drawn whole in pixels.
  const { face, given, qualities } = pixelFace(rex);
  const old = face.mascot;
  redraw(face);
  assert.deepEqual(given, ["rex"]);
  assert.ok(face.mascot);
  assert.notEqual(face.mascot, old);
  face.mascot.tick(1 / 30, 1, 0.55);
  assert.deepEqual(qualities, [1]);
  // A face the engine did not build has nothing to draw again.
  const absent = testFace({ mascot: null, get spec() { return rex; }, set spec(character) { given.push(character.id); } });
  redraw(absent);
  redraw(null);
  assert.deepEqual(given, ["rex"]);
});

test("a face's box says each size it has to be shown in, once, and none while it is not showing", () => {
  const observed: [Element, () => void][] = [];
  const before = { ResizeObserver: globalThis.ResizeObserver, devicePixelRatio: globalThis.devicePixelRatio };
  globalThis.ResizeObserver = class {
    fit: ResizeObserverCallback;
    constructor(fit: ResizeObserverCallback) {
      this.fit = fit;
    }
    disconnect() {}
    unobserve() {}
    observe(box: Element) {
      observed.push([box, () => this.fit([], this)]);
    }
  };
  globalThis.devicePixelRatio = 1;
  try {
    const classes = new Set<string>();
    const style: Record<string, string> = {};
    const box = {
      clientWidth: 0,
      clientHeight: 0,
      classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)), contains: (name: string) => classes.has(name) },
      style: { setProperty: (name: string, value: string) => (style[name] = value) },
    };
    let fitted = 0;
    pixelate(testFace({ parentElement: box, mascot: null }), () => (fitted += 1));
    const [[seen, fit]] = observed;
    assert.equal(seen, box);
    // A05 is not showing: its tiles have no size, and nothing is asked.
    assert.equal(fitted, 0);
    // It shows: 96 pixels a side, drawn at 48 and doubled.
    box.clientWidth = box.clientHeight = 96;
    fit();
    assert.equal(fitted, 1);
    assert.ok(classes.has("pixels"));
    assert.deepEqual(style, { "--side": "48px", "--times": "2", "--line": "1px" });
    // The browser says the same size again: the frame the face has is that size's.
    fit();
    assert.equal(fitted, 1);
    // Hidden and shown again as it was: still its frame. Another size: asked again.
    box.clientWidth = box.clientHeight = 0;
    fit();
    assert.ok(!classes.has("pixels"));
    box.clientWidth = box.clientHeight = 96;
    fit();
    assert.equal(fitted, 1);
    box.clientWidth = box.clientHeight = 64;
    fit();
    assert.equal(fitted, 2);
    // A face with nothing to tell (the session's, drawn every frame) is fitted as before.
    pixelate(testFace({ parentElement: box, mascot: null }));
  } finally {
    globalThis.ResizeObserver = before.ResizeObserver;
    globalThis.devicePixelRatio = before.devicePixelRatio;
  }
});

test("the page draws each face on the screens it is on, and A05's tiles as its mascots", () => {
  // The screens app.ts names for each face are the ones the page has it on.
  const named = app.match(/\nconst FACE_SCREENS = (\{[^\n]*\});\n/)?.[1];
  assert.ok(named, "app.ts's FACE_SCREENS");
  const screens = Function(`return (${named});`)();
  assert.deepEqual(screens, SCREENS);
  // The screen a face is in: the last one that opens before it, if it has not closed (a screen has sections of its own).
  const sectionOf = (id: string) => {
    const at = html.indexOf(`<wobnimo-mascot id="${id}"`);
    assert.ok(at > 0, id);
    const from = html.slice(html.lastIndexOf('<section class="screen', at), at);
    const open = from.split("<section").length - from.split("</section>").length;
    return open > 0 ? from.match(/^<section class="screen[^"]*" data-screen="([\w-]+)"/)?.[1] : null;
  };
  for (const id of ["check-face", "mascot", "ended-face", "sign-face"] as const) assert.deepEqual(screens[id], [sectionOf(id)], id);
  for (const id of TILES) assert.equal(sectionOf(id), "a05", id);
  // The entry's face is in no screen: a panel the style sheet shows beside the entry and its code step.
  assert.equal(sectionOf("entry-face"), null);
  const beside = [...css.matchAll(/html\[data-screen="([\w-]+)"\] \.entry-picture\.ready/g)].map(([, screen]) => screen);
  assert.deepEqual([...new Set(beside)].sort(), [...screens["entry-face"]].sort());

  // One Faces for them all, told of each of those screens showing and giving way, and of nothing else.
  const wiring = Function("Faces", "FACE_SCREENS", "MASCOTS", "$", `${statementSource(app, "const faces =")}
return faces;`)(
    class { constructor(options: object) { Object.assign(this, options); } }, screens, MASCOTS, (id: string) => id,
  );
  assert.deepEqual(wiring.screens, screens);
  assert.deepEqual(wiring.tiles, MASCOTS.map(id => `pet-${id}`));
  assert.equal(wiring.tilesOn, "a05");
  assert.equal(typeof wiring.find, "function");
  assert.match(
    app,
    /\nfor \(const screen of new Set\(Object\.values\(FACE_SCREENS\)\.flat\(\)\)\) \{\n  onShow\(screen, \(\) => faces\.show\(screen\)\);\n  onHide\(screen, \(\) => faces\.hide\(\)\);\n\}\n/,
  );
  assert.ok(Object.values(screens).flat().includes("a05"), "A05 is one of them, for its tiles");
  // Nothing of it is kept in the browser.
  assert.doesNotMatch(own, /localStorage|sessionStorage|document\.cookie|indexedDB|fetch\(/);
});
