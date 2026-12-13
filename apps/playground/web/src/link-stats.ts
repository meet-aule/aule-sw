// How the audio travels on the family's side (AUL-8): the browser's own WebRTC
// statistics, read every few seconds while a session lasts and sent to the
// tutor's agent, which keeps the last report with the session's measures
// (apps/agent link.py ClientLink, `client_*`). The agent's own statistics
// cannot say this: it runs beside LiveKit's server, a hop with no loss.
//
// Of the child's microphone (its sender: outbound-rtp, and what LiveKit's
// server reports back of it, remote-inbound-rtp): the share of its packets
// lost, the most jitter and the longest round trip. Of the tutor's voice (its
// receiver: inbound-rtp): the share lost, the share of its samples the browser
// filled in because packets were missing or late, the most jitter, and how
// long the audio waited in the jitter buffer on average. And which browser,
// as one of four names. Numbers only: no address, no device, no user agent.
//
// Each stream's counters are its own totals since it started, so the latest
// reading of each is kept, by its SSRC; a microphone published again, or a
// voice after a reconnection, is a new stream and adds to the others.

import type { Room, Track } from "livekit-client";

type Stream = "mic" | "voice";
type AudioStat = { kind?: string; mediaType?: string };
type AudioReading =
  | (RTCIceCandidatePairStats & { type: "candidate-pair" })
  | (RTCOutboundRtpStreamStats & { type: "outbound-rtp" })
  | (RTCReceivedRtpStreamStats & { type: "remote-inbound-rtp"; roundTripTime?: number })
  | (RTCInboundRtpStreamStats & { type: "inbound-rtp" });
type Reading = AudioStat & (AudioReading | { type: Exclude<RTCStatsType, AudioReading["type"]> });
type VoiceTotals = { received: number; lost: number; samples: number; concealed: number; buffered: number; emitted: number };
type StatsTrack = Pick<Track, "getRTCStatsReport">;
type LinkOptions = {
  tutor: () => string | null;
  audioTracks: (room: Room) => { mic?: StatsTrack; voices: StatsTrack[] };
  browser: string;
  every?: number;
  timers?: Pick<Window, "setInterval" | "clearInterval">;
};

/** The tutor's method that takes a report (apps/agent worker.py). */
export const LINK_RPC = "client_link";
/** How often the statistics are read and sent. */
export const LINK_EVERY_MS = 10_000;

const share = (part: number, whole: number) => (whole > 0 ? Math.round(Math.min(1, part / whole) * 10_000) / 10_000 : undefined);
const ms = (seconds: number) => Math.round(seconds * 1000);
const audio = (stat: AudioStat) => (stat.kind ?? stat.mediaType) === "audio";
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const count = (value: number | undefined) => (finite(value) ? Math.max(0, value) : 0);

/** The browser's family by its engine; every browser on an iPhone or an iPad is Safari's. */
export function browserFamily(userAgent: string) {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "safari";
  if (/Firefox\//.test(userAgent)) return "firefox";
  if (/Chrome\/|Chromium\//.test(userAgent)) return "chrome";
  if (/Safari\//.test(userAgent)) return "safari";
  return "other";
}

export class LinkStats {
  // By SSRC, each stream's latest totals.
  #mic = new Map<number, number>();
  #micLost = new Map<number, number>();
  #voice = new Map<number, VoiceTotals>();
  #micJitter = 0;
  #voiceJitter = 0;
  #roundTrip = 0;

  /**
   * One reading: `report` is an RTCStatsReport (anything with forEach over
   * its stats), of the microphone's sender (`which` "mic") or of the
   * tutor's voice's receiver ("voice").
   */
  take(report: RTCStatsReport | undefined, which: Stream) {
    if (!report) return;
    report.forEach((stat: Reading) => {
      if (stat.type === "candidate-pair" && stat.nominated && finite(stat.currentRoundTripTime)) {
        this.#roundTrip = Math.max(this.#roundTrip, stat.currentRoundTripTime);
        return;
      }
      if (!audio(stat)) return;
      if (which === "mic" && stat.type === "outbound-rtp") {
        this.#mic.set(stat.ssrc, count(stat.packetsSent));
      } else if (which === "mic" && stat.type === "remote-inbound-rtp") {
        this.#micLost.set(stat.ssrc, count(stat.packetsLost));
        if (finite(stat.jitter)) this.#micJitter = Math.max(this.#micJitter, stat.jitter);
        if (finite(stat.roundTripTime)) this.#roundTrip = Math.max(this.#roundTrip, stat.roundTripTime);
      } else if (which === "voice" && stat.type === "inbound-rtp") {
        this.#voice.set(stat.ssrc, {
          received: count(stat.packetsReceived),
          lost: count(stat.packetsLost),
          samples: count(stat.totalSamplesReceived),
          concealed: count(stat.concealedSamples),
          buffered: count(stat.jitterBufferDelay),
          emitted: count(stat.jitterBufferEmittedCount),
        });
        if (finite(stat.jitter)) this.#voiceJitter = Math.max(this.#voiceJitter, stat.jitter);
      }
    });
  }

  /** What the readings add up to, as the agent keeps it; `browser` from browserFamily. */
  summary(browser?: string) {
    const out: Record<string, number | string> = {};
    const put = (name: string, value: number | undefined) => {
      if (value !== undefined && Number.isFinite(value)) out[name] = value;
    };
    const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);
    // What LiveKit's server reports back of the microphone; nothing before its first report.
    if (this.#mic.size && this.#micLost.size) {
      put("client_mic_loss_share", share(sum(this.#micLost.values()), sum(this.#mic.values())));
      put("client_mic_jitter_ms_max", ms(this.#micJitter));
    }
    if (this.#voice.size) {
      const voice = [...this.#voice.values()];
      const total = (key: keyof VoiceTotals) => voice.reduce((sum, stream) => sum + stream[key], 0);
      const received = total("received");
      const lost = total("lost");
      put("client_voice_loss_share", share(lost, received + lost));
      put("client_voice_concealed_share", share(total("concealed"), total("samples")));
      put("client_voice_jitter_ms_max", ms(this.#voiceJitter));
      const emitted = total("emitted");
      if (emitted > 0) put("client_voice_buffer_ms", ms(total("buffered") / emitted));
    }
    if (this.#roundTrip > 0) put("client_rtt_ms_max", ms(this.#roundTrip));
    if (Object.keys(out).length && browser) out.client_browser = browser;
    return out;
  }
}

/**
 * Reads `room`'s statistics every LINK_EVERY_MS and sends what they add up to
 * to the tutor, `tutor()` naming it (null while there is none). Returns
 * `stop()`, which sends the last summary once more, without waiting. Nothing
 * here can stop a session: a reading or a report that fails is skipped.
 * `audioTracks(room)` gives the microphone's track and the tutor's voices.
 */
export function followLink(room: Room, { tutor, audioTracks, browser, every = LINK_EVERY_MS, timers = globalThis }: LinkOptions) {
  const stats = new LinkStats();
  let stopped = false;
  const send = () => {
    const identity = tutor();
    const summary = stats.summary(browser);
    if (!identity || !Object.keys(summary).length) return;
    room.localParticipant
      .performRpc({ destinationIdentity: identity, method: LINK_RPC, payload: JSON.stringify(summary) })
      .catch(() => undefined);
  };
  const read = async () => {
    const { mic, voices } = audioTracks(room);
    const reading = async (track: StatsTrack | undefined, which: Stream) => {
      try {
        stats.take(await track?.getRTCStatsReport(), which);
      } catch {
        // A track that closed meanwhile has no statistics: the next reading tries again.
      }
    };
    await Promise.all([reading(mic, "mic"), ...voices.map((voice) => reading(voice, "voice"))]);
    if (!stopped) send();
  };
  const timer = timers.setInterval(() => {
    read().catch(() => undefined);
  }, every);
  return {
    stats,
    read,
    stop() {
      if (stopped) return;
      stopped = true;
      timers.clearInterval(timer);
      send();
    },
  };
}
