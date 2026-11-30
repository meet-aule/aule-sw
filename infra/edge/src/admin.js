// admin.meetaule.com: the team's console on the server (apps/admin). Every
// address goes to the server as it came, the bare one included: the console
// has its own sign-in page and sends nobody anywhere else. Two secrets of the
// Worker: ORIGIN_URL, the server's address, which is not kept in this public
// repository, and EDGE_SECRET, which it adds to every request and without
// which the console answers nothing (the console's ADMIN_EDGE_SECRET).
// The console as the tunnel reaches it: its own port on that machine.
const INSIDE = "http://127.0.0.1:8092";
// The largest write kept in memory to be sent a second time if the tunnel
// fails: four times the largest either server reads (16 KiB). A larger one, or
// one that does not say its size, is passed on as it arrives and has no second way.
const KEPT_BODY_BYTES = 65_536;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Only over https: in plain http the page, a code or the session's cookie
    // could be read or changed on the way, before the browser keeps HSTS.
    if (url.protocol !== "https:") return refuse(403, "Entra por https://admin.meetaule.com\n");
    if (!env.EDGE_SECRET) return withTransportSecurity(refuse(503, "La consola no está configurada.\n"));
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
    return withTransportSecurity(await toServer(request, url, headers, env, INSIDE));
  },
};

// How a request goes on to the server, and its answer comes back, never
// followed. With the ORIGIN binding (a Workers VPC service) it goes through
// the Cloudflare Tunnel that runs on the server, encrypted all the way, to the
// address `inside`: a host and port on that machine, which only name the Host
// the server sees, since the binding itself fixes where it leads. Without the
// binding it goes to ORIGIN_URL in plain http, as before. During the
// change-over the binding has ORIGIN_URL behind it: if the tunnel cannot be
// reached (its fetch throws before anything is sent on), the request goes the
// earlier way and one line says so in the Worker's logs. The forwarding
// Workers that use the tunnel carry this same function (test_edge.py checks it).
async function toServer(request, url, headers, env, inside) {
  const address = (base) => {
    const target = new URL(base);
    target.pathname = url.pathname;
    target.search = url.search;
    return target.toString();
  };
  const written = request.method !== "GET" && request.method !== "HEAD";
  const init = (body) => ({ method: request.method, headers, redirect: "manual", ...(written ? { body } : {}) });
  if (!env.ORIGIN) return fetch(address(env.ORIGIN_URL), init(request.body));
  // What a write carries can be sent once as it arrives. One that says it is
  // small is read first, so the same bytes can go the other way.
  const length = request.headers.get("content-length");
  const small = length !== null && /^\d+$/.test(length) && Number(length) <= KEPT_BODY_BYTES;
  const kept = written && request.body !== null && small && env.ORIGIN_URL ? await request.arrayBuffer() : null;
  const again = !written || request.body === null || kept !== null;
  const body = () => (kept ? kept.slice(0) : request.body);
  try {
    return await env.ORIGIN.fetch(address(inside), init(body()));
  } catch (error) {
    if (!env.ORIGIN_URL || !again) throw error;
    // One line a failure, with why and nothing of the request: an address can carry a sign-in's code.
    const why = String(error?.message ?? error).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<address>").replace(/\?\S*/g, "?").slice(0, 160);
    console.error(`the tunnel to the server failed and the request went over ORIGIN_URL: ${why}`);
    return fetch(address(env.ORIGIN_URL), init(body()));
  }
}

/** An answer of the Worker's own, never kept. */
function refuse(status, text) {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

// Every answer over https tells the browser to keep to https for this host for
// a year, whatever the console set. Neither includeSubDomains nor preload: the
// other hosts of meetaule.com are not this Worker's to commit. A WebSocket's
// 101 goes back as it came, since a copy cannot carry its socket. The
// forwarding Workers carry this same function (test_edge.py checks it).
function withTransportSecurity(response) {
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
