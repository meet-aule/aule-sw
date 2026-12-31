import { changedDiagramParts, resizePerimeter, sceneOf, visualOf } from "./board-scene.ts";

import type { AnswerEnvelope } from "./board-answer.ts";
import type { BoardFrame, BoardScene, RenderOptions, Visual } from "./board-types.ts";

interface BoardControls {
  visible: () => boolean;
  canApply: () => boolean;
  language: () => string;
  paint: (visual: Visual, options?: RenderOptions) => void;
  display: (visual: Visual) => void;
  reviewed?: () => BoardFrame | null;
  changed?: () => void;
  pause?: () => void;
  resume?: (frame: BoardFrame) => void;
  // Leaves the step being gone over for the live board.
  follow?: () => void;
  // Takes the live drawing off the page, with any answer to it. The steps stay.
  clear?: () => void;
  // What the student has answered on the drawing up, when it takes answers (board-answer.ts).
  answer?: () => AnswerEnvelope | null;
  // The tutor did not take the answer it read for the drawing put up at that revision.
  refused?: (revision: string) => void;
}

type BoardRequest = {
  read?: boolean; expect?: string; scene?: BoardScene; keepPoint?: boolean; labelled?: boolean; replace?: Visual; clear?: boolean;
  refused?: { revision: string; reason: string };
};
type Drawing = { visual: Visual | null; scene: BoardScene | null; point: string | null };

// structuredClone is Safari 15.4 and later. A drawing came as JSON, so JSON copies it the same.
function copy<T>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

// A selection belongs to this session and revision, including when reviewing an older step.
export class Board {
  #drawing: Drawing = { visual: null, scene: null, point: null };
  #revision = crypto.randomUUID();
  // The revision the drawing went up with: an answer is for it, however many taps and presses follow.
  #drawn = this.#revision;
  readonly visible;
  readonly canApply;
  readonly reviewed;
  readonly changed;
  readonly pause;
  readonly resume;
  readonly follow;
  readonly clear;
  readonly display;
  readonly paint;
  readonly language;
  readonly answer;
  readonly refused;
  #enabled = false;
  // The step the student took a turn on. One with no parts to point at cannot become the current
  // drawing: it stays in sight until the tutor's answer brings another.
  #askedOn: BoardFrame | null = null;

  constructor({ visible, canApply, paint, language, display, reviewed = () => null, changed = () => {}, pause = () => {}, resume = () => {},
    follow = () => {}, clear = () => {},
    answer = () => null, refused = () => {} }: BoardControls) {
    this.visible = visible;
    this.canApply = canApply;
    this.reviewed = reviewed;
    this.changed = changed;
    this.pause = pause;
    this.resume = resume;
    this.follow = follow;
    this.clear = clear;
    this.display = display;
    this.paint = paint;
    this.language = language;
    this.answer = answer;
    this.refused = refused;
  }

  get drawn() {
    return this.#drawn;
  }

  // The drawing this page has, by the revision it went up with, for the tutor to know whether it
  // is its last one (board-refresh.ts). "" with none.
  get held() {
    return this.#drawing.visual ? this.#drawn : "";
  }

  reset() {
    this.#drawing = { visual: null, scene: null, point: null };
    this.#askedOn = null;
    this.interrupt();
  }

  interrupt() {
    this.#revision = crypto.randomUUID();
  }

  suspend() {
    this.interrupt();
    this.pause();
  }

  // A student asking about an old tutor drawing makes it the current drawing.
  // An engine exercise keeps its original grading state and cannot be resumed here.
  ask() {
    this.suspend();
    const frame = this.reviewed();
    this.#askedOn = frame;
    if (!frame?.editable || !this.visible()) return;
    this.#askedOn = null;
    this.resume(frame);
    const { visual, scene, point } = frame;
    this.#drawing = copy({ visual, scene, point });
    // It is not the tutor's last drawing any more.
    this.#drawn = this.#revision;
    this.changed();
  }

  enable() {
    if (this.#enabled) return;
    this.#enabled = true;
    const { visual, scene } = this.#drawing;
    if (scene && visual) this.paint(copy(visual), this.#options());
    if (visual) this.changed();
  }

  #options() {
    const { scene, point } = this.#drawing;
    return this.#enabled && scene ? { mark: scene.mark, point, language: this.language() } : undefined;
  }

  frame(editable: boolean): BoardFrame | null {
    if (!this.#drawing.visual) return null;
    const { visual, scene, point } = this.#drawing;
    return { ...copy({ visual, scene, point }), options: this.#options(), editable: Boolean(editable && scene) };
  }

  // Scripted exercises and existing show calls go through the same surface.
  replace(visual: Visual) {
    const scene = sceneOf(visual);
    const options = this.#enabled && scene ? { language: this.language(), point: null } : undefined;
    this.#commitDrawing(visual, scene, null, options);
  }

  #commitDrawing(visual: Visual, scene: BoardScene | null, point: string | null, options?: RenderOptions) {
    const drawing = copy({ visual, scene, point });
    this.paint(visual, options);
    // A failed paint leaves the tutor and the learner on the preceding revision.
    this.#drawing = drawing;
    this.interrupt();
    this.#drawn = this.#revision;
    this.changed();
  }

  adjustWidth(width: number) {
    if (!this.visible() || this.reviewed()) return;
    const scene = resizePerimeter(this.#drawing.scene, width);
    if (scene?.kind !== "perimeter" || scene === this.#drawing.scene) return;
    // The student's own width on the tutor's drawing: it is still that drawing.
    const drawn = this.#drawn;
    this.replace(scene);
    this.#drawn = drawn;
  }

  view() {
    if (!this.visible()) return null;
    const { scene, point } = this.reviewed() ?? this.#drawing;
    const answer = this.answer();
    return { revision: this.#revision, scene: copy(scene), point, ...(answer ? { answer: copy(answer) } : {}) };
  }

  handle(message: BoardRequest) {
    this.enable();
    if (message.read === true) return { view: this.view() };
    if (message.refused && typeof message.refused.revision === "string") {
      this.refused(message.refused.revision);
      return { applied: true, view: this.view() };
    }
    const reviewed = this.reviewed();
    if (!this.visible() || !this.canApply() || (reviewed && reviewed !== this.#askedOn) || message.expect !== this.#revision) {
      return { applied: false, view: this.view() };
    }
    if (reviewed) this.follow();
    this.#askedOn = null;
    if (message.clear === true) {
      this.reset();
      this.clear();
      return { applied: true, view: this.view() };
    }
    if (message.replace) {
      this.display(message.replace);
      return { applied: true, view: this.view() };
    }
    const scene = message.scene;
    const visual = visualOf(scene, message.keepPoint ? this.#drawing.visual : null, message.labelled === true);
    if (!scene || !visual) return { applied: false, view: this.view() };
    const point = message.keepPoint ? this.#drawing.point : null;
    const drawParts = changedDiagramParts(scene, this.#drawing.scene);
    this.#commitDrawing(visual, scene, point, { mark: scene.mark, point, language: this.language(), drawParts });
    return { applied: true, view: this.view() };
  }

  selectPart(part: string) {
    if (!this.#enabled || !this.#drawing.scene || !this.visible() || this.reviewed()) return false;
    if (this.#drawing.point !== part) {
      this.#drawing.point = part;
      this.interrupt();
      this.changed();
    }
    return true;
  }
}
