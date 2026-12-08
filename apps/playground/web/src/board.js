import { changedDiagramParts, resizePerimeter, sceneOf, visualOf } from "./board-scene.js";

// structuredClone is Safari 15.4 and later. A drawing came as JSON, so JSON copies it the same.
const copy = typeof structuredClone === "function" ? (value) => structuredClone(value) : (value) => JSON.parse(JSON.stringify(value));

// A selection belongs to this session and revision, including when reviewing an older step.
export class Board {
  #drawing;
  #revision;
  #enabled = false;

  constructor({ visible, canApply, paint, language, display, reviewed = () => null, changed = () => {}, pause = () => {}, resume = () => {} }) {
    this.visible = visible;
    this.canApply = canApply;
    this.reviewed = reviewed;
    this.changed = changed;
    this.pause = pause;
    this.resume = resume;
    this.display = display;
    this.paint = paint;
    this.language = language;
    this.reset();
  }

  reset() {
    this.#drawing = { visual: null, scene: null, point: null };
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
    if (!frame?.editable || !this.visible()) return;
    this.resume(frame);
    const { visual, scene, point } = frame;
    this.#drawing = copy({ visual, scene, point });
    this.changed();
  }

  enable() {
    if (this.#enabled) return;
    this.#enabled = true;
    const { visual, scene } = this.#drawing;
    if (scene) this.paint(copy(visual), this.#options());
    if (visual) this.changed();
  }

  #options() {
    const { scene, point } = this.#drawing;
    return this.#enabled && scene ? { mark: scene.mark, point, language: this.language() } : undefined;
  }

  frame(editable) {
    if (!this.#drawing.visual) return null;
    return { ...copy(this.#drawing), options: this.#options(), editable: Boolean(editable && this.#drawing.scene) };
  }

  // Scripted exercises and existing show calls go through the same surface.
  replace(visual) {
    const scene = sceneOf(visual);
    const options = this.#enabled && scene ? { language: this.language(), point: null } : undefined;
    this.#commitDrawing(visual, scene, null, options);
  }

  #commitDrawing(visual, scene, point, options) {
    const drawing = copy({ visual, scene, point });
    this.paint(visual, options);
    // A failed paint leaves the tutor and the learner on the preceding revision.
    this.#drawing = drawing;
    this.interrupt();
    this.changed();
  }

  adjustWidth(width) {
    if (!this.visible() || this.reviewed()) return;
    const scene = resizePerimeter(this.#drawing.scene, width);
    if (scene !== this.#drawing.scene) this.replace(scene);
  }

  view() {
    if (!this.visible()) return null;
    const { scene, point } = this.reviewed() ?? this.#drawing;
    return { revision: this.#revision, scene: copy(scene), point };
  }

  handle(message) {
    this.enable();
    if (message.read === true) return { view: this.view() };
    if (!this.visible() || !this.canApply() || this.reviewed() || message.expect !== this.#revision) return { applied: false, view: this.view() };
    if (message.replace) {
      this.display(message.replace);
      return { applied: true, view: this.view() };
    }
    const scene = message.scene;
    const visual = visualOf(scene, message.keepPoint ? this.#drawing.visual : null);
    if (!visual) return { applied: false, view: this.view() };
    const point = message.keepPoint ? this.#drawing.point : null;
    const drawParts = changedDiagramParts(scene, this.#drawing.scene);
    this.#commitDrawing(visual, scene, point, { mark: scene.mark, point, language: this.language(), drawParts });
    return { applied: true, view: this.view() };
  }

  selectPart(part) {
    if (!this.#enabled || !this.#drawing.scene || !this.visible() || this.reviewed()) return false;
    if (this.#drawing.point !== part) {
      this.#drawing.point = part;
      this.interrupt();
      this.changed();
    }
    return true;
  }
}
