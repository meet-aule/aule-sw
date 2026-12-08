// The recovery cookie belongs to one session. Let an abandoned create receive
// its ID and close that session before the next request can replace the cookie.
export class LobbyEntry {
  #pending = Promise.resolve();
  #controller = null;

  get settled() { return this.#pending; }

  run(action) {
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
export async function connectFromLobby(room, session, signal) {
  if (signal.aborted) return "cancelled";
  let cancel;
  const cancelled = new Promise(resolve => { cancel = () => resolve("cancelled"); });
  signal.addEventListener("abort", cancel, { once: true });
  async function connect() {
    await room.connect(session.serverUrl, session.token);
    if (signal.aborted) return "cancelled";
    try {
      await room.startAudio();
    } catch (error) {
      if (error.name !== "NotAllowedError") throw error;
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
