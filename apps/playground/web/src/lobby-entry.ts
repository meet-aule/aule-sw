// The recovery cookie belongs to one session. Let an abandoned create receive
// its ID and close that session before the next request can replace the cookie.
export class LobbyEntry {
  #pending = Promise.resolve();
  #controller: AbortController | null = null;

  get settled() { return this.#pending; }

  run(action: (signal: AbortSignal) => Promise<void> | void) {
    const controller = new AbortController();
    this.#controller = controller;
    const attempt = this.#pending.then(() => {
      if (!controller.signal.aborted) return action(controller.signal);
    });
    this.#pending = attempt.catch(() => {});
    return attempt;
  }

  cancel() {
    this.#controller?.abort();
  }
}

// Both the connection and Safari's audio unlock can settle after Back. The
// caller disconnects the abandoned room; its pending SDK promise may settle later.
type ConnectionResult = "cancelled" | "needs-gesture" | "ready";
export async function connectFromLobby(
  room: { connect(url: string, token: string): Promise<void>; startAudio(): Promise<void> },
  session: { serverUrl: string; token: string },
  signal: AbortSignal,
): Promise<ConnectionResult> {
  if (signal.aborted) return "cancelled";
  let cancel!: () => void;
  const cancelled = new Promise<ConnectionResult>(resolve => { cancel = () => resolve("cancelled"); });
  signal.addEventListener("abort", cancel, { once: true });
  async function connect(): Promise<ConnectionResult> {
    await room.connect(session.serverUrl, session.token);
    if (signal.aborted) return "cancelled";
    try {
      await room.startAudio();
    } catch (error) {
      if (!error || typeof error !== "object" || !("name" in error) || error.name !== "NotAllowedError") throw error;
      return "needs-gesture";
    }
    return "ready";
  }
  try {
    return await Promise.race([connect(), cancelled]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
