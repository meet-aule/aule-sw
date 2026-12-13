// Only this session's tab holds the steps. Each entry is the data needed to draw
// one moment on the existing board, including the selection and issued highlights.
import type { BoardFrame, HistoryStep } from "./board-types.ts";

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
    const room = 2400 - step.narration.length;
    if (room <= 1) return;
    const part = text.trim().slice(0, room - 1);
    if (!part) return;
    step.narration += (step.narration ? " " : "") + part;
    this.changed(false);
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
