// A photo of a homework page taken with a phone: what the session's screen, the
// phone's page and the server say to each other. The rules are the server's
// (src/capture.ts); this file is only the shapes.

/** What the screen sends to api/capture, api/capture/take and api/capture/revoke: the session it is in. */
export type CaptureRequest = { session_id: string };

/**
 * The answer to api/capture. `url` is the address the phone opens, with the
 * code as its fragment, which a browser sends to no server; `expires_in` is how
 * many seconds the code lasts.
 */
export type CaptureCode = { url: string; expires_in: number };

/** The one thing a phone sends, to api/capture/photo, with the code as its bearer. */
export const PHOTO_TYPE = "image/jpeg";
export const MAX_PHOTO_BYTES = 1_000_000;
/** The longest side of a photo, in pixels: what the tutor takes (contracts/photo). */
export const MAX_PHOTO_SIDE = 1024;

/**
 * Why the screen was refused. `capture_gone` (410) says the session has no
 * code of this sign-in's any more (it expired, was spent or revoked, or the
 * server restarted) and the screen may ask for another; `capture_limit` (429),
 * that the session has had all its codes or photos.
 */
export const CAPTURE_ERRORS = [
  "not_signed_in",
  "wrong_origin",
  "bad_request",
  "not_found",
  "session_over",
  "capture_limit",
  "capture_gone",
] as const;
export type CaptureError = (typeof CAPTURE_ERRORS)[number];

/**
 * Why a phone's photo was refused: all it is ever told besides an empty 204.
 * `wrong_code` (401) is one answer for a code that never was, one that expired
 * and one that is spent.
 */
export const PHOTO_ERRORS = [
  "wrong_code",
  "too_many_attempts",
  "wrong_origin",
  "not_jpeg",
  "too_large",
  "has_exif",
  "sides_too_long",
  "photo_pending",
  "busy",
] as const;
export type PhotoError = (typeof PHOTO_ERRORS)[number];
