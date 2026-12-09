// A standalone browser script because Safari unlocks audio in the initiating gesture.
// Keep just the client API the playground uses in app.js. The server still offers the full SDK.
export { ConnectionState, DisconnectReason, LogLevel, ParticipantKind, Room, RoomEvent, Track, createLocalVideoTrack, setLogExtension } from "livekit-client";
