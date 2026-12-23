// playground.meetaule.com: the session page and its API, on the server.
// The bare address opens the session page, with its query: a shared link's
// ?src= says where the family came from. The server is reached through the
// Cloudflare Tunnel that runs on it (the ORIGIN binding), and no other way.
import deepgramRegions from "../../../contracts/speech/deepgram-regions.json" with { type: "json" };

import type { AfterAnswer, FetchBinding, RateLimitBinding } from "./bindings.ts";

interface Env {
  ORIGIN?: FetchBinding;
  MOBILE_API_ORIGIN?: string;
  MOBILE_API_ORIGIN_SECRET?: string;
  SIGNIN?: RateLimitBinding;
  SIGNIN_CHECK?: RateLimitBinding;
  CAPTURE?: RateLimitBinding;
}

type RegionalRequest = Request & { readonly cf?: { readonly country?: string } };

const speechLocaleByCountry = new Map<string, string>();
for (const [locale, countries] of Object.entries(deepgramRegions)) {
  for (const country of countries) speechLocaleByCountry.set(country, locale);
}

// The page's server as the tunnel reaches it: its own port on that machine.
const INSIDE = "http://127.0.0.1:8090";

export default {
  async fetch(request: RegionalRequest, env: Env, after?: AfterAnswer) {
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
    return withTransportSecurity(refused ?? (await (mobile ? mobileApi(request, url, path, env) : page(request, url, path, env, after))));
  },
};

async function page(request: RegionalRequest, url: URL, path: string, env: Env, after?: AfterAnswer) {
  if (url.pathname === "/" || url.pathname === "") {
    return new Response(null, { status: 302, headers: { Location: new URL(`/session/${url.search}`, url).toString() } });
  }
  // A Worker with no way to the server (deployed without its binding) says so itself.
  if (!env.ORIGIN) return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  const kept = after && keptAsset(request, url);
  if (kept) return nearby(kept, url, env.ORIGIN, after);
  // The incoming request's headers cannot be changed; a copy can.
  const headers = new Headers(request.headers);
  headers.delete("X-Aule-Mobile-Origin");
  headers.delete("X-Aule-Speech-Locale");
  if (request.method === "POST" && path === "/session/api/session") {
    const locale = speechLocaleByCountry.get(request.cf?.country ?? "");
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
  return toServer(request, url, headers, env.ORIGIN, INSIDE);
}

// Cloudflare keeps nothing a Worker answers unless the Worker says so. The
// page's own files (scripts, styles, fonts) carry their content's hash in their
// address, so one is kept in the Cloudflare location nearest the family instead
// of crossing to the server each time. Only the exact address the page writes
// is looked up: any other query goes on to the server and is never kept.
function keptAsset(request: Request, url: URL) {
  if (request.method !== "GET" || request.headers.has("range")) return null;
  if (!url.pathname.startsWith("/session/") || url.pathname.startsWith("/session/api/")) return null;
  return /^\?v=[0-9a-f]{12}$/.test(url.search) ? url.origin + url.pathname + url.search : null;
}

// The file as this location keeps it, or from the server, which is asked with
// nothing of who asks: what is kept is served to everybody. Only what the
// server calls immutable is kept, so an old hash, a page or an error is not.
// A cache that fails holds nobody up.
async function nearby(address: string, url: URL, origin: FetchBinding, after: AfterAnswer) {
  // Workers' own cache, which the web's types do not know.
  const cache = (globalThis.caches as unknown as { default: Cache }).default;
  const hit = await cache.match(address).catch(() => undefined);
  if (hit) return hit;
  const answer = await toServer(new Request(address), url, new Headers(), origin, INSIDE);
  const keep = answer.status === 200 && !answer.headers.has("set-cookie") && answer.headers.get("cache-control")?.includes("immutable");
  if (keep) after.waitUntil(cache.put(address, answer.clone()).catch(() => {}));
  return answer;
}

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

function mobileError(status: number) {
  const error = status === 503
    ? { code: "unavailable", message: "service unavailable" }
    : { code: "forbidden", message: "request forbidden" };
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

// Mobile requests still go through the playground's route and bearer checks. The
// local connector terminates the encrypted tunnel. The playground checks the
// Worker's credential before accepting even an anonymous sign-in route.
async function mobileApi(request: Request, url: URL, path: string, env: Env) {
  if (url.protocol !== "https:" || url.hostname !== "playground.meetaule.com") return mobileError(403);
  const secret = env.MOBILE_API_ORIGIN_SECRET;
  if (!secret || !/^[0-9a-f]{64}$/.test(secret) || !env.MOBILE_API_ORIGIN) return mobileError(503);
  try {
    const origin = new URL(env.MOBILE_API_ORIGIN);
    if (origin.protocol !== "https:" || origin.hostname === url.hostname || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) return mobileError(503);
    origin.pathname = path;
    origin.search = url.search;
    const headers = new Headers({ "X-Aule-Mobile-Origin": secret });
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

// A sign-in by a code has two steps, the page's and the app's alike: asking
// for the code, which makes Aule send a mail, and checking one, which is a
// guess at it. The platform limits both for each address written; here each is
// limited for the client that asks, whatever addresses it writes, by a
// rate-limit binding of its own (wrangler.playground.jsonc): SIGNIN, five a
// minute, and SIGNIN_CHECK, ten a minute. Cloudflare counts them in each of
// its locations with no storage, so the count is close, not exact. The
// addresses are as the server reads them, slashes folded.
// A phone's photo of the homework is counted the same way, by CAPTURE, six a
// minute: it is sent with a code and no sign-in, so each one is also a guess
// at a code, whatever codes the client tries.
const SIGN_IN_STEPS = new Map<string, "SIGNIN" | "SIGNIN_CHECK" | "CAPTURE">([
  ["/session/api/signin/email/start", "SIGNIN"],
  ["/session/api/v1/auth/start", "SIGNIN"],
  ["/session/api/signin/email/verify", "SIGNIN_CHECK"],
  ["/session/api/v1/auth/verify", "SIGNIN_CHECK"],
  ["/session/api/capture/photo", "CAPTURE"],
]);
// How long a refused client is told to wait: the minute the bindings count in.
const SIGN_IN_WAIT_SECONDS = 60;

/**
 * The answer to a sign-in step from a client that has made too many this
 * minute, in the shape the page or the app reads, or null when the request
 * may go on: any other request, a Worker without the binding, and a count
 * that could not be made, which is said in the Worker's logs and holds nobody up.
 */
async function signInRefusal(request: Request, path: string, mobile: boolean, env: Env) {
  const binding = request.method === "POST" ? SIGN_IN_STEPS.get(path) : undefined;
  const limit = binding && env[binding];
  if (!limit) return null;
  try {
    const { success } = await limit.limit({ key: clientKey(request.headers.get("cf-connecting-ip")) });
    if (success) return null;
  } catch (error) {
    console.error(`the ${binding === "CAPTURE" ? "photo" : "sign-in"} limit could not be counted (${(error as { name?: string } | null)?.name ?? "Error"}); the request went on`);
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
