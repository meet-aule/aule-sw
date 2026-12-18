// Mono PCM at the AudioContext's requested 16 kHz. The worklet runs only in
// the signed-in teacher's live page. No audio goes to the local speakers.
class TeacherMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(640);
    this.used = 0;
    this.capture = null;
    this.port.onmessage = ({ data }) => {
      this.capture = data;
      this.samples.fill(0);
      this.used = 0;
    };
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (this.capture === null || !channel) return true;
    for (const amplitude of channel) {
      this.samples[this.used++] = Math.max(-32768, Math.min(32767, Math.round(amplitude * 32768)));
      if (this.used === this.samples.length) {
        this.port.postMessage({ capture: this.capture, samples: this.samples }, [this.samples.buffer]);
        this.samples = new Int16Array(640);
        this.used = 0;
      }
    }
    return true;
  }
}

registerProcessor("teacher-mic", TeacherMicrophone);
