import { FAMILY_ID, post, statusOf } from "../../api.ts";
import { ui } from "../../language.ts";
import { TeacherVoice } from "./LiveVoice.ts";

const PATH = "/api/teacher";
type Response = { state: "idle" | "active" | "pending"; call?: string; audio?: string };
export type Phase = "confirm" | "audio" | "waiting" | "active" | "muted";
type Done = (reason: string, released?: Promise<unknown>) => void;

// A keepalive leave can run as the teacher changes screens. End the local
// microphone first even when the server is offline. The remote lease expires.
function leave(call: string) {
  return post(PATH, { action: "leave", call }, { keepalive: true }).catch(() => {});
}

/** A single use. A cancelled permission prompt or delayed server answer
 * cannot enable a microphone or play a phrase in a later call. */
export class TeacherCall {
  private voice?: TeacherVoice;
  private id?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private active = false;
  private muted = false;
  private phase: (phase: Phase) => void;
  private done: Done;

  constructor(phase: (phase: Phase) => void, done: Done) {
    this.phase = phase;
    this.done = done;
  }

  async invite(offer: string) {
    if (this.voice || this.stopped) return;
    this.phase("audio");
    try {
      this.voice = new TeacherVoice();
      await this.voice.open(audio => void this.send(audio), () => this.stop(ui.teacherDenied));
    } catch {
      return this.stop(ui.teacherDenied);
    }
    if (this.stopped) return;
    try {
      const result = await this.request({ action: "invite", offer });
      if (result.state !== "pending" || !result.call || !FAMILY_ID.test(result.call)) return this.stop(ui.teacherBusy);
      if (this.stopped) return leave(result.call);
      this.id = result.call;
      this.phase("waiting");
      void this.poll();
    } catch {
      this.stop(ui.teacherBusy);
    }
  }

  private async request(data: object) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 4_000);
    try {
      return await post<Response>(PATH, data, { signal: abort.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async poll() {
    if (this.stopped || !this.id) return;
    try {
      const reply = await this.request({ action: "poll", call: this.id });
      if (this.stopped) return;
      if (reply.state === "idle") return this.stop(this.active ? ui.teacherEnded : ui.teacherDeclined);
      if (reply.call !== this.id) return this.stop(ui.teacherLost);
      if (reply.state === "active") {
        if (!this.active) {
          this.active = true;
          this.voice?.mute(false);
          this.phase("active");
        }
        if (reply.audio !== undefined) this.voice?.play(reply.audio);
      } else if (reply.state !== "pending" || this.active || reply.audio !== undefined) {
        return this.stop(ui.teacherLost);
      }
      this.timer = setTimeout(() => void this.poll(), this.active ? 350 : 900);
    } catch (error) {
      // An expired call no longer exists. Do not send a second leave for it.
      if (statusOf(error) === 409) this.id = undefined;
      this.stop(statusOf(error) === 409 ? (this.active ? ui.teacherEnded : ui.teacherDeclined) : ui.teacherLost);
    }
  }

  private async send(audio: string) {
    if (this.stopped || !this.active || this.muted || !this.id) return;
    try {
      const result = await this.request({ action: "voice", call: this.id, audio });
      if (result.state !== "active" || result.call !== this.id) this.stop(ui.teacherLost);
    } catch {
      this.stop(ui.teacherLost);
    }
  }

  toggle() {
    if (this.stopped || !this.active) return;
    this.muted = !this.muted;
    this.voice?.mute(this.muted);
    this.phase(this.muted ? "muted" : "active");
  }

  stop(reason = this.active ? ui.teacherEnded : "") {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    this.voice?.close();
    const released = this.id ? leave(this.id) : undefined;
    this.id = undefined;
    this.done(reason, released);
  }
}
