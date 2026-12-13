// A photo of a homework page taken with a phone. The session's screen asks for
// a code and shows it; the phone that reads it can do one thing with it, send
// a JPEG; and only the sign-in that asked collects the photo, once. Codes and
// photos live in this process's memory: never on disk, never in a log, and a
// restart forgets them. The routes are in server.ts.

import { createHash, randomBytes } from "node:crypto";

import { MAX_PHOTO_SIDE } from "../web/src/contracts/capture.ts";

/** How long a code lasts, where the session itself has that long left. */
export const CODE_SECONDS = 300;
// One scan serves «take another» twice.
const PHOTOS_PER_CODE = 3;
const CODES_PER_SESSION = 6;
const PHOTOS_PER_SESSION = 10;
// Photos waiting for their screen, over every session: with a megabyte each at
// most, what this process may hold of them.
const PENDING_PHOTOS = 64;
// A session's counts are kept a while past what the platform said was left of
// it, in case the two clocks differ.
const COUNT_GRACE_MS = 600_000;
// 128 random bits in base64url.
const CODE = /^[A-Za-z0-9_-]{22}$/;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** Who asked for a code: a hash of the guardian's token, never the token (as recovery.ts keeps its owner). */
export const ownerOf = (token: string) => digest(token);

type Code = {
  session: string;
  owner: string;
  expires: number;
  /** The photos this code has taken, collected or not. */
  photos: number;
  /** The one photo waiting for its screen. */
  waiting: Buffer | null;
  timer: NodeJS.Timeout;
};

/** Why a code takes no photo now. A code that never was, an expired one and a spent one are one answer. */
export type Refusal = "wrong_code" | "photo_pending" | "busy";

export class Captures {
  private readonly now: () => number;
  // By the SHA-256 of each code: the code itself is kept nowhere.
  private readonly codes = new Map<string, Code>();
  // Each session's one live code, by that hash.
  private readonly live = new Map<string, string>();
  private readonly counts = new Map<string, { codes: number; photos: number; until: number }>();
  private pending = 0;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /**
   * A new code for `session`, asked for by `owner`; the session's earlier one
   * ends with it. `seconds` is what the platform says is left of the session,
   * which a code never outlives. Null when the session has had its codes or
   * its photos.
   */
  mint(session: string, owner: string, seconds: number): { code: string; seconds: number } | null {
    const now = this.now();
    for (const [id, count] of this.counts) if (count.until <= now) this.counts.delete(id);
    const lasts = Math.min(CODE_SECONDS, Math.floor(seconds));
    const count = this.counts.get(session) ?? { codes: 0, photos: 0, until: 0 };
    if (lasts <= 0 || count.codes >= CODES_PER_SESSION || count.photos >= PHOTOS_PER_SESSION) return null;
    this.drop(this.live.get(session));
    count.codes += 1;
    count.until = Math.max(count.until, now + seconds * 1000 + COUNT_GRACE_MS);
    this.counts.set(session, count);
    const code = randomBytes(16).toString("base64url");
    const key = digest(code);
    // The photo leaves memory when its code ends, asked for or not.
    const timer = setTimeout(() => this.drop(key), lasts * 1000);
    timer.unref();
    this.codes.set(key, { session, owner, expires: now + lasts * 1000, photos: 0, waiting: null, timer });
    this.live.set(session, key);
    return { code, seconds: lasts };
  }

  /** Why the phone that presents `code` may not send a photo now, before any of it is read; null when it may. */
  refusal(code: string): Refusal | null {
    const found = this.forUpload(code);
    return typeof found === "string" ? found : null;
  }

  /** Check the session bound at issue. False ends just this code. Null means the check failed. */
  async confirm(code: string, active: (session: string) => Promise<boolean | null>): Promise<Refusal | null> {
    const found = this.unspent(code);
    if (!found) return "wrong_code";
    const running = await active(found.session);
    if (running === false) {
      this.drop(digest(code));
      return "wrong_code";
    }
    // A revocation or expiry while the platform answered takes precedence over a retry.
    const refused = this.refusal(code);
    return running === null && refused !== "wrong_code" ? "busy" : refused;
  }

  /** Keeps `photo` for the screen that asked for `code`, or says why not. */
  store(code: string, photo: Buffer): Refusal | null {
    const found = this.forUpload(code);
    if (typeof found === "string") return found;
    found.waiting = photo;
    found.photos += 1;
    const count = this.counts.get(found.session);
    if (count) count.photos += 1;
    this.pending += 1;
    return null;
  }

  /** Whether a photo waits for `owner` in `session`; "gone" when the session has no code of theirs. */
  waiting(session: string, owner: string): "photo" | "none" | "gone" {
    const found = this.asked(session, owner);
    return !found ? "gone" : found.waiting ? "photo" : "none";
  }

  /** Hands the waiting photo over and forgets it: a second call has nothing. */
  collect(session: string, owner: string): Buffer | "none" | "gone" {
    const found = this.asked(session, owner);
    if (!found) return "gone";
    const photo = found.waiting;
    if (!photo) return "none";
    found.waiting = null;
    this.pending -= 1;
    // A spent code has nothing more to wait for.
    if (this.spent(found)) this.drop(this.live.get(session));
    return photo;
  }

  /** Ends the session's code, and the photo waiting with it, for the sign-in that asked for it. */
  revoke(session: string, owner: string): void {
    if (this.asked(session, owner)) this.drop(this.live.get(session));
  }

  /** The session is over: its code, its waiting photo and its counts go. */
  end(session: string): void {
    this.drop(this.live.get(session));
    this.counts.delete(session);
  }

  private spent(code: Code): boolean {
    return code.photos >= PHOTOS_PER_CODE || (this.counts.get(code.session)?.photos ?? 0) >= PHOTOS_PER_SESSION;
  }

  private unspent(code: string): Code | null {
    const key = digest(code);
    const found = CODE.test(code) ? this.codes.get(key) : undefined;
    if (!found) return null;
    if (found.expires <= this.now()) {
      this.drop(key);
      return null;
    }
    return this.spent(found) ? null : found;
  }

  // Check again when the upload finishes. Use the very code we checked:
  // a second lookup could see it expire between the two clock readings.
  private forUpload(code: string): Code | Refusal {
    const found = this.unspent(code);
    if (!found) return "wrong_code";
    if (found.waiting) return "photo_pending";
    return this.pending >= PENDING_PHOTOS ? "busy" : found;
  }

  // The session's code as the screen that asked for it reaches it. A spent
  // code stays until its last photo is collected.
  private asked(session: string, owner: string): Code | null {
    const key = this.live.get(session);
    const found = key === undefined ? undefined : this.codes.get(key);
    if (!found || found.owner !== owner) return null;
    if (found.expires <= this.now() || (this.spent(found) && !found.waiting)) {
      this.drop(key);
      return null;
    }
    return found;
  }

  private drop(key: string | undefined): void {
    const found = key === undefined ? undefined : this.codes.get(key);
    if (!found) return;
    clearTimeout(found.timer);
    if (found.waiting) this.pending -= 1;
    found.waiting = null;
    this.codes.delete(key!);
    if (this.live.get(found.session) === key) this.live.delete(found.session);
  }
}

/** Why a photo is not kept; null for one that is. */
export type PhotoProblem = "not_jpeg" | "has_exif" | "sides_too_long";

/**
 * Reads a JPEG's segments, without decoding the picture, and says what is
 * wrong with it: null for a whole baseline or progressive JPEG, from its first
 * marker to its last with nothing after, of one frame with no side over
 * MAX_PHOTO_SIDE and no APP1 segment. APP1 is where a camera writes Exif and
 * XMP: the place, the time and the phone. The phone's page takes them out; a
 * photo that still has one did not come from it.
 */
export function photoProblem(bytes: Buffer): PhotoProblem | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return "not_jpeg";
  let at = 2;
  let frames = 0;
  let scans = 0;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return "not_jpeg";
    // Any number of 0xFF may fill the space before a marker.
    while (bytes[at] === 0xff) at += 1;
    const marker = bytes[at];
    at += 1;
    // The end: only of a picture with its frame and a scan, and of the bytes too.
    if (marker === 0xd9) return frames === 1 && scans > 0 && at === bytes.length ? null : "not_jpeg";
    // What has no length, or no place outside a scan: a second start, a restart, a stuffed zero.
    if (marker === undefined || marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) return "not_jpeg";
    if (at + 2 > bytes.length) return "not_jpeg";
    const length = bytes.readUInt16BE(at);
    if (length < 2 || at + length > bytes.length) return "not_jpeg";
    if (marker === 0xe1) return "has_exif";
    // A frame's header: 0xC4, 0xC8 and 0xCC of that range are tables and a reserved marker.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      // Baseline, extended and progressive, which browsers write and read; not lossless or arithmetic.
      if (marker > 0xc2 || frames > 0 || length < 8) return "not_jpeg";
      frames += 1;
      const height = bytes.readUInt16BE(at + 3);
      const width = bytes.readUInt16BE(at + 5);
      // A height of zero is one said later, after the scan: not taken.
      if (height === 0 || width === 0) return "not_jpeg";
      if (height > MAX_PHOTO_SIDE || width > MAX_PHOTO_SIDE) return "sides_too_long";
    }
    at += length;
    if (marker !== 0xda) continue;
    if (frames === 0) return "not_jpeg";
    scans += 1;
    // The scan's coded data runs to the next marker that is neither a stuffed zero nor a restart.
    for (;;) {
      const next = bytes.indexOf(0xff, at);
      if (next === -1 || next + 1 >= bytes.length) return "not_jpeg";
      const after = bytes[next + 1];
      if (after === 0xff) at = next + 1;
      else if (after === 0x00 || (after >= 0xd0 && after <= 0xd7)) at = next + 2;
      else {
        at = next;
        break;
      }
    }
  }
  return "not_jpeg";
}
