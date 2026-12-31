// A GET never changes preferences: mail scanners routinely open every link.
// The POST needs only the signed, limited capability, never a login cookie.
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { NoticePage } from "../web/src/pages/notice-messages.ts";
import type { Settings } from "./config.ts";

const pages: Record<"es" | "en", Record<NoticePage, string>> = JSON.parse(
  readFileSync(new URL("../public/unsubscribe-pages.json", import.meta.url), "utf8"),
);

export const TOKEN = /^[a-f0-9]{32}\.[0-9]{10}\.(es|en)\.[a-f0-9]{64}$/;

export async function unsubscribe(
  request: IncomingMessage, response: ServerResponse, settings: Settings, url: URL,
): Promise<void> {
  const token = url.searchParams.get("token") ?? "";
  const language = TOKEN.exec(token)?.[1] === "en" ? "en" : "es";
  // The token alone says what it turns off, and only the platform can read that: `for` has the page say so.
  const classes = url.searchParams.get("for") === "classes";
  const send = (status: number, page: NoticePage) => {
    response.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    });
    response.end(request.method === "HEAD" ? undefined : pages[language][page]);
  };
  if (!TOKEN.test(token)) return send(400, "invalid");
  if (request.method === "GET" || request.method === "HEAD") {
    return send(200, classes ? "confirm_classes" : "confirm");
  }
  if (request.method !== "POST") return send(405, "method");
  let size = 0;
  for await (const chunk of request) {
    size += Buffer.byteLength(chunk);
    if (size > 1024) return send(413, "tooLarge");
  }
  if (!settings.platform) return send(503, "unavailable");
  try {
    const result = await fetch(`${settings.platform.url}/v1/notices/unsubscribe`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }), signal: AbortSignal.timeout(10_000), redirect: "error",
    });
    if (!result.ok) return send(result.status >= 500 ? 503 : 400, "rejected");
    return send(200, classes ? "done_classes" : "done");
  } catch {
    return send(503, "retry");
  }
}
