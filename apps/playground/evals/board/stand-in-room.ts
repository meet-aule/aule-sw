// A stand-in for session-client.js, for session-layout.ts: a room that connects
// to nothing, with a tutor the script moves by hand. It has only what app.js
// calls. `window.standIn` is the script's handle on the room the page opened.
import type { Visual } from '../../web/src/board-types.ts';

type Attributes = Record<string, string>;
type Tutor = { identity: string; kind: string; trackPublications: Map<string, never>; attributes: Attributes };
type Stream = AsyncIterable<string> & { info: { id: string; attributes: Attributes }; readAll(): Promise<string> };
type StreamHandler = (reader: Stream, sender: { identity: string }) => void;

declare global {
  interface Window {
    standIn: {
      tutorJoins(attributes?: Attributes): void;
      says(text: string): void;
      offers(choices: { options: string[] }): void;
      shows(visual: Visual): void;
    };
  }
}

(() => {
  const names = (list: string[]) => Object.fromEntries(list.map((name) => [name, name]));
  const RoomEvent = names([
    "AudioPlaybackStatusChanged", "ActiveSpeakersChanged", "ParticipantConnected", "ParticipantAttributesChanged",
    "ParticipantDisconnected", "TrackSubscribed", "TrackUnsubscribed", "LocalTrackPublished", "TrackMuted",
    "TrackUnmuted", "Reconnecting", "SignalReconnecting", "Reconnected", "Disconnected",
  ]);
  const ParticipantKind = { AGENT: "agent" };
  const TUTOR = "tutor";
  let segments = 0;

  /**
   * The session's microphone as a session that came from A05 has it: in the room, closed, before any
   * press. It hears nothing and has no device behind it, and is a real track, since the page's meter
   * reads one while the bar to talk is held.
   */
  function microphone() {
    const [mediaStreamTrack] = new AudioContext().createMediaStreamDestination().stream.getAudioTracks();
    return { isMuted: true, track: { mediaStreamTrack, getRTCStatsReport: async () => undefined }, mute: async () => undefined };
  }

  class Room {
    #handlers = new Map<string, (participant: Tutor) => void>();
    #streams = new Map<string, StreamHandler>();
    #microphone = microphone();
    canPlaybackAudio = true;
    remoteParticipants = new Map<string, Tutor>();
    localParticipant = {
      identity: "student",
      isSpeaking: false,
      isCameraEnabled: false,
      trackPublications: new Map<string, never>(),
      registerRpcMethod() {},
      getTrackPublication: (source?: string) => (source === "microphone" ? this.#microphone : undefined),
      setMicrophoneEnabled: async () => undefined,
      setCameraEnabled: async () => undefined,
      publishTrack: async () => undefined,
      unpublishTrack: async () => undefined,
      performRpc: async () => "",
      sendText: async () => undefined,
    };

    constructor() {
      window.standIn = this;
    }

    on(event: string, handler: (participant: Tutor) => void) {
      this.#handlers.set(event, handler);
      return this;
    }

    registerTextStreamHandler(topic: string, handler: StreamHandler) {
      this.#streams.set(topic, handler);
    }

    async connect() {}
    async startAudio() {}
    disconnect() {}

    /** The tutor comes in, ready: turns held by a button, a camera it can be shown, a board to tap. */
    tutorJoins(attributes: Attributes = {}) {
      const tutor = {
        identity: TUTOR,
        kind: ParticipantKind.AGENT,
        trackPublications: new Map<string, never>(),
        attributes: { "lk.agent.state": "listening", "aule.turns": "manual", "aule.show_work": "rpc", "aule.board.v1": "1", ...attributes },
      };
      this.remoteParticipants.set(TUTOR, tutor);
      this.#handlers.get(RoomEvent.ParticipantConnected)?.(tutor);
    }

    #send(topic: string, text: string, attributes?: Attributes) {
      const info = { id: `segment-${++segments}`, attributes: { "lk.transcription_final": "true", ...attributes } };
      const reader = {
        info,
        readAll: async () => text,
        async *[Symbol.asyncIterator]() {
          yield text;
        },
      };
      this.#streams.get(topic)?.(reader, { identity: TUTOR });
    }

    /** A whole line of the tutor's, as its transcription brings it. */
    says(text: string) {
      this.#send("lk.transcription", text);
    }

    /** Answers to tap under the tutor's last line (contracts/choices). */
    offers(choices: { options: string[] }) {
      this.#send("aule.choices", JSON.stringify(choices));
    }

    /** Something for the board (contracts/visuals). */
    shows(visual: Visual) {
      this.#send("aule.visual", JSON.stringify(visual));
    }
  }

  const LivekitClient = {
    Room,
    RoomEvent,
    ParticipantKind,
    Track: { Kind: { Audio: "audio", Video: "video" }, Source: { Camera: "camera", Microphone: "microphone" } },
    DisconnectReason: names(["JOIN_FAILURE", "SIGNAL_CLOSE", "STATE_MISMATCH", "CONNECTION_TIMEOUT", "MEDIA_FAILURE"]),
    // A camera that shows nothing: the stage, its line and «Listo» are laid out as with a real one.
    createLocalVideoTrack: async () => ({
      mediaStreamTrack: { readyState: "live" },
      attach() {},
      detach() {},
      stop() {},
    }),
  };
  Object.assign(window, { LivekitClient });
})();
