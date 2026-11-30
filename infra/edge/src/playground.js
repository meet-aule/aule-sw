// playground.meetaule.com: the session page and its API, on the server.
// The bare address opens the session page, with its query: a shared link's
// ?src= says where the family came from. ORIGIN_URL is a secret of the
// Worker (the server's address is not kept in this public repository).
import deepgramRegions from "../../../contracts/speech/deepgram-regions.json" with { type: "json" };

const speechLocaleByCountry = new Map();
for (const [locale, countries] of Object.entries(deepgramRegions)) {
  for (const country of countries) speechLocaleByCountry.set(country, locale);
}

// The page's server as the tunnel reaches it: its own port on that machine.
const INSIDE = "http://127.0.0.1:8090";
// The largest write kept in memory to be sent a second time if the tunnel
// fails: four times the largest either server reads (16 KiB). A larger one, or
// one that does not say its size, is passed on as it arrives and has no second way.
const KEPT_BODY_BYTES = 65_536;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // The playground folds repeated slashes before matching the mobile API.
    const path = url.pathname.replace(/\/{2,}/g, "/");
    const mobile = path === "/session/api/v1" || path.startsWith("/session/api/v1/");
    if (url.protocol !== "https:") {
      // Nothing is served or forwarded in plain http. A browser is sent to the
      // same address in https; the app's API is refused, as it was, so an app
      // set to http fails at once instead of sending its token in the clear on
      // every call. Neither answer carries the https-only header: a browser
      // must not take it from plain http (RFC 6797, 7.2).
      return mobile ? mobileError(403) : toHttps(url);
    }
    // A client that asks for sign-in codes, or tries them, too fast is told so here.
    const refused = await signInRefusal(request, path, mobile, env);
    return withTransportSecurity(refused ?? (await (mobile ? mobileApi(request, url, path, env) : page(request, url, path, env))));
  },
};

async function page(request, url, path, env) {
  if (url.pathname === "/" || url.pathname === "") {
    return new Response(null, { status: 302, headers: { Location: new URL(`/session/${url.search}`, url).toString() } });
  }
  // The incoming request's headers cannot be changed; a copy can.
  const headers = new Headers(request.headers);
  headers.delete("X-Aule-Mobile-Origin");
  headers.delete("X-Aule-Speech-Locale");
  if (request.method === "POST" && path === "/session/api/session") {
    const locale = speechLocaleByCountry.get(request.cf?.country);
    if (locale) headers.set("X-Aule-Speech-Locale", locale);
  }
  // Who asks, for the server's and the platform's own limits: the address
  // Cloudflare saw, set over whatever the request carried. Cloudflare refuses a
  // visitor's request that brings a CF-Connecting-IP of its own (error 1000),
  // and gives every other zone's Worker one shared address.
  const client = request.headers.get("cf-connecting-ip");
  if (client) headers.set("X-Aule-Client-IP", client);
  else headers.delete("X-Aule-Client-IP");
  stripAnalyticsCookies(headers);
  return toServer(request, url, headers, env, INSIDE);
}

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

function mobileError(status) {
  const error = status === 503
    ? { code: "unavailable", message: "service unavailable" }
    : { code: "forbidden", message: "request forbidden" };
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

// Mobile requests still go through the playground's route and bearer checks. The
// local connector terminates the encrypted tunnel. The playground checks the
// Worker's credential before accepting even an anonymous sign-in route.
async function mobileApi(request, url, path, env) {
  if (url.protocol !== "https:" || url.hostname !== "playground.meetaule.com") return mobileError(403);
  if (!/^[0-9a-f]{64}$/.test(env.MOBILE_API_ORIGIN_SECRET ?? "")) return mobileError(503);
  try {
    const origin = new URL(env.MOBILE_API_ORIGIN);
    if (origin.protocol !== "https:" || origin.hostname === url.hostname || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) return mobileError(503);
    origin.pathname = path;
    origin.search = url.search;
    const headers = new Headers({ "X-Aule-Mobile-Origin": env.MOBILE_API_ORIGIN_SECRET });
    for (const name of ["Authorization", "Content-Type"]) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const upstream = await fetch(origin.toString(), {
      method: request.method, headers, body: request.body, redirect: "manual", cache: "no-store",
    });
    // A proxy error page or redirect must not change the mobile client's origin.
    const type = upstream.headers.get("content-type");
    if ((upstream.status >= 300 && upstream.status < 400) || type?.toLowerCase().startsWith("text/html")) {
      return mobileError(503);
    }
    // Only these of the origin's headers go back, so the page's own are said again here.
    const outgoing = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    if (type) outgoing.set("Content-Type", type);
    return new Response(upstream.body, { status: upstream.status, headers: outgoing });
  } catch {
    return mobileError(503);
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

// A sign-in by a code has two steps, the page's and the app's alike: asking
// for the code, which makes Aule send a mail, and checking one, which is a
// guess at it. The platform limits both for each address written; here each is
// limited for the client that asks, whatever addresses it writes, by a
// rate-limit binding of its own (wrangler.playground.jsonc): SIGNIN, five a
// minute, and SIGNIN_CHECK, ten a minute. Cloudflare counts them in each of
// its locations with no storage, so the count is close, not exact. The
// addresses are as the server reads them, slashes folded.
const SIGN_IN_STEPS = new Map([
  ["/session/api/signin/email/start", "SIGNIN"],
  ["/session/api/v1/auth/start", "SIGNIN"],
  ["/session/api/signin/email/verify", "SIGNIN_CHECK"],
  ["/session/api/v1/auth/verify", "SIGNIN_CHECK"],
]);
// How long a refused client is told to wait: the minute the bindings count in.
const SIGN_IN_WAIT_SECONDS = 60;

/**
 * The answer to a sign-in step from a client that has made too many this
 * minute, in the shape the page or the app reads, or null when the request
 * may go on: any other request, a Worker without the binding, and a count
 * that could not be made, which is said in the Worker's logs and holds nobody up.
 */
async function signInRefusal(request, path, mobile, env) {
  const limit = request.method === "POST" ? env[SIGN_IN_STEPS.get(path)] : undefined;
  if (!limit) return null;
  try {
    const { success } = await limit.limit({ key: clientKey(request.headers.get("cf-connecting-ip")) });
    if (success) return null;
  } catch (error) {
    console.error(`the sign-in limit could not be counted (${error?.name ?? "Error"}); the request went on`);
    return null;
  }
  const error = mobile ? { code: "too_many_requests", message: "too many sign-in attempts; try again in a minute" } : "too_many_attempts";
  return Response.json({ error }, {
    status: 429,
    headers: { "Retry-After": String(SIGN_IN_WAIT_SECONDS), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/**
 * Who a request comes from, as the limits count it: an IPv4 address as it is,
 * an IPv6 address by its /64, which one subscriber usually holds whole, and
 * anything else as one shared "unknown" (as the console's limits.ts counts).
 */
function clientKey(address) {
  const text = (address ?? "").trim().toLowerCase();
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
  if (ipv4.test(text)) return text;
  if (!/^[0-9a-f:.]*:[0-9a-f:.]*$/.test(text)) return "unknown";
  if (text.startsWith("::ffff:") && ipv4.test(text.slice(7))) return text.slice(7);
  // Written out in full: "::" stands for as many zero groups as are missing.
  const groups = (part) => (part === "" ? [] : part.split(":"));
  const [left, right] = text.includes("::") ? text.split("::", 2).map(groups) : [groups(text), []];
  const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${full.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
