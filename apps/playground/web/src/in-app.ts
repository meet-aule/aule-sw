// Whether this page was opened from the family app (meet-aule/aule-app). The
// app opens it as ?app=android or ?app=ios, and the server keeps which one in
// the aule_app cookie for a day (src/from-app.ts), so the page's own steps and
// a new tab know it too. Google Play and the App Store do not let an app lead
// people to pay for what it sells another way, so inside the app the page
// offers no web checkout and says nothing that sends people to pay on the web:
// the billing panel (billing.js), the plan's words (steps.js) and what the
// markup marks data-web-only.

const APPS = ["android", "ios"];
const COOKIE = "aule_app";

/** The app an address's query or a page's cookies name, or null. Pure. */
export function appFrom(search?: string | null, cookies?: string | null) {
  const asked = new URLSearchParams(search ?? "").get("app");
  if (asked && APPS.includes(asked)) return asked;
  for (const part of String(cookies ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE && APPS.includes(value)) return value;
  }
  return null;
}

/** The app this page was opened from, or null (also where there is no page, as in the tests). */
export function openedFromApp() {
  try {
    return appFrom(globalThis.location?.search, globalThis.document?.cookie);
  } catch {
    // A browser that keeps its cookies from the page: the address alone says it.
    return appFrom(globalThis.location?.search, "");
  }
}

/** Hides what only the web shows (data-web-only) when the page was opened from the app. */
export function hideWebOnly(root = globalThis.document) {
  if (!root || !openedFromApp()) return;
  for (const element of root.querySelectorAll<HTMLElement>("[data-web-only]")) element.hidden = true;
}
