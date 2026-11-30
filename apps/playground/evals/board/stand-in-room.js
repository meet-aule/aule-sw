// A stand-in for livekit-client.js, for session-layout.mjs: a room that connects
// to nothing, with a tutor the script moves by hand. It has only what app.js
// calls. `window.standIn` is the script's handle on the room the page opened.
(() => {
  const names = (list) => Object.fromEntries(list.map((name) => [name, name]));
  const RoomEvent = names([
    "AudioPlaybackStatusChanged", "ActiveSpeakersChanged", "ParticipantConnected", "ParticipantAttributesChanged",
    "ParticipantDisconnected", "TrackSubscribed", "TrackUnsubscribed", "LocalTrackPublished", "TrackMuted",
    "TrackUnmuted", "Reconnecting", "SignalReconnecting", "Reconnected", "Disconnected",
  ]);
  const ParticipantKind = { AGENT: "agent" };
  const TUTOR = "tutor";
  let segments = 0;

  class Room {
    #handlers = new Map();
    #streams = new Map();
    canPlaybackAudio = true;
    remoteParticipants = new Map();
    localParticipant = {
      identity: "student",
      isSpeaking: false,
      isCameraEnabled: false,
      trackPublications: new Map(),
      registerRpcMethod() {},
      getTrackPublication() {},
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

    on(event, handler) {
      this.#handlers.set(event, handler);
      return this;
    }

    registerTextStreamHandler(topic, handler) {
      this.#streams.set(topic, handler);
    }

    async connect() {}
    async startAudio() {}
    disconnect() {}

    /** The tutor comes in, ready: turns held by a button, a camera it can be shown, a board to tap. */
    tutorJoins(attributes = {}) {
      const tutor = {
        identity: TUTOR,
        kind: ParticipantKind.AGENT,
        trackPublications: new Map(),
        attributes: { "lk.agent.state": "listening", "aule.turns": "manual", "aule.show_work": "rpc", "aule.board.v1": "1", ...attributes },
      };
      this.remoteParticipants.set(TUTOR, tutor);
      this.#handlers.get(RoomEvent.ParticipantConnected)?.(tutor);
    }

    #send(topic, text, attributes) {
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
    says(text) {
      this.#send("lk.transcription", text);
    }

    /** Answers to tap under the tutor's last line (contracts/choices). */
    offers(choices) {
      this.#send("aule.choices", JSON.stringify(choices));
    }

    /** Something for the board (contracts/visuals). */
    shows(visual) {
      this.#send("aule.visual", JSON.stringify(visual));
    }
  }

  window.LivekitClient = {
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
})();
