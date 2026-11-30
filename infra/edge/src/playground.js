// playground.meetaule.com: the session page and its API, on the server.
// The bare address opens the session page, with its query: a shared link's
// ?src= says where the family came from. ORIGIN_URL is a secret of the
// Worker (the server's address is not kept in this public repository).
import deepgramRegions from "../../../contracts/speech/deepgram-regions.json" with { type: "json" };

const speechLocaleByCountry = new Map();
for (const [locale, countries] of Object.entries(deepgramRegions)) {
  for (const country of countries) speechLocaleByCountry.set(country, locale);
}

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
    return withTransportSecurity(await (mobile ? mobileApi(request, url, path, env) : page(request, url, path, env)));
  },
};

async function page(request, url, path, env) {
  if (url.pathname === "/" || url.pathname === "") {
    return new Response(null, { status: 302, headers: { Location: new URL(`/session/${url.search}`, url).toString() } });
  }
  const origin = new URL(env.ORIGIN_URL);
  origin.pathname = url.pathname;
  origin.search = url.search;
  // The incoming request's headers cannot be changed; a copy can.
  const headers = new Headers(request.headers);
  headers.delete("X-Aule-Mobile-Origin");
  headers.delete("X-Aule-Speech-Locale");
  if (request.method === "POST" && path === "/session/api/session") {
    const locale = speechLocaleByCountry.get(request.cf?.country);
    if (locale) headers.set("X-Aule-Speech-Locale", locale);
  }
  stripAnalyticsCookies(headers);
  return fetch(origin.toString(), {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    redirect: "manual",
  });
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
