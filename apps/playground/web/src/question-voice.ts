import { CLIPS, type Clip } from "./contracts/voice.ts";
import { language } from "./i18n.ts";
import { soundContext } from "./sound-context.ts";

let playback: { audio: AudioContext; ready: Promise<boolean> } | undefined;
let playing: AudioBufferSourceNode | undefined;
// Who waits to hear that what sounds, or is about to, is over.
let over: (() => void) | undefined;
let visit = 0;
const buffers = new Map<string, Promise<AudioBuffer | null>>();

async function decode(audio: AudioContext, ask: () => Promise<Response>) {
  try {
    const response = await ask();
    if (response.ok) return await audio.decodeAudioData(await response.arrayBuffer());
  } catch {
    // The question is complete on screen. A later visit can try the clip again.
  }
  return null;
}

function load(audio: AudioContext, key: Clip) {
  const { file } = CLIPS[key][language()];
  const buffer = buffers.get(file) ?? decode(audio, () => fetch(file)).then((decoded) => {
    if (!decoded) buffers.delete(file);
    return decoded;
  });
  buffers.set(file, buffer);
  return buffer;
}

/** The page's sound, woken inside a click, and whether it runs. */
function awake() {
  const audio = soundContext();
  const ready = audio.state === "running" ? Promise.resolve(true) : audio.resume().then(() => true, () => false);
  return { audio, ready };
}

/** Called in the start button's click, before navigating or awaiting anything. */
export function prepareQuestions() {
  try {
    playback = awake();
    for (const key of Object.keys(CLIPS) as Clip[]) void load(playback.audio, key);
  } catch {
    playback = undefined;
  }
}

export function stopClip() {
  visit++;
  const source = playing;
  const told = over;
  playing = undefined;
  over = undefined;
  if (source) {
    source.onended = null;
    source.disconnect();
    source.stop();
  }
  told?.();
}

function sound(audio: AudioContext, buffer: AudioBuffer) {
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  source.onended = () => {
    source.disconnect();
    if (playing !== source) return;
    playing = undefined;
    stopClip();
  };
  source.start();
  playing = source;
}

/** Leaving invalidates pending decodes too, even if Back shows the same question again. */
export function playClip(key: Clip) {
  stopClip();
  if (!playback || document.hidden) return;
  const { audio, ready } = playback;
  const here = visit;
  void Promise.all([load(audio, key), ready]).then(([buffer, running]) => {
    if (!running || !buffer || here !== visit || document.hidden || audio.state !== "running") return;
    sound(audio, buffer);
  }).catch(() => {
    // A browser that cannot play the recording never holds up the form.
  });
}

/**
 * Plays a recording the page's server keeps, in the click that asks for it. `done` is told once it
 * is over: at its end, when anything stops it, or at once where it cannot sound. Nothing of it is
 * kept: hearing it again asks for it again.
 */
export function playRecording(ask: () => Promise<Response>, done: () => void) {
  stopClip();
  const here = visit;
  over = done;
  try {
    const { audio, ready } = awake();
    void Promise.all([decode(audio, ask), ready]).then(([buffer, running]) => {
      if (here !== visit) return;
      if (!running || !buffer || document.hidden || audio.state !== "running") return stopClip();
      sound(audio, buffer);
    }).catch(() => {
      if (here === visit) stopClip();
    });
  } catch {
    stopClip();
  }
}
