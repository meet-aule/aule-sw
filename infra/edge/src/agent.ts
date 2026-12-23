// agent.meetaule.com: where the voice tutor reaches the platform when it does
// not run on the platform's own machine (LiveKit Cloud's agent hosting). Only
// the agent API's routes pass, through the Cloudflare Tunnel that runs on the
// server (the PLATFORM binding). Each request needs two things: the Worker's
// AGENT_KEY, which only the hosted tutor holds and which stops here, and the
// session's own bearer, which the platform checks as it does for a tutor on
// its machine. Without its AGENT_KEY set, the Worker forwards nothing.

import type { FetchBinding } from "./bindings.ts";

interface Env {
  AGENT_KEY?: string;
  PLATFORM?: FetchBinding;
}

// The platform as the tunnel reaches it: its own port on that machine.
const PLATFORM = "http://127.0.0.1:8091";
const KEY_HEADER = "x-aule-agent-key";
const SESSION = "/v1/agent/session";

// Every address served, exactly as the agent writes it (apps/agent, platform.py).
const ROUTES = new Map<string, "GET" | "POST">([
  [SESSION, "GET"],
  ...["answers", "board/check", "end", "exercises", "flags", "homework", "homework/read", "homework/verify", "said", "teacher", "turns"].map(
    (path): [string, "POST"] => [`${SESSION}/${path}`, "POST"],
  ),
]);
// The platform holds each route to a limit of its own, none above this.
const MOST_BODY_BYTES = 2 * 1024 * 1024;

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    // The bearer is a session's token: nothing in plain http.
    if (url.protocol !== "https:") return uncached(answer(426, "https_required"), url);
    if (!env.AGENT_KEY || !env.PLATFORM) return uncached(answer(503, "unavailable"), url);
    // Before anything else is told: without the key every address looks alike.
    if (!(await same(request.headers.get(KEY_HEADER) ?? "", env.AGENT_KEY))) return uncached(answer(401, "unauthorized"), url);
    const method = ROUTES.get(url.pathname);
    if (!method) return uncached(answer(404, "not_found"), url);
    if (request.method !== method) return uncached(answer(405, "method_not_allowed"), url);
    // The one thing an address may carry: which homework reading the agent knows.
    if (url.search && !(url.pathname === SESSION && /^\?homework=\d{1,2}$/.test(url.search))) {
      return uncached(answer(400, "query_not_supported"), url);
    }
    if (Number(request.headers.get("content-length")) > MOST_BODY_BYTES) return uncached(answer(413, "body_too_large"), url);
    try {
      return uncached(await env.PLATFORM.fetch(forwarded(request, url)), url);
    } catch (error) {
      // Only the kind of error is written: never an address, a header or a body.
      console.error(`the tutor's request did not reach the server (${(error as { name?: string } | null)?.name ?? "Error"})`);
      return uncached(answer(502, "unavailable"), url);
    }
  },
};

/** What the platform gets: the bearer, the body's type and who asks. No key and no other header. */
function forwarded(request: Request, url: URL) {
  const target = new URL(PLATFORM);
  target.pathname = url.pathname;
  target.search = url.search;
  const headers = new Headers();
  for (const name of ["authorization", "content-type", "content-length", "user-agent"]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Request(new Request(target.toString(), request), { headers, redirect: "manual" });
}

/** Whether two strings are the same, in a time that does not tell how much of them is. */
async function same(given: string, expected: string) {
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, at) => difference | (byte ^ b[at]!), 0) === 0;
}

/** An answer of the Worker's own, in the platform's shape. */
function answer(status: number, code: string) {
  return Response.json({ error: { code, message: code.replaceAll("_", " ") } }, { status, headers: { "X-Content-Type-Options": "nosniff" } });
}

// An answer holds a student's session: none is kept on the way, whatever the server set.
function uncached(response: Response, url: URL) {
  const secured = new Response(response.body, response);
  secured.headers.set("Cache-Control", "no-store");
  if (url.protocol === "https:") secured.headers.set("Strict-Transport-Security", "max-age=31536000");
  return secured;
}
