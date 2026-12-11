// admin.meetaule.com: the team's console on the server (apps/admin). Every
// address goes to the server as it came, the bare one included: the console
// has its own sign-in page and sends nobody anywhere else. The console is
// reached through the Cloudflare Tunnel that runs on the server (the ORIGIN
// binding), and no other way. One secret of the Worker: EDGE_SECRET, which it
// adds to every request and without which the console answers nothing (the
// console's ADMIN_EDGE_SECRET). Through the tunnel a request arrives at the
// console from the server's own address, so the secret is still what says it
// came from here.

import type { FetchBinding } from "./bindings.ts";

interface Env {
  EDGE_SECRET?: string;
  ORIGIN?: FetchBinding;
}

// The console as the tunnel reaches it: its own port on that machine.
const INSIDE = "http://127.0.0.1:8092";

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    // Only over https: in plain http the page, a code or the session's cookie
    // could be read or changed on the way, before the browser keeps HSTS.
    if (url.protocol !== "https:") return refuse(403, "Entra por https://admin.meetaule.com\n");
    // Without its secret, or its way to the server (the tunnel's binding), it forwards nothing.
    if (!env.EDGE_SECRET || !env.ORIGIN) return withTransportSecurity(refuse(503, "La consola no está configurada.\n"));
    // The incoming request's headers cannot be changed; a copy can.
    const headers = new Headers(request.headers);
    stripAnalyticsCookies(headers);
    // That it came through this Worker, and from whom: the address Cloudflare
    // saw, which the console counts its sign-in limits by. Both are set over
    // whatever the request carried.
    headers.set("X-Edge-Secret", env.EDGE_SECRET);
    const client = request.headers.get("cf-connecting-ip");
    if (client) headers.set("X-Client-IP", client);
    else headers.delete("X-Client-IP");
    // The console never redirects; whatever the server answers comes back, never followed.
    return withTransportSecurity(await toServer(request, url, headers, env.ORIGIN, INSIDE));
  },
};

// How a request goes on to the server, and its answer comes back, never
// followed: through the Cloudflare Tunnel that runs on the server (the ORIGIN
// binding, a Workers VPC service), encrypted all the way, to the address
// `inside`: a host and port on that machine, which only name the Host the
// server sees, since the binding itself fixes where it leads. There is no
// other way: the server's ports answer that machine alone. If the tunnel
// cannot be reached the binding's fetch throws, and the request fails as one
// to a server that is down does. The forwarding Workers that pass a request's
// parts carry this same function (test_edge.py checks it).
function toServer(request: Request, url: URL, headers: Headers, origin: FetchBinding, inside: string) {
  const target = new URL(inside);
  target.pathname = url.pathname;
  target.search = url.search;
  const written = request.method !== "GET" && request.method !== "HEAD";
  return origin.fetch(target.toString(), { method: request.method, headers, redirect: "manual", ...(written ? { body: request.body } : {}) });
}

/** An answer of the Worker's own, never kept. */
function refuse(status: number, text: string) {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

// Every answer over https tells the browser to keep to https for this host for
// a year, whatever the console set. Neither includeSubDomains nor preload: the
// other hosts of meetaule.com are not this Worker's to commit. A WebSocket's
// 101 goes back as it came, since a copy cannot carry its socket. The
// forwarding Workers carry this same function (test_edge.py checks it).
function withTransportSecurity(response: Response) {
  if (response.status === 101) return response;
  const secured = new Response(response.body, response);
  secured.headers.set("Strict-Transport-Security", "max-age=31536000");
  return secured;
}

// The brand site and the shop leave their analytics cookies on all of
// meetaule.com, so the browser sends them here too: Google Analytics' (_ga,
// _ga_<ID>), PostHog's, and aule_consent, the visitor's answer about them. The
// team's console has no use for them either. This is the same function as the
// other forwarding Workers carry (test_edge.py checks it).
function stripAnalyticsCookies(headers: Headers) {
  const cookie = headers.get("cookie");
  if (cookie === null) return;
  const pairs = cookie.split(";");
  const kept = pairs.filter((pair) => {
    // A name is what comes before the pair's first "=", or the whole pair.
    const name = pair.split("=", 1)[0].trim();
    const google = name === "_ga" || name.startsWith("_ga_");
    // The names posthog-js (read in 1.447.12) gives its cookies, <key> being the
    // project key: ph_<key>_posthog, the visitor's ID, and ph_<key>_posthog_cpm
    // beside it; __ph_opt_in_out_<key> if its consent record is kept in a cookie;
    // and two probes it deletes at once. Names a site may choose instead
    // (persistence_name and the like) are not caught: the store must not choose any.
    const posthog =
      /^ph_.+_posthog(_cpm)?$/.test(name) ||
      name.startsWith("__ph_opt_in_out_") ||
      name.startsWith("__ph_cookie_support_") ||
      name.startsWith("dmn_chk_");
    return !google && !posthog && name !== "aule_consent";
  });
  // A Worker reads a header as UTF-8 text, so writing it back would turn a byte
  // that is not UTF-8 into U+FFFD: a header with nothing to take out stays as it came.
  if (kept.length === pairs.length) return;
  const left = kept.map((pair) => pair.trim()).filter((pair) => pair !== "");
  if (left.length === 0) headers.delete("cookie");
  else headers.set("cookie", left.join("; "));
}
