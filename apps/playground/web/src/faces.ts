// Which of the page's faces are drawn, and when. A face is a mascot of the
// engine's, shown in pixels (pixels.js). Each time one is drawn the browser
// runs the engine's shader for it, and the first time it also makes that
// shader ready, which takes far longer. Where a browser draws WebGL without a
// graphics chip (an old laptop or tablet, a virtual machine, the browsers the
// tests run in), A05 with its five tiles and its check painted nothing for
// seconds, its six faces being first drawn in one frame, and then moved
// slowly, every face being drawn again each frame. So:
//
// - a face is drawn only while a screen it is on shows, and only once that
//   screen has painted, so that its first frame does not hold the screen back;
// - of A05's tiles one moves, the chosen mascot's. The others are stills: each
//   drawn once, at rest, and left at that frame, which costs nothing more;
// - the stills are drawn one at a time, the next when the last is drawn.
//
// The engine itself stops drawing a face that is off the screen, but only once
// it has built it and the browser has said so; and it holds a face still for
// someone who asked for less motion. Neither changes here: a face that is
// stopped is asked for nothing, and one that moves moves as the engine has it.
// Nothing here touches the page but through what it is given, so the tests
// import it as it is.
import type { Mascot } from "wobnimo";
import { redraw, run, type FaceElement } from "./pixels.ts";

/** A still not drawn this long after its turn came lets the next be drawn: its shader may never be made. */
export const STILL_WAIT_MS = 10_000;

interface FaceControls {
  screens: Record<string, string[]>;
  tiles?: string[];
  tilesOn?: string | null;
  find: (id: string) => FaceElement | null;
  frame?: (work: () => void) => void;
  later?: (work: () => void, ms: number) => void;
}

export class Faces {
  #screens;
  #tiles;
  #tilesOn;
  #find;
  #frame;
  #later;
  // The screen showing, and the one whose faces are drawn: the same, once it has painted.
  #showing: string | null = null;
  #drawn: string | null = null;
  // Of the tiles: the one that moves, those to draw as stills in turn, and those being drawn, not stopped yet.
  #moving: string | null = null;
  #firstTile: { mascot: Mascot; turn: number } | null = null;
  #stills: string[] = [];
  #drawing = new Set<string>();
  // The turn the next still waits for (0 for none) of the turns so far, and whether a frame is asked for.
  #waits = 0;
  #turns = 0;
  #asked = false;

  /**
   * `screens`: the screens each face is on, by the face's id. `tiles`: the ids
   * of the tiles' faces, all on the screen `tilesOn`. `find`: the element with
   * an id, or null. `frame` and `later`: the browser's requestAnimationFrame
   * and setTimeout.
   */
  constructor({
    screens,
    tiles = [],
    tilesOn = null,
    find,
    frame = (work) => requestAnimationFrame(work),
    later = (work, ms) => setTimeout(work, ms),
  }: FaceControls) {
    this.#screens = Object.entries(screens);
    this.#tiles = tiles;
    this.#tilesOn = tilesOn;
    this.#find = find;
    this.#frame = frame;
    this.#later = later;
  }

  /** A screen shows: its faces are drawn once it has painted, so their first frames do not hold its own back. */
  show(screen: string) {
    this.#showing = screen;
    this.#drawn = null;
    this.draw();
    // A frame, and then what follows it: by then the browser has painted the screen.
    this.#frame(() =>
      this.#later(() => {
        if (this.#showing !== screen) return;
        this.#drawn = screen;
        this.draw();
      }, 0),
    );
  }

  /** The screen showing gave way to another: its faces are not drawn. A still not drawn yet is, when it shows again. */
  hide() {
    this.#showing = null;
    this.#drawn = null;
    this.#stills.unshift(...this.#drawing);
    this.#drawing.clear();
    this.#waits = 0;
    this.draw();
  }

  /** The tile that moves from now on. The one that did is drawn again, to rest as the other stills do. */
  move(id: string) {
    const before = this.#moving;
    this.#moving = id;
    if (before !== id && this.#firstTile?.turn === this.#waits) this.#pass(this.#waits);
    if (before && before !== id) this.#want(before, true);
    this.draw();
  }

  /** A tile's box has another size: its still is drawn again, for that size. The tile that moves is drawn anyway. */
  still(id: string) {
    this.#want(id, false);
  }

  /**
   * Has each face drawn or not, as the screen that shows and the tile that
   * moves have it. Also for when the engine has built a face, which it builds
   * moving.
   */
  draw() {
    for (const [id, screens] of this.#screens) run(this.#find(id), this.#drawn !== null && screens.includes(this.#drawn));
    const shown = this.#tilesShow();
    for (const id of this.#tiles) run(this.#find(id), shown && (id === this.#moving || this.#drawing.has(id)));
    if (shown) this.#next();
  }

  #tilesShow() {
    return this.#drawn !== null && this.#drawn === this.#tilesOn;
  }

  /** Asks for a tile's still, before the others (`first`) or after them, unless it moves or is asked for already. */
  #want(id: string, first: boolean) {
    if (id === this.#moving || this.#drawing.has(id) || this.#stills.includes(id)) return;
    if (first) this.#stills.unshift(id);
    else this.#stills.push(id);
    this.#next();
  }

  /** Starts the next still in the next frame: one frame, however many asked. */
  #next() {
    if (this.#asked) return;
    this.#asked = true;
    this.#frame(() => {
      this.#asked = false;
      this.#step();
    });
  }

  /**
   * Starts the next still, if the tiles show and no other is waited for: its
   * face is built again and moves until its first frame is drawn, and is
   * stopped there.
   */
  #step() {
    if (!this.#tilesShow() || this.#waits) return;
    // Compiling another character's shader can hold up the first picture of
    // the chosen mascot on a slow GPU. Give it the first turn, with the same
    // timeout as a still when the driver never produces a frame.
    const selected = this.#moving === null ? null : this.#find(this.#moving)?.mascot;
    if (this.#stills.length && selected?.ready === false && this.#firstTile?.mascot !== selected) {
      const turn = ++this.#turns;
      this.#firstTile = { mascot: selected, turn };
      this.#waits = turn;
      selected.on("ready", () => this.#pass(turn));
      this.#later(() => this.#pass(turn), STILL_WAIT_MS);
      return;
    }
    let next = this.#stills.shift();
    while (next !== undefined && next === this.#moving) next = this.#stills.shift();
    const id = next;
    if (id === undefined) return;
    const face = this.#find(id);
    redraw(face);
    const mascot = face?.mascot;
    // No face to draw (the engine built none): the next.
    if (!mascot) return this.#next();
    const turn = ++this.#turns;
    this.#waits = turn;
    this.#drawing.add(id);
    mascot.on("ready", () => {
      this.#drawing.delete(id);
      // Chosen while it was drawn, it is the tile that moves, and goes on.
      if (id !== this.#moving) mascot.pause();
      this.#pass(turn);
    });
    this.#later(() => this.#pass(turn), STILL_WAIT_MS);
  }

  /** The still of a turn is drawn, or has had its time (it is stopped whenever it is drawn): the next may start. */
  #pass(turn: number) {
    if (this.#waits !== turn) return;
    this.#waits = 0;
    this.#next();
  }
}
