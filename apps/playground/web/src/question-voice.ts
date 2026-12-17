import { CLIPS, type Clip } from "./contracts/voice.ts";
import { language } from "./i18n.ts";
import { soundContext } from "./sound-context.ts";

export const QUESTIONS = ["likes", "expect", "tone"] as const;

let playback: { audio: AudioContext; ready: Promise<boolean> } | undefined;
let playing: AudioBufferSourceNode | undefined;
let visit = 0;
const buffers = new Map<string, Promise<AudioBuffer | null>>();

async function decode(audio: AudioContext, file: string) {
  try {
    const response = await fetch(file);
    if (response.ok) return await audio.decodeAudioData(await response.arrayBuffer());
  } catch {
    // The question is complete on screen. A later visit can try the clip again.
  }
  buffers.delete(file);
  return null;
}

function load(audio: AudioContext, key: Clip) {
  const { file } = CLIPS[key][language()];
  const buffer = buffers.get(file) ?? decode(audio, file);
  buffers.set(file, buffer);
  return buffer;
}

/** Called in the start button's click, before navigating or awaiting anything. */
export function prepareQuestions() {
  try {
    const audio = soundContext();
    const ready = audio.state === "running" ? Promise.resolve(true) : audio.resume().then(() => true, () => false);
    playback = { audio, ready };
    for (const key of QUESTIONS) void load(audio, key);
  } catch {
    playback = undefined;
  }
}

export function stopClip() {
  visit++;
  if (!playing) return;
  const source = playing;
  playing = undefined;
  source.onended = null;
  source.disconnect();
  source.stop();
}

/** Leaving invalidates pending decodes too, even if Back shows the same question again. */
export function playClip(key: Clip) {
  stopClip();
  if (!playback || document.hidden) return;
  const { audio, ready } = playback;
  const here = visit;
  void Promise.all([load(audio, key), ready]).then(([buffer, running]) => {
    if (!running || !buffer || here !== visit || document.hidden || audio.state !== "running") return;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.onended = () => {
      source.disconnect();
      if (playing === source) playing = undefined;
    };
    source.start();
    playing = source;
  }).catch(() => {
    // A browser that cannot play the recording never holds up the form.
  });
}
