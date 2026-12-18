// The call carries the two original voices. Split at pauses so each phrase can
// be checked before the other end plays it. No file, media URL or storage.
const RATE = 16_000;
const BLOCK = 640; // 40 ms, as in teacher-mic.js
const MAX_BLOCKS = 250;
const TRAILING = 10;
const LEADING = 4;

export class Phrases {
  private samples = new Int16Array(BLOCK * MAX_BLOCKS);
  private count = 0;
  private quiet = 0;
  private speech = 0;

  reset() {
    this.samples.fill(0);
    this.count = this.quiet = this.speech = 0;
  }

  /** Hold the first consonant, drop background silence and single clicks. */
  take(block: Int16Array): Int16Array | undefined {
    if (block.length !== BLOCK) {
      this.reset();
      return;
    }
    let energy = 0;
    for (const sample of block) energy += sample * sample;
    if (energy / BLOCK > 320 ** 2) {
      this.speech++;
      this.quiet = 0;
    } else if (this.speech > 0) {
      this.quiet++;
    } else if (this.count === LEADING) {
      this.samples.copyWithin(0, BLOCK, BLOCK * LEADING);
      this.count--;
    }
    this.samples.set(block, this.count++ * BLOCK);
    if (this.quiet < TRAILING && this.count < MAX_BLOCKS) return;
    const phrase = this.speech >= 2 ? this.samples.slice(0, BLOCK * this.count) : undefined;
    this.reset();
    return phrase;
  }
}

export function encode(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, samples[i]!, true);
  let value = "";
  for (let i = 0; i < bytes.length; i += 8192) value += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(value);
}

export function decode(audio: string): Float32Array<ArrayBuffer> {
  if (typeof audio !== "string" || !audio || audio.length > 426668) throw new Error("audio");
  const bytes = atob(audio);
  if (bytes.length % 2 || bytes.length > 2 * RATE * 10 || btoa(bytes) !== audio) throw new Error("audio");
  const samples = new Float32Array(bytes.length / 2);
  for (let i = 0; i < bytes.length; i += 2) {
    const signed = ((bytes.charCodeAt(i + 1) << 24) >> 16) | bytes.charCodeAt(i);
    samples[i / 2] = signed / 32768;
  }
  return samples;
}

export class TeacherVoice {
  private context = new AudioContext({ sampleRate: RATE });
  private track?: MediaStreamTrack;
  private tap?: AudioWorkletNode;
  private microphone?: MediaStreamAudioSourceNode;
  private phrases = new Phrases();
  private epoch = 0;
  private through = 0;
  private closed = false;

  async open(send: (audio: string) => void, lost: () => void) {
    const context = this.context;
    if (!context.audioWorklet || context.sampleRate !== RATE) throw new Error("audio");
    // Unlock the speaker in the teacher's click. The microphone stays disabled
    // until the learner accepts. A cancelled permission prompt cannot outlive us.
    await context.resume();
    if (this.closed) return;
    await context.audioWorklet.addModule("./teacher-mic.js");
    if (this.closed) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    for (const candidate of stream.getTracks()) candidate.enabled = false;
    const track = stream.getAudioTracks()[0];
    if (this.closed || !track || track.readyState !== "live") {
      for (const candidate of stream.getTracks()) candidate.stop();
      if (!this.closed) throw new Error("audio");
      return;
    }
    this.track = track;
    track.addEventListener("ended", lost, { once: true });
    this.microphone = context.createMediaStreamSource(stream);
    this.tap = new AudioWorkletNode(context, "teacher-mic", { numberOfOutputs: 0 });
    this.tap.onprocessorerror = lost;
    this.tap.port.onmessage = ({ data }) => {
      if (this.closed || !track.enabled || data.capture !== this.epoch) return;
      const phrase = this.phrases.take(data.samples);
      if (phrase) send(encode(phrase));
    };
    this.microphone.connect(this.tap);
  }

  mute(muted: boolean) {
    if (this.closed || !this.track || !this.tap) return;
    this.phrases.reset();
    this.epoch++;
    this.track.enabled = !muted;
    this.tap.port.postMessage(muted ? null : this.epoch);
  }

  play(audio: string) {
    if (this.closed) return;
    const context = this.context;
    const data = decode(audio);
    if (context.state !== "running" || this.through > context.currentTime + 10) throw new Error("audio");
    const buffer = context.createBuffer(1, data.length, RATE);
    buffer.copyToChannel(data, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const at = Math.max(context.currentTime, this.through);
    source.start(at);
    this.through = at + buffer.duration;
  }

  close() {
    if (this.closed) return;
    this.mute(true);
    this.closed = true;
    this.track?.stop();
    this.tap?.port.close();
    this.microphone?.disconnect();
    this.tap?.disconnect();
    void this.context.close().catch(() => {});
  }
}
