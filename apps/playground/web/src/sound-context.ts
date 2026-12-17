// The tutor recordings and session chimes share one playback context. The
// lobby's microphone analyser stays in its own graph, with no output.
let context: AudioContext | undefined;

export function soundContext(): AudioContext {
  if (!context || context.state === "closed") context = new AudioContext();
  return context;
}
