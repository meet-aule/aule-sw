import { CLIPS, type Clip } from "./contracts/voice.ts";
import { language } from "./i18n.ts";
import { soundContext } from "./sound-context.ts";

let context: AudioContext | undefined;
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

/** Called in the home button's click, before navigating or awaiting anything. */
export function prepareQuestions() {
  try {
    context = soundContext();
    if (context.state !== "running") void context.resume().catch(() => {});
    for (const key of ["likes", "expect", "tone"] as const) void load(context, key);
  } catch {
    context = undefined;
  }
}

export function stopClip() {
  visit++;
  if (!playing) return;
  playing.stop();
  playing.disconnect();
  playing = undefined;
}

/** Leaving invalidates pending decodes too, even if Back shows the same question again. */
export function playClip(key: Clip) {
  stopClip();
  const audio = context;
  if (!audio || document.hidden) return;
  const here = visit;
  void load(audio, key).then(buffer => {
    if (!buffer || here !== visit || document.hidden || audio.state !== "running") return;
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
