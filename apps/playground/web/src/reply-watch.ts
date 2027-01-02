// After the student's turn something is heard from Aule within seconds: its tutor says a fixed line
// when a reply does not come (apps/agent `_goes_on_if_nothing_is_heard`). When not even that is
// heard, the tutor cannot run, and only the page can tell: it asks the student to say it again in
// Aule's recorded voice, and the next time it says that Aule stopped answering.
import { TAP_MS } from "./first-steps.ts";

/**
 * How long nothing is heard after a turn before the page says so. The tutor takes the turn in a
 * second or two, waits ten and stops what was to be said in up to four: its own line goes first.
 */
export const SILENCE_MS = 18_000;

interface Watched {
  /** A turn with nothing heard after it, and how many there have been in a row. */
  silent: (times: number) => void;
  after?: number;
  timers?: Pick<Window, "setTimeout" | "clearTimeout">;
}

export class ReplyWatch {
  #silent;
  #after;
  #timers;
  #timer: number | null = null;
  #waiting = false;
  #times = 0;

  constructor({ silent, after = SILENCE_MS, timers = globalThis }: Watched) {
    this.#silent = silent;
    this.#after = after;
    this.#timers = timers;
  }

  /**
   * The student's turn is over: Aule is to be heard. `held`: how long the talk button was down.
   * A tap is no turn, and nothing answers it: what was waited for before it still is.
   */
  expect(held = TAP_MS) {
    if (held < TAP_MS && !this.#waiting) return;
    this.hold();
    this.#timer = this.#timers.setTimeout(() => {
      this.#timer = null;
      this.#silent(++this.#times);
    }, this.#after);
  }

  /** The student is talking, and Aule is not expected to. */
  hold() {
    this.#waiting = this.#timer !== null;
    if (this.#timer !== null) this.#timers.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** Aule speaks, or the session is over. */
  heard() {
    this.hold();
    this.#times = 0;
  }
}
