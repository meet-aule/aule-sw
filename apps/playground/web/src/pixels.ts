// Aule's face in pixel art. The mascot is the same one, drawn by the same
// engine; here it is only drawn small, about SPRITE pixels a side, and shown
// enlarged a whole number of times, so each of its pixels is a square the eye
// can count. The page's #flat filter brings its shading down to a few tones
// and the style sheet outlines it a pixel wide. The arithmetic is pure, so the
// tests import it as it is.

import type { CharacterSpec, Mascot } from "wobnimo";
import type { WobnimoMascotElement } from "wobnimo/element";

// In a browser without WebGL the face ID belongs to the span created by leaveOut.
export type FaceElement = HTMLElement & Partial<Pick<WobnimoMascotElement, "mascot" | "spec">>;

/** About how many pixels a side the face is drawn with. */
export const SPRITE = 80;
// Under this many, a face is a smudge: it is drawn as the engine draws it.
const FEWEST = 48;
// The mascot's canvas has at most this many pixels for each of the page's.
const FINEST = 2;

/**
 * How to show a face in a box `box` pixels a side, on a screen with `ratio`
 * of its own pixels for each of the page's: the `side` it is drawn at, how
 * many `times` it is enlarged, and the width of a `line` one of its pixels
 * wide. Null where the box is too small for pixels to read.
 */
export function pixelsFor(box: number, ratio = 1) {
  const fine = Math.min(Math.max(ratio || 1, 1), FINEST);
  let times = Math.round((box * fine) / SPRITE);
  if (times < 2) times = (box * fine) / 2 >= FEWEST ? 2 : 0;
  if (!times) return null;
  return { side: Math.floor(box / times), times, line: 1 / fine };
}

/** What the engine draws every face with: one canvas for all of them, which it keeps to itself (wobnimo 0.2.0). */
interface Engine {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  parallel: unknown;
  programs: Map<unknown, unknown>;
}

const engineOf = (mascot: object) => (mascot as { renderer?: { gpu?: Engine } }).renderer?.gpu;

/** How long a browser that took the engine's context away has to give it back: twice as long each time after. */
export const RESTORE_WAIT_MS = 2_000;
const losses = new WeakMap<Engine, { since: number | null; wait: number }>();

/**
 * Whether the engine can draw `mascot` now. A browser may take its context away
 * at any time (a phone short of memory, a page that was in the background),
 * and the engine then copies an empty canvas over each face: Aule was gone from
 * the middle of a session, with its shadow left on the ground. Not drawn
 * meanwhile, a face keeps its last picture. Not every browser gives the context
 * back, so after a while the engine is given another.
 */
function canDraw(mascot: object, now: number) {
  const engine = engineOf(mascot);
  if (!engine) return true;
  const loss = losses.get(engine) ?? { since: null, wait: RESTORE_WAIT_MS };
  if (!engine.gl.isContextLost()) {
    loss.since = null;
    return true;
  }
  losses.set(engine, loss);
  loss.since ??= now;
  if (now - loss.since < loss.wait) return false;
  loss.wait *= 2;
  const renewed = renew(engine);
  loss.since = renewed ? null : now;
  return renewed;
}

/** Gives the engine a canvas and a context as those it makes for itself. False where the browser has none to give. */
function renew(engine: Engine) {
  const canvas = engine.canvas.ownerDocument.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "high-performance",
  });
  if (!gl || gl.isContextLost()) return false;
  gl.enable(gl.SCISSOR_TEST);
  gl.clearColor(0, 0, 0, 0);
  engine.canvas = canvas;
  engine.gl = gl;
  engine.parallel = gl.getExtension("KHR_parallel_shader_compile");
  // The shaders were the lost context's: each is made ready again when its face is drawn.
  engine.programs.clear();
  return true;
}

/** Before a face is built again: the engine throws when it has no context to build it on. */
function revive(face: FaceElement) {
  const engine = face.mascot && engineOf(face.mascot);
  if (engine?.gl.isContextLost()) renew(engine);
}

/**
 * Has `mascot` drawn with all its pixels while `inPixels()` says it is shown in
 * them, and not at all while the engine has nothing to draw it with (canDraw).
 * The engine draws a mascot with fewer pixels when frames come slowly, to keep
 * up, and it takes a browser held at thirty frames a second (a laptop or a
 * tablet saving its battery) for a slow one. A face of SPRITE pixels has
 * nothing to save that way, and with half of them its mouth is gone.
 */
export function drawWhole(mascot: Pick<Mascot, "tick">, inPixels: () => boolean, now = () => performance.now()) {
  const tick = mascot.tick.bind(mascot);
  mascot.tick = (dt, time, quality) => {
    if (canDraw(mascot, now())) tick(dt, time, inPixels() ? 1 : quality);
  };
}

/**
 * Whether this browser can draw a face. The mascot's engine draws with WebGL2
 * and throws where there is none, so the page asks first: for a context like
 * the engine's, which is given back at once.
 */
export function canDrawFaces(doc = document) {
  try {
    const gl = doc.createElement("canvas").getContext("webgl2", { antialias: false, depth: false, stencil: false });
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

/**
 * Takes the faces out of a page that cannot draw them, before the engine finds
 * them: each gives its place and its id to an element that shows nothing, so
 * the engine has no face to build, and what sets a face's state still has one
 * to set. Their boxes stay as they are without a face: not shown.
 */
export function leaveOut(faces: Iterable<Element>, doc = document) {
  for (const face of faces) {
    const absent = doc.createElement("span");
    absent.id = face.id;
    absent.hidden = true;
    face.replaceWith(absent);
  }
}

/**
 * Gives a face that pixelate() keeps another character (a mascot of
 * mascots.js). The engine builds the face again for it, with a mascot of its
 * own, which is drawn whole in pixels as the first one was; its state stays.
 */
export function dress(face: WobnimoMascotElement, spec: CharacterSpec | null | undefined) {
  if (!spec || face.spec === spec) return;
  revive(face);
  face.spec = spec;
  const box = face.parentElement;
  if (box && face.mascot) drawWhole(face.mascot, () => box.classList.contains("pixels"));
}

/**
 * Has a face drawn while `on`, and not at all while not: stopped, it keeps the
 * frame it has, which costs the browser nothing more (faces.js says when).
 * Where the engine built no face there is none to stop.
 */
export function run(face: FaceElement | null, on: boolean) {
  const mascot = face?.mascot;
  if (!mascot) return;
  if (on) mascot.play();
  else mascot.pause();
}

/**
 * Has a face drawn again from rest. The engine builds it again for the
 * character it has, as dress() has it built for another: with a mascot of its
 * own, drawn whole in pixels, which moves until it is stopped (run). Drawn
 * once and stopped, it is a still that rests as the other stills do, not as it
 * was caught moving, and has the pixels of its box as the box is now.
 */
export function redraw(face: FaceElement | null) {
  const spec = face?.mascot ? face.spec : null;
  if (!face || !spec) return;
  revive(face);
  face.spec = spec;
  const box = face.parentElement;
  if (box && face.mascot) drawWhole(face.mascot, () => box.classList.contains("pixels"));
}

/**
 * Keeps a face in pixels as its box changes size. The face is the only child
 * of its box, and already has the character it will keep. `fitted` is told
 * each time the box has another size to show the face in, so that a face
 * which is not drawn every frame (faces.js) is drawn again for it. A box that
 * is not showing has no size, and one that shows again as it was has the
 * frame it had.
 */
export function pixelate(face: WobnimoMascotElement, fitted = () => {}) {
  const box = face.parentElement;
  if (!box) return;
  if (face.mascot) drawWhole(face.mascot, () => box.classList.contains("pixels"));
  let last = 0;
  const fit = () => {
    const side = Math.min(box.clientWidth, box.clientHeight);
    const pixels = pixelsFor(side, globalThis.devicePixelRatio);
    box.classList.toggle("pixels", Boolean(pixels));
    if (pixels) {
      box.style.setProperty("--side", `${pixels.side}px`);
      box.style.setProperty("--times", String(pixels.times));
      box.style.setProperty("--line", `${pixels.line}px`);
    }
    if (!side || side === last) return;
    last = side;
    fitted();
  };
  new ResizeObserver(fit).observe(box);
  fit();
}
