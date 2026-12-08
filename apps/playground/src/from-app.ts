// A page opened from the family app (meet-aule/aule-app), which opens it as
// ?app=android or ?app=ios. Google Play and the App Store do not let an app
// lead people to pay for what it sells in any other way, so inside the app's
// pages there is no web checkout and nothing that sends people to pay on the
// web, and the server makes no checkout for them (payments.ts).
//
// The address is not enough: the page's own steps, a new tab and the family
// guides lose it. So the page keeps which app opened it in this cookie, for a
// day; the app sets it again each time it opens a page. It holds the app's
// name and nothing else, and the page reads it (web/src/in-app.js), so it is
// not HttpOnly. The app opens the system's browser, whose user agent it cannot
// mark, which is why it is a query and not a user-agent token.

import type { IncomingMessage } from "node:http";

export const APPS = ["android", "ios"] as const;
export type App = (typeof APPS)[number];

const COOKIE = "aule_app";
const DAY_SECONDS = 24 * 60 * 60;

/** The app a value names, or null for anything else. */
export function appNamed(value: string | null | undefined): App | null {
  return APPS.find((app) => app === value) ?? null;
}

/** The app the request's page was opened from, by its cookie, or null. */
export function appOf(request: IncomingMessage): App | null {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE) return appNamed(value);
  }
  return null;
}

export function appCookie(app: App, basePath: string): string {
  return `${COOKIE}=${app}; Max-Age=${DAY_SECONDS}; Path=${basePath}/; Secure; SameSite=Lax`;
}

// What a page says about paying on the web, between these marks (the family
// guides): its price and how to pay with Mercado Pago.
const WEB_PAYMENTS = /<!-- web-payments -->[\s\S]*?<!-- \/web-payments -->/g;

/** A page as it shows inside the app: without what tells how to pay on the web. */
export function withoutWebPayments(html: string): string {
  return html.replace(WEB_PAYMENTS, "");
}
