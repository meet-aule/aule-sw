// device.meetaule.com: where an Aule device talks to the server. Its sign-in
// routes go to the platform (check-in, activation, a session) and its voice
// WebSocket to the device bridge (apps/device-bridge), each through the
// Cloudflare Tunnel that runs on the server (the PLATFORM and BRIDGE bindings)
// and no other way. Nothing else is served: the firmware files stay on the
// updater's own Worker (ota.ts), which reaches no server. One secret of the
// Worker: EDGE_SECRET, which it adds to every request it forwards and without
// which it forwards nothing (the platform's and the bridge's
// AULE_DEVICE_EDGE_SECRET). Through the tunnel a request arrives from the
// server's own address, so the secret is what says it came from here.

import type { FetchBinding, RateLimitBinding } from "./bindings.ts";

interface Env {
  EDGE_SECRET?: string;
  PLATFORM?: FetchBinding;
  BRIDGE?: FetchBinding;
  DEVICE_CHECKIN?: RateLimitBinding;
  DEVICE_SESSION?: RateLimitBinding;
}

interface Route {
  method: "GET" | "POST";
  binding: "PLATFORM" | "BRIDGE";
  inside: string;
  limit?: "DEVICE_CHECKIN" | "DEVICE_SESSION";
  socket?: boolean;
}

// The platform and the bridge as the tunnel reaches them: their own ports on that machine.
const PLATFORM = "http://127.0.0.1:8091";
const BRIDGE = "http://127.0.0.1:8095";

// Every address served, exactly as the firmware writes it: the method, the
// binding and port it goes to, and the count a client is held to. Any other
// spelling, a doubled slash included, reaches nobody.
const ROUTES = new Map<string, Route>([
  // Check-in, at boot and while the device waits to be linked, and activation,
  // which it asks again every few seconds while a guardian types the code.
  ["/ota/", { method: "POST", binding: "PLATFORM", inside: PLATFORM, limit: "DEVICE_CHECKIN" }],
  ["/ota/activate", { method: "POST", binding: "PLATFORM", inside: PLATFORM, limit: "DEVICE_CHECKIN" }],
  // A session, and the socket it is spoken on: one of each per press of a talk.
  ["/ota/session", { method: "POST", binding: "PLATFORM", inside: PLATFORM, limit: "DEVICE_SESSION" }],
  ["/v1/", { method: "GET", binding: "BRIDGE", inside: BRIDGE, limit: "DEVICE_SESSION", socket: true }],
  ["/v1", { method: "GET", binding: "BRIDGE", inside: BRIDGE, limit: "DEVICE_SESSION", socket: true }],
  // Whether the bridge answers, through the tunnel: its version, nothing more.
  ["/healthz", { method: "GET", binding: "BRIDGE", inside: BRIDGE }],
]);
// A device's JSON is a few hundred bytes; the updater takes 16 KiB as well.
const MOST_BODY_BYTES = 16_384;
// How long a refused client is told to wait: the minute the bindings count in.
const WAIT_SECONDS = 60;

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    // Nothing in plain http or ws: a session's answer and the socket's bearer
    // are room tokens. A device does not follow a redirect, so it is refused,
    // as the updater refuses one.
    if (url.protocol !== "https:") return uncached(answer(426, "https_required"), url);
    const route = ROUTES.get(url.pathname);
    if (!route) return uncached(answer(404, "not_found"), url);
    // No address carries anything: a token in one would reach logs on the way.
    if (url.search) return uncached(answer(400, "query_not_supported"), url);
    if (request.method !== route.method) return uncached(answer(405, "method_not_allowed"), url);
    if (route.socket && request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return uncached(answer(426, "websocket_required"), url);
    }
    if (Number(request.headers.get("content-length")) > MOST_BODY_BYTES) {
      return uncached(answer(413, "body_too_large"), url);
    }
    // Without its secret, or its way to the server, it forwards nothing.
    const binding = env[route.binding];
    if (!env.EDGE_SECRET || !binding) return uncached(answer(503, "unavailable"), url);
    const refused = await refusal(request, route, env);
    if (refused) return uncached(refused, url);
    let response;
    try {
      response = await toServer(request, url, binding, env.EDGE_SECRET, route);
    } catch (error) {
      // The tunnel could not be reached, or would not open the socket. Only the
      // kind of error is written: never an address, a header or a body.
      console.error(`the device's request did not reach the server (${(error as { name?: string } | null)?.name ?? "Error"})`);
      return uncached(answer(502, "unavailable"), url);
    }
    return uncached(response, url);
  },
};

// How a request goes on, a socket's upgrade included: through the Cloudflare
// Tunnel that runs on the server (a Workers VPC service), encrypted all the
// way, to `inside`: a host and port on that machine, which only name the Host
// the server sees, since the binding itself fixes where it leads. What goes is
// a Request built from the incoming one, which is what carries a socket's
// upgrade, as LiveKit's Worker sends its own; a device has no cookies, so any
// go, and the Worker's secret is set over whatever the request carried.
function toServer(request: Request, url: URL, binding: FetchBinding, secret: string, route: Route) {
  const target = new URL(route.inside);
  target.pathname = url.pathname;
  const forwarded = new Request(target.toString(), request);
  forwarded.headers.delete("cookie");
  forwarded.headers.set("X-Edge-Secret", secret);
  return binding.fetch(forwarded);
}

/** An answer of the Worker's own, in the platform's shape, never kept. */
function answer(status: number, code: string) {
  const headers: Record<string, string> = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (status === 429) headers["Retry-After"] = String(WAIT_SECONDS);
  return Response.json({ error: { code, message: code.replaceAll("_", " ") } }, { status, headers });
}

/**
 * The answer to a client that has asked too often this minute, or null when
 * the request may go on: a route with no count, a Worker without the binding,
 * and a count that could not be made, which is said in the Worker's logs and
 * holds nobody up. Cloudflare counts in each of its locations with no
 * storage, so the count is close, not exact.
 */
async function refusal(request: Request, route: Route, env: Env) {
  const limit = route.limit ? env[route.limit] : undefined;
  if (!limit) return null;
  try {
    const { success } = await limit.limit({ key: clientKey(request.headers.get("cf-connecting-ip")) });
    if (success) return null;
  } catch (error) {
    console.error(`the device limit could not be counted (${(error as { name?: string } | null)?.name ?? "Error"}); the request went on`);
    return null;
  }
  return answer(429, "too_many_requests");
}

// Every answer is the server's or the Worker's own for this one request:
// none is kept by Cloudflare or anything on the way, whatever the server set.
// Over https it also tells a client to keep to https for this host for a year.
// A WebSocket's 101 goes back as it came, since a copy cannot carry its socket.
function uncached(response: Response, url: URL) {
  if (response.status === 101) return response;
  const secured = new Response(response.body, response);
  secured.headers.set("Cache-Control", "no-store");
  if (url.protocol === "https:") secured.headers.set("Strict-Transport-Security", "max-age=31536000");
  return secured;
}

/**
 * Who a request comes from, as the limits count it: an IPv4 address as it is,
 * an IPv6 address by its /64, which one subscriber usually holds whole, and
 * anything else as one shared "unknown" (as the console's limits.ts counts).
 */
function clientKey(address: string | null) {
  const text = (address ?? "").trim().toLowerCase();
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
  if (ipv4.test(text)) return text;
  if (!/^[0-9a-f:.]*:[0-9a-f:.]*$/.test(text)) return "unknown";
  if (text.startsWith("::ffff:") && ipv4.test(text.slice(7))) return text.slice(7);
  // Written out in full: "::" stands for as many zero groups as are missing.
  const groups = (part: string) => (part === "" ? [] : part.split(":"));
  const [left, right] = text.includes("::") ? text.split("::", 2).map(groups) : [groups(text), []];
  const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${full.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
