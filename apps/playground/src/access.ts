// The access code, a limit on wrong guesses, whether a write comes from the
// page itself, and which client a request is for.

import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIPv4, isIPv6 } from "node:net";

import type { Settings } from "./config.ts";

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


/** Whether a connection comes from this machine itself: where the tunnel hands over what the Workers send. */
export const fromThisMachine = (peer: string | undefined) => peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";

/**
 * Who a request comes from, as a limit counts it: an IPv4 address as it is, an
 * IPv6 address by its /64, which one subscriber usually holds whole, and null
 * for anything that is no address (as the console's limits.ts and the edge's
 * Worker count theirs).
 */
export function clientKey(address: string | undefined): string | null {
  const text = (address ?? "").trim().replace(/%.*$/, "").toLowerCase();
  if (isIPv4(text)) return text;
  if (!isIPv6(text)) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (mapped && isIPv4(mapped[1]!)) return mapped[1]!;
  // Written out in full: "::" stands for as many zero groups as are missing,
  // and a dotted IPv4 tail for two groups.
  const groups = (part: string) => (part === "" ? [] : part.split(":"));
  const width = (parts: string[]) => parts.reduce((sum, part) => sum + (part.includes(".") ? 2 : 1), 0);
  const [left, right] = text.includes("::") ? text.split("::").map(groups) : [groups(text), []];
  const full = [...left!, ...Array<string>(8 - width(left!) - width(right!)).fill("0"), ...right!];
  return `${full
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/** The header in which the page's Worker passes on the client address Cloudflare saw (infra/edge/src/playground.ts). */
export const CLIENT_ADDRESS_HEADER = "x-aule-client-ip";

/**
 * Names the client a request is for, for the platform to count sign-in codes
 * by (session.ts emailCode); null when it cannot be told, and the request is
 * then limited by its address alone, as before.
 *
 * The address is the one the page's Worker read from Cloudflare and set over
 * whatever the request carried. Cloudflare refuses a visitor's request that
 * brings a CF-Connecting-IP of its own (error 1000), so a browser cannot name
 * itself through the Worker. The header is believed only on a connection from
 * this machine, where the tunnel hands over what the Worker sends: on the open
 * port any Worker of any Cloudflare account can write it.
 *
 * What the platform gets is not the address: a keyed hash of it, with a key
 * derived from this server's own secret, so the name says nothing outside
 * (an unkeyed hash of an IPv4 address is undone by trying them all). The key
 * cannot sign a room token or a recovery ticket.
 */
export function clientNamer(settings: Pick<Settings, "livekitApiKey" | "livekitApiSecret">) {
  const key = Buffer.from(hkdfSync("sha256", settings.livekitApiSecret, settings.livekitApiKey, "aule.playground.client.v1", 32));
  return (request: Pick<IncomingMessage, "headers" | "socket">): string | null => {
    if (!fromThisMachine(request.socket.remoteAddress)) return null;
    const passed = request.headers[CLIENT_ADDRESS_HEADER];
    const client = clientKey(typeof passed === "string" ? passed : undefined);
    return client === null ? null : createHmac("sha256", key).update(client).digest("hex");
  };
}
