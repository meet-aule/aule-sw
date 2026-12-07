import { fileURLToPath } from "node:url";

export const COMPLETE = {
  AULE_CONTENT_DIR: process.env.AULE_CONTENT_DIR || fileURLToPath(new URL("../../../.test-content", import.meta.url)),
  LIVEKIT_URL: "wss://livekit.example.org",
  LIVEKIT_API_KEY: "key",
  LIVEKIT_API_SECRET: "a-secret-that-is-long-enough-for-hs256",
  PLAYGROUND_ACCESS_CODE: "correct horse battery",
};
