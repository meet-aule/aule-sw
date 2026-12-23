/** Sixteen bits at a third of 48 kHz, half of 32 or 44.1: what speech needs, and what a phone's connection carries. */
export function pcm(samples: Float32Array, step: number): Int16Array<ArrayBuffer> {
  const out = new Int16Array(Math.floor(samples.length / step));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += samples[i * step + j]!;
    out[i] = Math.round(Math.max(-1, Math.min(1, sum / step)) * 32_767);
  }
  return out;
}
