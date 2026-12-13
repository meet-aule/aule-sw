// The family's side of the audio link (AUL-8): the browser's WebRTC statistics,
// added up per stream and sent to the tutor as numbers only. The agent and
// LiveKit's server share a machine, so only the page can measure what the
// child heard.
import assert from "node:assert/strict";
import { test } from "node:test";

import { LINK_RPC, LinkStats, browserFamily, followLink } from "../web/src/link-stats.ts";

/** An RTCStatsReport as browsers give it: a map of stats by id. */
const report = (...stats: { type: string; [key: string]: unknown }[]) => new Map(stats.map((stat, i) => [`s${i}`, stat]));

const round = (value: number) => Math.round(value * 10_000) / 10_000;
const micSent = (ssrc: number, packetsSent: number) => ({ type: "outbound-rtp", kind: "audio", ssrc, packetsSent });
const micBack = (ssrc: number, packetsLost: number, jitter: number, roundTripTime: number) =>
  ({ type: "remote-inbound-rtp", kind: "audio", ssrc, packetsLost, jitter, roundTripTime, fractionLost: 0.1 });
const voice = (ssrc: number, { received, lost, jitter, samples, concealed, buffered = 0, emitted = 0 }: {
  received: number; lost: number; jitter: number; samples: number; concealed: number; buffered?: number; emitted?: number;
}) => ({
  type: "inbound-rtp", kind: "audio", ssrc, packetsReceived: received, packetsLost: lost, jitter,
  totalSamplesReceived: samples, concealedSamples: concealed, jitterBufferDelay: buffered, jitterBufferEmittedCount: emitted,
});

// Regression: #492 (AUL-8), the tutor's voice broke up at home and the agent's own statistics showed a clean link
test("each stream keeps its latest totals, a new stream adds to them, and the summary is numbers and a browser family", () => {
  const stats = new LinkStats();
  assert.deepEqual(stats.summary("chrome"), {}, "no readings, no report");

  stats.take(report(micSent(1, 500), micBack(1, 10, 0.02, 0.15)), "mic");
  stats.take(report(
    voice(9, { received: 400, lost: 20, jitter: 0.03, samples: 96_000, concealed: 4_800, buffered: 48, emitted: 480 }),
    { type: "candidate-pair", nominated: true, currentRoundTripTime: 0.18 },
  ), "voice");
  // Later readings of the same streams replace the first.
  stats.take(report(micSent(1, 1_000), micBack(1, 30, 0.01, 0.42)), "mic");
  stats.take(report(voice(9, { received: 900, lost: 100, jitter: 0.08, samples: 192_000, concealed: 19_200, buffered: 96, emitted: 960 })), "voice");
  // A voice after a reconnection is a new stream.
  stats.take(report(voice(10, { received: 100, lost: 0, jitter: 0.01, samples: 48_000, concealed: 0, buffered: 4, emitted: 40 })), "voice");

  assert.deepEqual(stats.summary("safari"), {
    client_mic_loss_share: 0.03,
    client_mic_jitter_ms_max: 20,
    client_rtt_ms_max: 420,
    client_voice_loss_share: round(100 / 1_100),
    client_voice_concealed_share: round(19_200 / 240_000),
    client_voice_jitter_ms_max: 80,
    client_voice_buffer_ms: 100,
    client_browser: "safari",
  });
});

test("video, the other direction's statistics and missing counters are not counted", () => {
  const stats = new LinkStats();
  stats.take(report({ ...voice(3, { received: 10, lost: 10, jitter: 1, samples: 1, concealed: 1 }), kind: "video" }), "voice");
  // An inbound stream among the microphone's sender statistics, and an outbound among the voice's.
  stats.take(report(voice(4, { received: 10, lost: 10, jitter: 1, samples: 1, concealed: 1 })), "mic");
  stats.take(report(micSent(5, 10)), "voice");
  // Not nominated: not the pair in use.
  stats.take(report({ type: "candidate-pair", nominated: false, currentRoundTripTime: 3 }), "voice");
  assert.deepEqual(stats.summary("chrome"), {});

  // Sent but not yet reported back: no loss is claimed. Safari's older mediaType counts as kind.
  stats.take(report({ type: "outbound-rtp", mediaType: "audio", ssrc: 6, packetsSent: 50 }), "mic");
  stats.take(report({ type: "inbound-rtp", mediaType: "audio", ssrc: 7, packetsReceived: 50, packetsLost: -2 }), "voice");
  assert.deepEqual(stats.summary(undefined), { client_voice_loss_share: 0, client_voice_jitter_ms_max: 0 });
});

test("the browser is named by its family only", () => {
  const families = {
    "Mozilla/5.0 (iPad; CPU OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1": "safari",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1": "safari",
    "Mozilla/5.0 (Linux; Android 13; SM-A135M) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36": "chrome",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0": "chrome",
    "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0": "firefox",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15": "safari",
    "": "other",
  };
  for (const [agent, family] of Object.entries(families)) assert.equal(browserFamily(agent), family, agent);
});

test("the page reads every interval, sends the tutor a summary, and once more as it stops", async () => {
  type Room = Parameters<typeof followLink>[0];
  type Request = Parameters<Room["localParticipant"]["performRpc"]>[0];
  const sent: Request[] = [];
  const timers = {
    tick: null as TimerHandler | null,
    setInterval(callback: TimerHandler, every?: number) {
      assert.equal(every, 10_000);
      this.tick = callback;
      return 7;
    },
    clearInterval(id?: number) {
      assert.equal(id, 7);
      this.tick = null;
    },
  };
  const room = {
    localParticipant: {
      performRpc: async (request: Request) => {
        sent.push(request);
        return "ok";
      },
    },
  };
  let tutor: string | null = null;
  const mic = { getRTCStatsReport: async () => report(micSent(1, 100), micBack(1, 5, 0.01, 0.2)) };
  const gone = { getRTCStatsReport: async () => { throw new Error("closed"); } };
  const quiet = { getRTCStatsReport: async () => undefined };
  const voices = [{ getRTCStatsReport: async () => report(voice(2, { received: 90, lost: 10, jitter: 0.02, samples: 100, concealed: 5 })) }, gone, quiet];
  const following = followLink(room as Room, { tutor: () => tutor, audioTracks: () => ({ mic, voices }), browser: "firefox", timers });

  // Before the tutor is in, readings are kept but nothing is sent.
  await following.read();
  assert.equal(sent.length, 0);
  tutor = "agent-1";
  await following.read();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].destinationIdentity, "agent-1");
  assert.equal(sent[0].method, LINK_RPC);
  assert.deepEqual(JSON.parse(sent[0].payload), {
    client_mic_loss_share: 0.05,
    client_mic_jitter_ms_max: 10,
    client_rtt_ms_max: 200,
    client_voice_loss_share: 0.1,
    client_voice_concealed_share: 0.05,
    client_voice_jitter_ms_max: 20,
    client_browser: "firefox",
  });
  assert.doesNotMatch(sent[0].payload, /Mozilla|\d+\.\d+\.\d+\.\d+/, "no user agent, no address");

  following.stop();
  assert.equal(timers.tick, null, "no more readings");
  assert.equal(sent.length, 2, "the last report goes as the session ends");
  following.stop();
  assert.equal(sent.length, 2, "once");
});
