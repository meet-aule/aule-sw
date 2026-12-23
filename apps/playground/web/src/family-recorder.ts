// A guardian's answer said aloud: heard between two taps by the provider that
// hears the students, written down while they talk, and let go. The page sends
// it straight there with a pass its server gives for that one answer. Nothing
// is heard unless they tap, no recording is ever made, and leaving the
// question throws away what was heard.
import { call } from "./api.ts";
import { SPEECH_URL } from "./contracts/family-words.ts";
import { language } from "./i18n.ts";
import { pcm } from "./pcm.ts";
import { store } from "./store.ts";

/** A longer answer stops by itself; its words can be added to with another. */
export const MAX_SECONDS = 120;
/** How long the last words are waited for once the answer ends. */
const LAST_WORDS_MS = 15_000;
/** The provider takes pieces of 20 ms to 1 s: this is 85 ms at 48 kHz, 256 ms at 16. */
const PIECE = 4096;

type State = "idle" | "asking" | "recording" | "writing";
export type RecorderProblem = "mic" | "silent" | "failed" | "cut";
export const recorder = store<{ state: State; seconds: number; problem: RecorderProblem | null }>({
  state: "idle", seconds: 0, problem: null,
});

type Take = { finish: () => void; drop: () => void };
let live: Take | null = null;

/** Whether this browser can listen. */
export const canRecord = () =>
  Boolean(navigator.mediaDevices?.getUserMedia) && typeof AudioContext !== "undefined" && typeof WebSocket !== "undefined";

/** Leaves the answer, unheard. */
export function dropRecording() {
  live?.drop();
  recorder.set(recorder.initial);
}

/** The guardian ended the answer. */
export function stopRecording() {
  live?.finish();
}

/** Starts listening; `heard` is given the words once the guardian ends the answer. */
export async function startRecording(studentId: string, heard: (words: string) => void) {
  if (recorder.get().state !== "idle" || !canRecord()) return;
  recorder.set({ state: "asking", seconds: 0, problem: null });
  // Made within the tap: Safari leaves one made later silent.
  const context = new AudioContext();
  void context.resume().catch(() => {});
  let stream: MediaStream | undefined;
  let node: ScriptProcessorNode | undefined;
  let socket: WebSocket | undefined;
  let clock: ReturnType<typeof setInterval> | undefined;
  let patience: ReturnType<typeof setTimeout> | undefined;
  let waiting: Int16Array<ArrayBuffer>[] = [];
  let ended = false;
  // The words by turn: a pause ends one, and each message replaces its own.
  const turns = new Map<number, string>();

  const deafen = () => {
    clearInterval(clock);
    if (node) node.onaudioprocess = null;
    node?.disconnect();
    node = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    if (context.state !== "closed") void context.close().catch(() => {});
  };
  const over = () => {
    if (live === take) live = null;
    deafen();
    clearTimeout(patience);
    waiting = [];
    socket?.close();
  };
  const take: Take = {
    finish() {
      if (ended || recorder.get().state !== "recording") return;
      ended = true;
      deafen();
      recorder.set({ state: "writing" });
      patience = setTimeout(() => settle(false), LAST_WORDS_MS);
      send();
    },
    drop: over,
  };
  live = take;

  /** Hands over what was heard. An answer cut short keeps its words, and says it was. */
  const settle = (whole: boolean) => {
    if (live !== take) return;
    over();
    const words = [...turns].sort(([a], [b]) => a - b).map(([, text]) => text.trim()).filter(Boolean).join(" ");
    recorder.set({ state: "idle", seconds: 0, problem: whole ? (words ? null : "silent") : words ? "cut" : "failed" });
    if (words) heard(words);
  };
  const send = () => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    for (const piece of waiting) socket.send(piece);
    waiting = [];
    // The provider answers the last words, then says it is done.
    if (ended) socket.send(JSON.stringify({ type: "Terminate" }));
  };

  try {
    const given = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (live !== take) return given.getTracks().forEach((track) => track.stop());
    stream = given;
  } catch {
    if (live !== take) return;
    over();
    return recorder.set({ state: "idle", seconds: 0, problem: "mic" });
  }
  try {
    const step = Math.max(1, Math.floor(context.sampleRate / 16_000));
    // Old, but in every browser and with no script of its own to load.
    node = context.createScriptProcessor(PIECE, 1, 1);
    node.onaudioprocess = ({ inputBuffer }) => {
      waiting.push(pcm(inputBuffer.getChannelData(0), step));
      send();
    };
    context.createMediaStreamSource(stream).connect(node);
    node.connect(context.destination);
    clock = setInterval(() => {
      const seconds = recorder.get().seconds + 1;
      recorder.set({ seconds });
      if (seconds >= MAX_SECONDS) take.finish();
    }, 1000);
    recorder.set({ state: "recording" });
    // What is said meanwhile waits for the connection.
    const { token } = await call("api/student/hear", { student_id: studentId });
    if (live !== take) return;
    if (typeof token !== "string") throw new Error("no pass");
    const query = new URLSearchParams({
      token, speech_model: "assemblyai-stt-3-7-realtime", encoding: "pcm_s16le",
      sample_rate: String(Math.round(context.sampleRate / step)), language_codes: JSON.stringify([language()]),
    });
    socket = new WebSocket(`${SPEECH_URL}/v3/ws?${query}`);
    socket.onopen = send;
    socket.onclose = () => settle(false);
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as { type?: string; turn_order?: number; transcript?: string };
      if (message.type === "Turn" && typeof message.turn_order === "number" && typeof message.transcript === "string") {
        turns.set(message.turn_order, message.transcript);
      } else if (message.type === "Termination") settle(ended);
    };
  } catch {
    settle(false);
  }
}
