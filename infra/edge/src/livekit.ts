// livekit.meetaule.com: LiveKit's signalling on the server, WebSocket included
// (a Request built from the incoming one carries the upgrade), through the
// Cloudflare Tunnel that runs on the server (the ORIGIN binding) and no other
// way. The audio and video go straight to the server, not through here.

import type { FetchBinding } from "./bindings.ts";

interface Env {
  ORIGIN?: FetchBinding;
}

// LiveKit's signalling as the tunnel reaches it: its own port on that machine.
const INSIDE = "http://127.0.0.1:7880";

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    // Nothing is forwarded in plain http or ws: the address a browser connects
    // to carries its room token. A page is sent to the same address in https;
    // a socket does not follow that, and fails.
    if (url.protocol !== "https:") return toHttps(url);
    // A Worker with no way to the server (deployed without its binding) says so itself.
    if (!env.ORIGIN) return withTransportSecurity(new Response("unavailable\n", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } }));
    return withTransportSecurity(await toServer(request, url, env.ORIGIN));
  },
};

// How a request goes on to LiveKit, a socket's upgrade included: through the
// Cloudflare Tunnel that runs on the server (the ORIGIN binding, a Workers VPC
// service), encrypted all the way, to the address INSIDE: a host and port on
// that machine, which only name the Host LiveKit sees, since the binding
// itself fixes where it leads. There is no other way: the server's port
// answers that machine alone. What goes is a Request built from the incoming
// one, which is what carries a socket's upgrade. If the tunnel cannot be
// reached, or will not open the socket, the binding's fetch throws, and the
// request fails as one to a server that is down does.
function toServer(request: Request, url: URL, origin: FetchBinding) {
  const target = new URL(INSIDE);
  target.pathname = url.pathname;
  target.search = url.search;
  const forwarded = new Request(target.toString(), request);
  stripAnalyticsCookies(forwarded.headers);
  return origin.fetch(forwarded);
}

// A plain-http address, in https: the same host, path and query, on https's
// own port. A 301, so a browser asks there from now on.
function toHttps(url: URL) {
  const secure = new URL(url);
  secure.protocol = "https:";
  secure.port = "";
  return new Response(null, { status: 301, headers: { Location: secure.toString() } });
}

// Every answer over https tells the browser to keep to https for this host for
// a year. Neither includeSubDomains nor preload: the other hosts of
// meetaule.com are not this Worker's to commit. A WebSocket's 101 goes back as
// it came, since a copy cannot carry its socket. The forwarding Workers carry
// this same function (test_edge.py checks it).
function withTransportSecurity(response: Response) {
  if (response.status === 101) return response;
  const secured = new Response(response.body, response);
  secured.headers.set("Strict-Transport-Security", "max-age=31536000");
  return secured;
}

// The brand site and the shop leave their analytics cookies on all of
// meetaule.com, so the browser sends them here too: Google Analytics' (_ga,
// _ga_<ID>), PostHog's, and aule_consent, the visitor's answer about them. The
// children's app has no use for them, so they stop here, and the other cookies
// go on in their order. Both Workers carry this same function (test_edge.py
// checks it).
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
