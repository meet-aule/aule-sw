import { ANSWER_SECONDS, LIKES, MIN_AUDIO_BYTES, SAMPLE_RATE, type Question, type VoiceAnswer } from "./contracts/interview.ts";
import { GRADES } from "./contracts/student.ts";
import { language } from "./i18n.ts";

export function canRecord() {
  return typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder === "function"
    && typeof OfflineAudioContext === "function";
}

/** A recording stays on this page until the adult explicitly requests transcription. */
export async function recordAnswer(signal: AbortSignal, ready: (stop: () => void) => void): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });
  const release = () => stream.getTracks().forEach(track => track.stop());
  try {
    // Permission can arrive after the family has already left the question.
    if (signal.aborted) throw new Error("cancelled");
    const recorder = new MediaRecorder(stream);
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      const stop = () => {
        if (recorder.state !== "inactive") recorder.stop();
        release();
      };
      const cancel = () => {
        stop();
        reject(new Error("cancelled"));
      };
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => reject(new Error("recording failed"));
      recorder.onstop = () => {
        if (signal.aborted || !chunks.length) return reject(new Error("no audio"));
        resolve(new Blob(chunks, { type: recorder.mimeType || chunks[0].type }));
      };
      recorder.start();
      const timer = window.setTimeout(stop, ANSWER_SECONDS * 1000);
      signal.addEventListener("abort", cancel, { once: true });
      recorder.addEventListener("stop", () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
      });
      ready(stop);
    });
  } finally {
    release();
  }
}

/** Resample locally. Encoders can pad the end of a recording by a few frames. */
async function samples(clip: Blob) {
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const buffer = await context.decodeAudioData(await clip.arrayBuffer());
  const input = buffer.getChannelData(0);
  const length = Math.min(input.length, SAMPLE_RATE * ANSWER_SECONDS);
  const bytes = new DataView(new ArrayBuffer(length * 2));
  for (let i = 0; i < length; i++) {
    bytes.setInt16(i * 2, Math.min(32767, Math.max(-32768, Math.round(input[i] * 32768))), true);
  }
  return bytes.buffer;
}

export async function transcribe(clip: Blob, id: string, question: Question, signal: AbortSignal): Promise<VoiceAnswer> {
  const body = await samples(clip);
  if (signal.aborted) throw new Error("cancelled");
  if (body.byteLength < MIN_AUDIO_BYTES) throw new Error("silent");
  const response = await fetch("api/student/interview", {
    method: "POST",
    headers: {
      "Content-Type": "audio/pcm",
      "X-Aule-Student": id,
      "X-Aule-Question": question,
      "X-Aule-Language": language(),
    },
    redirect: "error", cache: "no-store", body, signal,
  });
  if (response.status === 429) throw new Error("limit");
  if (response.status === 422) throw new Error("silent");
  if (!response.ok) throw new Error("unavailable");
  const result = await response.json() as VoiceAnswer;
  if (!result || typeof result.text !== "string" || !result.text.trim()) throw new Error("unavailable");
  const grade = GRADES.find(code => code === result.grade);
  const likes = LIKES.filter(like => Array.isArray(result.likes) && result.likes.includes(like));
  return { text: result.text, grade, likes };
}
