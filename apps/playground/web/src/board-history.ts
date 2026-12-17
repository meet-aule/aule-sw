// Only this session's tab holds the steps. Each entry is the data needed to draw
// one moment on the existing board, including the selection and issued highlights.
import type { BoardFrame, HistoryStep } from "./board-types.ts";

const NOTE_STEPS = 12;
const NOTE_LINES = 3;
const NOTE_CHARS = 480;

// Ignore spacing and sentence punctuation, but never merge different maths.
const noteKey = (text: string) => text.trim().replace(/\s+/g, " ").replace(/^[¿¡]+|[.?!]+$/g, "");

type Timer = number | ReturnType<typeof setTimeout>;

interface Playback {
  limit?: number;
  schedule?: (run: () => void, ms: number) => Timer;
  cancel?: (id: Timer) => void;
}

export class BoardHistory {
  readonly changed;
  readonly limit;
  readonly schedule;
  readonly cancel;
  steps: HistoryStep[] = [];
  live: HistoryStep | null = null;
  selected: HistoryStep | null = null;
  timer: Timer | null = null;
  speed = 1;

  constructor(changed: (repaint: boolean) => void, { limit = 64, schedule = (run, ms) => setTimeout(run, ms), cancel = id => clearTimeout(id) }: Playback = {}) {
    this.changed = changed;
    this.limit = limit;
    this.schedule = schedule;
    this.cancel = cancel;
  }

  reset() {
    this.stop();
    this.steps = [];
    this.live = null;
    this.selected = null;
    this.speed = 1;
  }

  record(frame: BoardFrame, onBoard = true) {
    // Enabling pointers or showing a card twice is still one teaching step.
    const key = JSON.stringify([frame.visual, frame.scene]);
    let step = onBoard ? this.live : this.steps[this.steps.length - 1];
    if (step && step.key === key && (this.selected !== step ||
        (step.point === frame.point && JSON.stringify(step.options) === JSON.stringify(frame.options)))) {
      step.options = frame.options;
      step.point = frame.point;
    } else {
      step = { ...frame, key, narration: "" };
      this.steps.push(step);
      if (this.steps.length > this.limit) {
        // Keep a step the student is reading even when the lesson moves far ahead.
        this.steps.splice(this.steps[0] === this.selected ? 1 : 0, 1);
      }
    }
    this.live = onBoard ? step : null;
    this.changed(false);
  }

  narrate(step: HistoryStep | null | undefined, text: string) {
    if (!step || !this.steps.includes(step)) return;
    const part = text.trim().replace(/\s+/g, " ");
    const key = noteKey(part);
    if (!key || part.length > NOTE_CHARS) return;
    if (step.visual.kind === "exercise" && noteKey(step.visual.lines.join(" ")) === key) return;
    // Keep whole explanations. Cutting a fraction or the end of a question
    // can change its meaning. The conversation itself remains untouched.
    const lines = step.narration.split("\n").filter(line => line && noteKey(line) !== key);
    lines.push(part);
    while (lines.length > NOTE_LINES || lines.join("\n").length > NOTE_CHARS) lines.shift();
    const narration = lines.join("\n");
    if (step.narration === narration) return;
    step.narration = narration;
    this.changed(false);
  }

  /** A short handout, in lesson order. Replaying a step still uses the full history. */
  notes() {
    const kept: HistoryStep[] = [];
    const seen = new Set<string>();
    for (let i = this.steps.length - 1; i >= 0 && kept.length < NOTE_STEPS; i--) {
      const step = this.steps[i];
      const key = JSON.stringify([step.key, step.point]);
      if (seen.has(key)) continue;
      kept.push(step);
      seen.add(key);
    }
    return kept.reverse();
  }

  get index() {
    return this.selected ? this.steps.indexOf(this.selected) : this.steps.length - 1;
  }

  show(index: number) {
    this.selected = this.steps[index];
    this.changed(true);
  }

  move(delta: number) {
    this.stop();
    if (this.steps.length) this.show(Math.max(0, Math.min(this.index + delta, this.steps.length - 1)));
  }

  follow() {
    this.stop();
    this.selected = null;
    this.changed(true);
  }

  stop() {
    if (this.timer != null) this.cancel(this.timer);
    this.timer = null;
  }

  nextTick() {
    this.timer = this.schedule(() => {
      this.timer = null;
      if (this.index < this.steps.length - 1) this.show(this.index + 1);
      if (this.index < this.steps.length - 1) this.nextTick();
      this.changed(false);
    }, 3000 / this.speed);
  }

  toggle() {
    if (this.timer != null) this.stop();
    else if (this.steps.length > 1) {
      if (!this.selected || this.index === this.steps.length - 1) this.show(0);
      this.nextTick();
    }
    this.changed(false);
  }

  setSpeed(speed: number) {
    if (![0.5, 1, 2].includes(speed)) return;
    this.speed = speed;
    if (this.timer != null) {
      this.stop();
      this.nextTick();
    }
  }
}
