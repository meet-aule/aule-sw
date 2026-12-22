// A guardian's answer said aloud: recorded between two taps, sent once to be
// written down, and let go. Nothing records unless they tap, nothing is kept
// on the device, and leaving the question throws the recording away.
import { call } from "./api.ts";
import { language } from "./i18n.ts";
import { store } from "./store.ts";

/** A longer answer stops by itself; its words can be added to with another. */
export const MAX_SECONDS = 120;
const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

type State = "idle" | "asking" | "recording" | "writing";
export type RecorderProblem = "mic" | "silent" | "failed";
export const recorder = store<{ state: State; seconds: number; problem: RecorderProblem | null }>({
  state: "idle", seconds: 0, problem: null,
});

let live: { media: MediaRecorder; stream: MediaStream; clock: ReturnType<typeof setInterval> } | null = null;
// Each recording's own number: one left behind never writes on another question.
let take = 0;

const typeHere = () =>
  typeof MediaRecorder === "undefined" ? undefined : TYPES.find((type) => MediaRecorder.isTypeSupported(type));

/** Whether this browser can record. */
export const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia) && typeHere() !== undefined;

function release() {
  if (!live) return;
  clearInterval(live.clock);
  for (const track of live.stream.getTracks()) track.stop();
  live = null;
}

/** Leaves the recording, unheard. */
export function dropRecording() {
  take++;
  if (live && live.media.state !== "inactive") live.media.stop();
  release();
  recorder.set(recorder.initial);
}

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(reader.error ?? new Error("unreadable"));
  reader.readAsDataURL(blob);
});

/** Starts listening; `heard` is given the words once the guardian ends the answer. */
export async function startRecording(studentId: string, heard: (words: string) => void) {
  const type = typeHere();
  if (recorder.get().state !== "idle" || !type) return;
  const mine = ++take;
  const fail = (problem: RecorderProblem) => {
    if (mine === take) recorder.set({ state: "idle", seconds: 0, problem });
  };
  recorder.set({ state: "asking", seconds: 0, problem: null });
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    return fail("mic");
  }
  if (mine !== take) return stream.getTracks().forEach((track) => track.stop());
  try {
    const media = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 });
    const parts: Blob[] = [];
    media.ondataavailable = ({ data }) => { if (data.size) parts.push(data); };
    media.onstop = async () => {
      if (mine !== take) return;
      release();
      recorder.set({ state: "writing" });
      try {
        const audio = await base64(new Blob(parts, { type }));
        const { words } = await call("api/student/transcribe", { student_id: studentId, audio, type, language: language() });
        if (mine !== take) return;
        if (typeof words !== "string" || !words) return fail("silent");
        recorder.set(recorder.initial);
        heard(words);
      } catch {
        fail("failed");
      }
    };
    const clock = setInterval(() => {
      const seconds = recorder.get().seconds + 1;
      recorder.set({ seconds });
      if (seconds >= MAX_SECONDS) stopRecording();
    }, 1000);
    live = { media, stream, clock };
    media.start();
    recorder.set({ state: "recording" });
  } catch {
    if (live) release();
    else stream.getTracks().forEach((track) => track.stop());
    fail("failed");
  }
}

/** The guardian ended the answer. */
export function stopRecording() {
  if (live?.media.state === "recording") live.media.stop();
}
