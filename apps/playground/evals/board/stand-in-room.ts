// A stand-in for session-client.js, for session-layout.ts: a room that connects
// to nothing, with a tutor the script moves by hand. It has only what app.js
// calls. `window.standIn` is the script's handle on the room the page opened.
import type { Visual } from '../../web/src/board-types.ts';

type Attributes = Record<string, string>;
type Publication = { track: { mediaStreamTrack: MediaStreamTrack; getRTCStatsReport(): Promise<undefined> }; isMuted: boolean; mute(): Promise<void> };
type Tutor = { identity: string; kind: string; trackPublications: Map<string, never>; audioTrackPublications: Map<string, never>; attributes: Attributes };
type Stream = AsyncIterable<string> & { info: { id: string; attributes: Attributes }; readAll(): Promise<string> };
type StreamHandler = (reader: Stream, sender: { identity: string }) => void;
type IncomingRpc = (call: { callerIdentity: string; payload: string }) => Promise<string>;
type Rpc = { destinationIdentity: string; method: string; payload: string };
// A photo the page sent the tutor (contracts/photo): its stream's id, its size and its RGBA bytes' count.
type Sent = { id: string; topic: string; attributes: Attributes; bytes: number };

declare global {
  interface Window {
    standIn: {
      localParticipant: { getTrackPublication(source: string): Publication | undefined };
      tutorJoins(attributes?: Attributes): void;
      says(text: string): void;
      offers(choices: { options: string[]; multiple?: boolean; skip?: number }): void;
      shows(visual: Visual): void;
      board(request: object): Promise<{ view?: { revision: string }; applied?: boolean }>;
      answers(method: string, answer: (payload: string) => string | Promise<string>): void;
      tells(topic: string, text: string): void;
      asked: Rpc[];
      sent: Sent[];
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

  class Room {
    #handlers = new Map<string, (participant: Tutor) => void>();
    #streams = new Map<string, StreamHandler>();
    #methods = new Map<string, IncomingRpc>();
    // The microphone the page publishes as a session joins, closed, for a press to open (app.js,
    // ensureMicrophone). A camera's picture is published and taken back, and kept nowhere.
    #microphone: Publication | undefined;
    canPlaybackAudio = true;
    remoteParticipants = new Map<string, Tutor>();
    localParticipant = {
      identity: "student",
      isSpeaking: false,
      isCameraEnabled: false,
      trackPublications: new Map<string, never>(),
      registerRpcMethod: (method: string, handler: IncomingRpc) => this.#methods.set(method, handler),
      getTrackPublication: (source: string) => (source === "microphone" ? this.#microphone : undefined),
      setMicrophoneEnabled: async () => undefined,
      setCameraEnabled: async () => undefined,
      publishTrack: async (track: MediaStreamTrack, options?: { source?: string }) => {
        if (options?.source !== "microphone") return undefined;
        // The link's statistics read nothing from a room that connects to nothing.
        this.#microphone = { track: { mediaStreamTrack: track, getRTCStatsReport: async () => undefined }, isMuted: true, mute: async () => undefined };
        return this.#microphone;
      },
      unpublishTrack: async (track: unknown) => {
        if (track === this.#microphone?.track) this.#microphone = undefined;
      },
      // What the page asks the tutor, kept for a test to read, and answered as the test says.
      performRpc: async (call: Rpc) => {
        this.asked.push(call);
        const answer = this.#answers.get(call.method);
        return answer ? answer(call.payload) : "";
      },
      sendText: async () => undefined,
      // A photo the page sends the tutor: counted, and kept nowhere.
      streamBytes: async ({ topic, attributes = {} }: { topic: string; attributes?: Attributes }) => {
        const sent: Sent = { id: `photo-${++segments}`, topic, attributes, bytes: 0 };
        return {
          info: { id: sent.id },
          write: async (bytes: Uint8Array) => {
            sent.bytes += bytes.byteLength;
          },
          close: async () => {
            this.sent.push(sent);
          },
        };
      },
    };
    #answers = new Map<string, (payload: string) => string | Promise<string>>();
    asked: Rpc[] = [];
    sent: Sent[] = [];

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
        // No voice of its own: what a session's end and the link's readings look through.
        audioTrackPublications: new Map<string, never>(),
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

    /** The tutor reads or replaces the board through the page's registered RPC. */
    async board(request: object) {
      const handler = this.#methods.get("aule.board.v1");
      if (!handler) throw new Error("No board handler");
      return JSON.parse(await handler({ callerIdentity: TUTOR, payload: JSON.stringify(request) }));
    }

    /** A whole line of the tutor's, as its transcription brings it. */
    says(text: string) {
      this.#send("lk.transcription", text);
    }

    /** Answers to tap under the tutor's last line (contracts/choices). */
    offers(choices: { options: string[]; multiple?: boolean; skip?: number }) {
      this.#send("aule.choices", JSON.stringify(choices));
    }

    /** Something for the board (contracts/visuals). */
    shows(visual: Visual) {
      this.#send("aule.visual", JSON.stringify(visual));
    }

    /** How the tutor answers an RPC of the page's (the photo of the homework's `homework`). */
    answers(method: string, answer: (payload: string) => string | Promise<string>) {
      this.#answers.set(method, answer);
    }

    /** A text the tutor sends on a topic of its own (`aule.homework`). */
    tells(topic: string, text: string) {
      this.#send(topic, text);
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
