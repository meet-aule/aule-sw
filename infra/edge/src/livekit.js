// livekit.meetaule.com: LiveKit's signalling on the server, WebSocket included
// (a Request built from the incoming one carries the upgrade). The audio and
// video go straight to the server, not through here. ORIGIN_URL is a secret.

// LiveKit's signalling as the tunnel reaches it: its own port on that machine.
const INSIDE = "http://127.0.0.1:7880";
// The largest write kept in memory to be sent a second time if the tunnel
// fails. A larger one, or one that does not say its size, is passed on as it
// arrives and has no second way. A socket and a read carry nothing to keep.
const KEPT_BODY_BYTES = 65_536;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Nothing is forwarded in plain http or ws: the address a browser connects
    // to carries its room token. A page is sent to the same address in https;
    // a socket does not follow that, and fails.
    if (url.protocol !== "https:") return toHttps(url);
    return withTransportSecurity(await toServer(request, url, env));
  },
};

// How a request goes on to LiveKit, a socket's upgrade included. With the
// ORIGIN binding (a Workers VPC service) it goes through the Cloudflare Tunnel
// that runs on the server, encrypted all the way, to the address INSIDE: a
// host and port on that machine, which only name the Host LiveKit sees, since
// the binding itself fixes where it leads. Without the binding it goes to
// ORIGIN_URL in plain http, as before. During the change-over the binding has
// ORIGIN_URL behind it: if the tunnel cannot be reached, or will not open the
// socket (its fetch throws), the request goes the earlier way and one line
// says so in the Worker's logs. Either way the request is a Request built
// from the incoming one, which is what carries a socket's upgrade.
async function toServer(request, url, env) {
  const address = (base) => {
    const target = new URL(base);
    target.pathname = url.pathname;
    target.search = url.search;
    return target.toString();
  };
  // What a write carries can be sent once as it arrives. One that says it is
  // small is read first, so the same bytes can go the other way.
  const length = request.headers.get("content-length");
  const small = length !== null && /^\d+$/.test(length) && Number(length) <= KEPT_BODY_BYTES;
  const kept = env.ORIGIN && env.ORIGIN_URL && request.body !== null && small ? await request.arrayBuffer() : null;
  const again = request.body === null || kept !== null;
  const forwarded = (base) => {
    const going = kept
      ? new Request(address(base), { method: request.method, headers: request.headers, body: kept.slice(0), redirect: request.redirect })
      : new Request(address(base), request);
    stripAnalyticsCookies(going.headers);
    return going;
  };
  if (!env.ORIGIN) return fetch(forwarded(env.ORIGIN_URL));
  try {
    return await env.ORIGIN.fetch(forwarded(INSIDE));
  } catch (error) {
    if (!env.ORIGIN_URL || !again) throw error;
    // One line a failure, with why and nothing of the request: the address carries a room's token.
    const why = String(error?.message ?? error).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<address>").replace(/\?\S*/g, "?").slice(0, 160);
    console.error(`the tunnel to the server failed and the request went over ORIGIN_URL: ${why}`);
    return fetch(forwarded(env.ORIGIN_URL));
  }
}

// A plain-http address, in https: the same host, path and query, on https's
// own port. A 301, so a browser asks there from now on.
function toHttps(url) {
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
function withTransportSecurity(response) {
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
function stripAnalyticsCookies(headers) {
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
