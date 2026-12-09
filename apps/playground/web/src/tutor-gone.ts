// The tutor left the session's room (its agent crashed, or its worker
// restarted) and the page is still showing the session. The page does not
// decide on its own that the tutor is gone for good: a tutor that drops for a
// moment comes back to the same room, and the platform only closes the session
// (`agent_lost`) once its room has had no tutor for its grace (30 seconds,
// apps/platform `close_lost_agents`). So while the tutor is away the page asks
// the platform every few seconds how the session is, and ends only when the
// platform says the session ended; a tutor that comes back stops the asking.

/** How often the page asks while the tutor is away. */
export const GONE_POLL_MS = 3000;

interface RecoveryAnswer { end_reason?: string | null }

function sessionEnded<T extends RecoveryAnswer>(answer: T | null): answer is T & { end_reason: string } {
  return Boolean(answer?.end_reason);
}

interface TutorChecks<T extends RecoveryAnswer> {
  ask: () => Promise<T | null>;
  ended: (answer: T & { end_reason: string }) => void;
  every?: number;
  timers?: Pick<Window, "setTimeout" | "clearTimeout">;
}

export class TutorGone<T extends RecoveryAnswer> {
  #ask;
  #ended;
  #every;
  #timers;
  #timer: number | null = null;
  // Bumped by every leave, return and stop: an answer for an older one is not used.
  #round = 0;
  #away = false;

  /**
   * `ask()`: the platform's word on the session (`api/session/recovery`), or
   * null when it cannot say. `ended(answer)`: called once, when that word has
   * an end reason.
   */
  constructor({ ask, ended, every = GONE_POLL_MS, timers = globalThis }: TutorChecks<T>) {
    this.#ask = ask;
    this.#ended = ended;
    this.#every = every;
    this.#timers = timers;
  }

  /** Whether the page is asking because the tutor is away. */
  get away() { return this.#away; }

  /** The tutor left the room: ask now, and again until it returns or the session ended. */
  left() {
    if (this.#away) return;
    this.#away = true;
    this.#check(++this.#round, true);
  }

  /** The tutor is in the room again: nothing more to ask. */
  back() {
    this.#away = false;
    this.#round += 1;
    if (this.#timer !== null) this.#timers.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** The session left this page some other way. */
  stop() {
    this.back();
  }

  /** Asks once (the engine said the session is over): ends the page only if the platform agrees. */
  check() {
    if (!this.#away) this.#check(this.#round, false);
  }

  async #check(round: number, again: boolean) {
    let answer = null;
    try { answer = await this.#ask(); } catch { answer = null; }
    if (round !== this.#round) return;
    if (sessionEnded(answer)) {
      this.stop();
      return this.#ended(answer);
    }
    if (again) this.#timer = this.#timers.setTimeout(() => this.#check(round, true), this.#every);
  }
}
