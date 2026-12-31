// The sign-in on this page: its steps (signin.ts) wired to the page's own
// requests, message line, router and words, what the browser keeps for it,
// signing out and erasing the account, the cookie notice, and where the page
// starts. The server keeps the authenticated session in a cookie it alone reads.

import type { Account } from "./account.ts";
import { stopNotifying } from "./class-notices.ts";
import { language, t } from "./i18n.ts";
import { familyPage, go, landing, need, onHide, onShow, sessionAddress, setAccount } from "./screens.ts";
import { RETURNING, createSignIn, type Field } from "./signin.ts";
import { SCREENS } from "./steps.ts";
import { call as request, say as sayLine } from "./students.ts";
import { clean } from "./typed.ts";

export const call = request;
export const say = sayLine as (text: string, tone?: "error" | "info") => void;

/** An element of the page's markup, by its id: the account page's controls and the cookie notice. */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** The entry's words (words/es.js `entry`), in the page's language. */
export const entryText = (key: string, values?: Record<string, unknown>) => t(`entry.${key}`, values) as string;

// What the browser keeps for the page, read and written where it may refuse.
export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept: the page just does not know it next time.
  }
}

function forget(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing kept that could be removed.
  }
}

/** Whether this browser has signed in before. */
export const returning = () => recall(RETURNING) === "1";

/** An existing sign-in opens the page named by its address, including the first student's empty home. */
const familyStart = () => familyPage() ?? "home";
// A sign-in that ends at the family's students ends at the page the address names instead.
const enter: typeof go = (screen, options) => go(screen === "home" ? familyStart() : screen, options);

export const signIn = createSignIn({
  call,
  say,
  go: enter,
  setAccount,
  // Once the screen is drawn as it now is, so a field that has just shown can take the focus.
  focus: (field: Field) => queueMicrotask(() => document.getElementById(field)?.focus()),
  language,
  entryText,
  clean,
  returning: () => remember(RETURNING, "1"),
  later: (run, ms) => void setTimeout(run, ms),
});

// The code step, L04 and P15 make sense only with an address to send the code to.
need("email", () => Boolean(signIn.state.get().email));

// The entry and its code step have a palette of their own, which style.css
// switches (FIGMA.md D45), and the family's pages another. The browser's own
// bars take the background of the screen showing, on every screen.
const barColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');

function tintBars() {
  const background = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  if (background && barColor) barColor.content = background;
}

// Read once every handler of the screen has run: the family's palette is set by one of them.
for (const id of Object.keys(SCREENS)) onShow(id, () => queueMicrotask(tintBars));

// The system changed between light and dark with the page open.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", tintBars);

// --- Signing out and erasing --------------------------------------------------

function eraseError(text: string) {
  $("erase-error").textContent = text;
  $("erase-error").hidden = !text;
}

// Back, a change of page or a new sign-in always starts with the settings closed.
onHide("account", () => {
  for (const row of $("account").querySelectorAll("details")) row.open = false;
  $<HTMLInputElement>("erase-email").value = "";
  eraseError("");
});

async function signedOut(message: string) {
  // The address no longer names the account page: whoever signs in next starts at their students.
  history.replaceState(history.state, "", sessionAddress(null, "home"));
  // Nothing typed while signed in stays in a hidden field: the address, the one to erase with.
  signIn.forgetAddress();
  $<HTMLInputElement>("erase-email").value = "";
  eraseError("");
  const now = await call("api/account").catch(() => ({ signed_in: false }));
  // Each module forgets what it drew about the family before the first question shows.
  setAccount(now);
  go(landing(), { replace: true, fresh: true, message, tone: "info" });
}

$("sign-out").addEventListener("click", async () => {
  // While the guardian is still signed in, for the platform to forget this browser.
  await stopNotifying().catch(() => undefined);
  await call("api/signout", {}).catch(() => undefined);
  await signedOut("");
});

$("erase").addEventListener("submit", async (event: SubmitEvent) => {
  event.preventDefault();
  eraseError("");
  // No address, or not one: said here, before the question that cannot be undone.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($<HTMLInputElement>("erase-email").value.trim())) {
    $<HTMLInputElement>("erase-email").focus();
    return eraseError(t("account.erase_email"));
  }
  const sure = window.confirm(t("account.erase_confirm"));
  if (!sure) return;
  try {
    await call("api/account/erase", { email: $<HTMLInputElement>("erase-email").value });
  } catch (error) {
    return eraseError(t((error as Error)?.message === "wrong_email" ? "account.erase_wrong" : "account.erase_failed"));
  }
  await stopNotifying().catch(() => undefined);
  $<HTMLInputElement>("erase-email").value = "";
  // The account is gone: this browser no longer greets it as coming back.
  forget(RETURNING);
  await signedOut(entryText("erased"));
});

// --- The cookie notice ----------------------------------------------------------

// Shown until the person says they have read it. Remembered in this browser
// only; where the browser keeps nothing, it is shown each time. While it
// shows, the screens leave it room at the bottom: from just above the
// notice's top edge down, so a paper screen ends where the notice starts and
// the footer after it starts behind the notice, never across its edge.
const COOKIES_READ = "aule.cookies";
// Above the notice's edge, so a control scrolled clear of it keeps its focus ring; under the footer's 24 px.
const NOTICE_CLEAR_PX = 8;

function noticeRoom() {
  const notice = $("cookies");
  // Not drawn on a student's screen: the room it needs back on paper is kept.
  if (!notice.hidden && notice.offsetHeight === 0) return;
  // Its height and its own distance from the bottom edge: none for the phone's bar, the card's inset from 481 px.
  const below = parseFloat(getComputedStyle(notice).bottom) || 0;
  const room = notice.hidden ? 0 : Math.round(notice.getBoundingClientRect().height + below) + NOTICE_CLEAR_PX;
  document.documentElement.style.setProperty("--notice-room", `${room}px`);
}

$("cookies").hidden = recall(COOKIES_READ) === "read";
noticeRoom();
// Measured again whenever the notice changes size: a narrower window wraps it,
// and a paper screen draws it again after a student's.
new ResizeObserver(() => noticeRoom()).observe($("cookies"));
$("cookies-ok").addEventListener("click", () => {
  $("cookies").hidden = true;
  remember(COOKIES_READ, "read");
  noticeRoom();
});

// --- Where the page starts ---------------------------------------------------------

// Back from GitHub, Facebook or Apple without having signed in. The address
// is cleaned so that reloading the page does not say it again; what else it
// asks for (a language) stays.
const address = new URL(location.href);
const outcome = address.searchParams.get("signin");
if (outcome) {
  address.searchParams.delete("signin");
  history.replaceState(null, "", `${address.pathname}${address.search}`);
}

function start(now: Account) {
  $("opening").hidden = true;
  setAccount(now);
  if (now.signed_in) {
    remember(RETURNING, "1");
    return go(familyStart(), { fresh: true });
  }
  if (outcome && landing()) {
    const message = outcome === "failed" ? entryText("provider_failed") : "";
    return go("p01", { message });
  }
  go(landing());
}

/** Nobody knows who is signed in, so no screen can show: the opening says so, with the way to try again. */
function cannotStart() {
  const line = $("opening-line");
  line.dataset.i18n = "opening.failed";
  line.textContent = t("opening.failed");
  $("opening").classList.add("failed");
}

call("api/account").then(start, cannotStart);
