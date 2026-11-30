// The access code, a limit on wrong guesses, and whether a write comes from the page itself.

import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compares in constant time, whatever the lengths. */
export function sameCode(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * Counts wrong codes across all clients in a sliding window. The page sits
 * behind a proxy and is used by a handful of people, so one shared counter is
 * enough to make guessing pointless without trusting forwarded addresses.
 */
export class GuessLimiter {
  private failures: number[] = [];
  private readonly max: number;
  private readonly windowMs: number;

  constructor(max = 10, windowMs = 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }

  blocked(now = Date.now()): boolean {
    this.failures = this.failures.filter((at) => now - at < this.windowMs);
    return this.failures.length >= this.max;
  }

  recordFailure(now = Date.now()): void {
    this.failures.push(now);
  }
}

/**
 * Whether the Origin a browser sent with a write is the page's own. The page's
 * public address decides (PLAYGROUND_PUBLIC_URL): behind the edge the Host
 * header is the server's own address, never the one people open. Only a server
 * with no public address, as one run by hand, goes by the request's Host.
 */
export function ownOrigin(given: string, publicUrl: string | null, host: string | undefined): boolean {
  let origin: URL;
  try {
    origin = new URL(given);
  } catch {
    return false;
  }
  if (publicUrl) return origin.origin === new URL(publicUrl).origin;
  return (origin.protocol === "http:" || origin.protocol === "https:") && origin.host === host;
}
