// The room's visible surface. A pointer is a part of the drawing, never a pixel
// coordinate or a transcript. It stays in this tab until the next voice turn reads it.
export const BOARD_RPC = "aule.board.v1";

export function changedDiagramParts(scene, previousScene) {
  if (scene?.kind !== "diagram") return [];
  const previous = previousScene?.kind === "diagram" ? previousScene.items : [];
  return scene.items.filter(item =>
    JSON.stringify(item) !== JSON.stringify(previous.find(old => old.part === item.part))).map(item => item.part);
}

// The opposite side changes by the same amount, keeping both lengths in the
// range the tutor can draw (one through fifty units).
export function perimeterWidths({ startWidth, startHeight }) {
  const sum = startWidth + startHeight;
  return { min: Math.max(1, sum - 50), max: Math.min(50, sum - 1) };
}

function sceneOf(visual) {
  if (visual.kind === "perimeter") {
    const { kind, startWidth, startHeight, width, height, unit } = visual;
    return { kind, startWidth, startHeight, width, height, unit };
  }
  if (visual.kind === "diagram") return visual;
  if (visual.kind === "rectangle" && visual.unit === "cm" &&
      [visual.width, visual.height].every(n => Number.isInteger(n) && n > 0 && n <= 50)) {
    return { kind: "rectangle", width: visual.width, height: visual.height };
  }
  if (["fraction_bars", "fraction_circle"].includes(visual.kind) && visual.fractions.length > 0 && visual.fractions.length <= 4) {
    const rows = visual.fractions.map(f => [f.numerator, f.denominator]);
    if (rows.every(([n, d]) => Number.isInteger(n) && Number.isInteger(d) && n >= 0 && n <= d && d >= 1 && d <= 12)) {
      return { kind: visual.kind === "fraction_circle" ? "circles" : "bars", rows };
    }
  }
  return null;
}

function visualOf(scene, existing) {
  if (scene.kind === "diagram" || scene.kind === "perimeter") return scene;
  if (scene.kind === "rectangle") return { ...existing, kind: "rectangle", width: scene.width, height: scene.height, unit: "cm" };
  return {
    ...existing, kind: scene.kind === "circles" ? "fraction_circle" : "fraction_bars", fractions: scene.rows.map(([numerator, denominator], i) =>
      ({ ...(existing?.fractions?.[i] ?? { labelled: false }), numerator, denominator })),
  };
}

export class Board {
  constructor({ element, visible, canApply, paint, language, display, reviewed = () => null, changed = () => {}, pause = () => {}, resume = () => {} }) {
    this.element = element;
    this.visible = visible;
    this.canApply = canApply;
    this.reviewed = reviewed;
    this.changed = changed;
    this.pause = pause;
    this.resume = resume;
    this.display = display;
    this.paint = paint;
    this.language = language;
    this.enabled = false;
    this.reset();
  }

  reset() {
    this.visual = null;
    this.scene = null;
    this.point = null;
    this.interrupt();
  }

  interrupt() {
    this.revision = crypto.randomUUID();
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
    this.visual = frame.visual;
    this.scene = frame.scene;
    this.point = frame.point;
    this.changed();
  }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    if (this.scene) this.paint(this.visual, this.options());
    if (this.visual) this.changed();
  }

  options() {
    return this.enabled && this.scene ? { mark: this.scene.mark, point: this.point, language: this.language() } : undefined;
  }

  // Scripted exercises and existing show calls go through the same surface.
  replace(visual) {
    const scene = sceneOf(visual);
    const options = this.enabled && scene ? { language: this.language(), point: null } : undefined;
    this.paint(visual, options);
    this.visual = visual;
    this.scene = scene;
    this.point = null;
    this.interrupt();
    this.changed();
  }

  adjustWidth(width) {
    const scene = this.scene;
    if (scene?.kind !== "perimeter" || !this.visible() || this.reviewed() || !Number.isInteger(width)) return;
    const { min, max } = perimeterWidths(scene);
    if (width < min || width > max || width === scene.width) return;
    this.replace({ ...scene, width, height: scene.startWidth + scene.startHeight - width });
  }

  view() {
    if (!this.visible()) return null;
    const frame = this.reviewed();
    if (frame) return { revision: this.revision, scene: frame.scene, point: frame.point };
    return { revision: this.revision, scene: this.scene, point: this.point };
  }

  handle(message) {
    this.enable();
    if (message.read === true) return { view: this.view() };
    if (!this.visible() || !this.canApply() || this.reviewed() || message.expect !== this.revision) return { applied: false, view: this.view() };
    if (message.replace) {
      this.display(message.replace);
      return { applied: true, view: this.view() };
    }
    const scene = message.scene;
    const visual = visualOf(scene, message.keepPoint ? this.visual : null);
    const point = message.keepPoint ? this.point : null;
    // Commit only after the same synchronous DOM paint used for ordinary drawings succeeds.
    const drawParts = changedDiagramParts(scene, this.scene);
    this.paint(visual, { mark: scene.mark, point, language: this.language(), drawParts });
    this.scene = scene;
    this.visual = visual;
    this.point = point;
    this.interrupt();
    this.changed();
    return { applied: true, view: this.view() };
  }

  select(event) {
    if (!this.enabled || !this.scene || !this.visible() || this.reviewed()) return;
    if (event.type === "keydown" && event.key !== "Enter" && event.key !== " ") return;
    const target = event.target.closest?.("[data-part]");
    if (!target || !this.element.contains(target)) return;
    event.preventDefault();
    // Space selects the focused part before the page's push-to-talk shortcut.
    if (event.type === "keydown") event.stopPropagation();
    if (this.point === target.dataset.part) return;
    this.element.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
    target.setAttribute("aria-pressed", "true");
    this.point = target.dataset.part;
    this.interrupt();
    this.changed();
  }
}

export function registerBoard(room, board, isTutor) {
  room.localParticipant.registerRpcMethod(BOARD_RPC, async ({ callerIdentity, payload }) => {
    if (!isTutor(callerIdentity) || payload.length > 8192) return "{}";
    return JSON.stringify({ ...board.handle(JSON.parse(payload)), diagrams: true, perimeter: true });
  });
}
