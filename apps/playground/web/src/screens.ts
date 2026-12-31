// One screen shows at a time: a <section data-screen> of index.html, each a
// frame of the Figma «Login-Aule» v8 (steps.js says which). This module shows
// it and moves between them. A step forward is an entry in the browser's
// history, so its Back and «← Atrás» go to the step before. During a session
// Back does nothing: a session started by mistake costs a family its day, and
// a phone's back swipe is easy to make by accident.
//
// The account the page read from api/account is kept here too, so the
// modules that draw the screens share it without importing each other.
//
// Each entry has the address of the screen it shows: the session page's own,
// or a session's while it shows (FIGMA.md D41). app.js says which.

import { SCREENS, progressAt } from "./steps.ts";
import { onLanguage, t } from "./i18n.ts";

import type { Account } from "./account.ts";

export type Direction = "forward" | "back" | "none";
export type Tone = "error" | "info";
type NavigationOptions = { replace?: boolean; fresh?: boolean; message?: string; tone?: Tone; direction?: Direction };
type AddressOf = (id: string | null) => string | undefined;
// step, base: on an entry of a screen that changes in place by steps (goStep), its step and the entry it showed at.
type VisitState = { visit: string; screen: string | null; n: number; step?: string; base?: number };
type HideHandler = (next: string | null) => void;
type AccountWatcher = (account: Account) => void;

const sections = new Map(
  [...document.querySelectorAll<HTMLElement>("section[data-screen]")].map((section) => [section.dataset.screen!, section]),
);
const message = document.getElementById("message");
const firstVisits = new Map<string, () => void>();
const shownHandlers = new Map<string, (() => void)[]>();
const hiddenHandlers = new Map<string, HideHandler[]>();
const stepHandlers = new Map<string, (step: string) => void>();
const needs = new Map<string, () => boolean>();
const watchers: AccountWatcher[] = [];

// A late second tap on «Seguir» must not start a session if a lobby button
// appears under the finger. Allow a little movement between the two taps.
const INK_SETTLE_MS = 300;
const SETTLE_MS = { a05: 1200 };
// A family's screens take every tap, but the second click of a double click (the browser counts it,
// detail 2) where the last screen's button was: «Sí, guardar» comes up where «Autorizo» was (FIGMA.md D61).
// On the question of what Aule keeps, any tap there is not taken for that moment: a touch screen may count
// a double tap's second as a click of its own, and the answer is a consent.
const PAPER_SETTLE_MS = 600;
const CONSENT_SCREENS = new Set(["p04-keep"]);
const REPEAT_TAP_RADIUS_PX = 16;

let showing: string | null = null;
// The step of the screen showing, for one that changes in place (A05's, restep); "" for none.
let step = "";
let shownAt = 0;
let lastTap: { screen: string; at: number; x: number; y: number } | null = null;
// The history entry the screen showing belongs to, to tell Back from Forward.
let shownN = 0;
// The entry the screen showing was shown at: its steps' entries are above it.
let baseN = 0;
let account: Account = { signed_in: false };
// This load of the page. An entry from an earlier load is not stepped back into.
const visit = Math.random().toString(36).slice(2);
// The first entry «← Atrás» may step back to. The ones before it belong to a
// part of the visit that is over: signing in, a profile already created.
let floor = 1;

const ours = (state: VisitState | null | undefined) => (state?.visit === visit ? state : null);
const signedIn = () => account.signed_in === true;

// A session's id as the platform writes it, a UUID: anything else in its place is no id.
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The session page's own address, whatever the base path: where the page was loaded from.
const PAGE = new URL(".", location.href).pathname;
// The address of each screen (addressFor); undefined leaves the address as it is.
let addressOf: AddressOf = () => undefined;

/** The session an address names, its last part when that is an id; null otherwise. */
export function sessionNamed(path: string) {
  const id = path.startsWith(PAGE) ? path.slice(PAGE.length) : "";
  return SESSION_ID.test(id) ? id : null;
}

// The family's pages that an address names with ?page=; its students' is the session page's own.
// The days of class and the learning plan are one student's, whom the address names too (?page=days&student=).
const FAMILY_PAGES = ["billing", "account", "schedule", "days", "plan"];

/**
 * The family page the address names, or null. A payment that comes back from the provider and
 * the link of a plan's notice (?billing=return) name billing.
 */
export function familyPage() {
  const query = new URL(location.href).searchParams;
  if (query.get("billing") === "return") return "billing";
  const page = query.get("page");
  return page !== null && FAMILY_PAGES.includes(page) ? page : null;
}

/** The student whose `page` the address names, by id, or null. */
export function addressedStudent(page: "days" | "plan") {
  const id = familyPage() === page ? new URL(location.href).searchParams.get("student") : null;
  return id !== null && SESSION_ID.test(id) ? id : null;
}

/**
 * The address of the session `id`, or the session page's own for anything that is no id; the query and the hash stay.
 * With `screen`, the query names it when it is a family page, and names none for any other screen; `student`
 * is whose page it is, for one that is a student's.
 */
export function sessionAddress(id: string | null | undefined, screen?: string | null, student: string | null = null) {
  const path = `${PAGE}${SESSION_ID.test(id ?? "") ? id : ""}`;
  if (!screen) return `${path}${location.search}${location.hash}`;
  const url = new URL(location.href);
  const query = url.searchParams;
  const named = FAMILY_PAGES.includes(screen) ? screen : null;
  // Written only where it changes: a query left alone stays as it was typed.
  if (query.get("page") !== named) {
    query.delete("page");
    if (named) query.set("page", named);
  }
  if (query.get("student") !== student) {
    query.delete("student");
    if (student) query.set("student", student);
  }
  if (query.get("billing") === "return") query.delete("billing");
  return `${path}${url.search}${url.hash}`;
}

/** Says what each screen's address is: `of(id)` gives it, or undefined to leave the address as it is. */
export function addressFor(of: AddressOf) {
  addressOf = of;
  // The session's script says the addresses, and it loads after the first screen shows: a family
  // page that showed meanwhile gets its address now. A session's screens say theirs as they ask.
  if (showing === "home" || (showing && FAMILY_PAGES.includes(showing))) readdress();
}

/** Writes the address of the screen showing in place of its entry's, so no entry is added. */
export function readdress() {
  const next = addressOf(showing);
  if (next === undefined || next === `${location.pathname}${location.search}${location.hash}`) return;
  history.replaceState(history.state, "", next);
}

/** Whether a screen can show now: the right side of signing in (either, for an "any" screen), and what it needs is held. */
function allowed(id: string | null) {
  if (!id) return false;
  const screen = SCREENS[id];
  if (!screen || !sections.has(id)) return false;
  if (screen.auth === "in" && !signedIn()) return false;
  if (screen.auth === "out" && signedIn()) return false;
  return !screen.needs || needs.get(screen.needs)?.() === true;
}

/** Where a visit lands: the family's students, the shared sign-in, or nothing without a way to sign in. */
export function landing() {
  if (signedIn()) return "home";
  return account.google_client_id || account.providers?.length ? "p01" : null;
}

/** The screen itself if it can show, else the first one back from it that can. */
function settle(id: string | null) {
  for (let next = id, hops = 0; next && hops < 12; next = SCREENS[next]?.back ?? null, hops += 1) {
    if (allowed(next)) return next;
  }
  const land = landing();
  return land && allowed(land) ? land : null;
}

function setMessage(text: string, tone?: Tone) {
  if (!message) return;
  message.textContent = text ?? "";
  message.hidden = !text;
  message.dataset.tone = tone ?? "error";
}

// The progress header (Barra de progreso/Base 160:1415): three named parts
// whose fill grows with the steps, or the plain line outside the onboarding.
function drawProgress(section: HTMLElement, parts: ReturnType<typeof progressAt>) {
  const bar = section.querySelector("ol.progress");
  if (!bar) return;
  bar.classList.toggle("plain", !parts);
  if (!parts) {
    bar.replaceChildren();
    bar.setAttribute("aria-hidden", "true");
    return;
  }
  bar.removeAttribute("aria-hidden");
  bar.replaceChildren(
    ...parts.map((part) => {
      const item = document.createElement("li");
      item.className = "segment";
      if (part.current) item.setAttribute("aria-current", "step");
      const track = document.createElement("span");
      track.className = "track";
      const fill = document.createElement("span");
      fill.className = "fill";
      fill.style.width = `${(part.done / part.steps) * 100}%`;
      track.append(fill);
      const name = document.createElement("span");
      name.className = "segment-name";
      name.textContent = t(`progress.${part.key}`);
      if (part.current) {
        const where = document.createElement("span");
        where.className = "sr-only";
        where.textContent = t("progress.step", { done: part.done, steps: part.steps });
        name.append(where);
      }
      item.append(track, name);
      return item;
    }),
  );
}

/** The tab's name and the progress header of the screen showing, in the page's language. */
function nameScreen(id: string) {
  document.title = `Aule · ${t(`screen.${id}`)}`;
  drawProgress(sections.get(id)!, progressAt(id));
}

// A language just picked: the screen showing is named again in it.
onLanguage(() => {
  if (showing) nameScreen(showing);
});

// Paper screens come up from below, as the Figma's phone prototype moves in;
// going back they come down. Student screens change at once, as e-ink does.
function animate(section: HTMLElement, direction: Direction) {
  section.classList.remove("arrive", "return");
  if (SCREENS[section.dataset.screen!]?.surface !== "paper" || direction === "none") return;
  void section.offsetWidth;
  section.classList.add(direction === "back" ? "return" : "arrive");
}

function show(id: string | null, direction: Direction) {
  const before = showing;
  if (before && before !== id) for (const handler of hiddenHandlers.get(before) ?? []) handler(id);
  const prepare = id && firstVisits.get(id);
  if (id && prepare) {
    firstVisits.delete(id);
    prepare();
  }
  showing = id;
  for (const [key, section] of sections) {
    const hidden = key !== id;
    if (section.hidden !== hidden) section.hidden = hidden;
  }
  const root = document.documentElement;
  if (!id) {
    delete root.dataset.screen;
    root.dataset.surface = "paper";
    return;
  }
  const section = sections.get(id)!;
  root.dataset.screen = id;
  root.dataset.surface = SCREENS[id].surface;
  nameScreen(id);
  // The one message line goes where this screen shows it.
  if (message) (section.querySelector("[data-message]") ?? section.querySelector(".screen-body, .ink-body") ?? section).append(message);
  shownAt = performance.now();
  step = "";
  baseN = shownN;
  for (const handler of shownHandlers.get(id) ?? []) handler();
  readdress();
  animate(section, direction);
  window.scrollTo(0, 0);
  // Each screen change puts the focus on its title, as a page change would.
  section.querySelector<HTMLElement>("h2[tabindex]")?.focus({ preventScroll: true });
}

/**
 * Shows a screen. replace: in place of this step rather than after it;
 * fresh: what came before is over, so «← Atrás» and Back do not go into it;
 * message, tone: what the message line says ("error" or "info"), cleared otherwise;
 * direction: "forward", "back", or "none" for no motion.
 */
export function go(id: string | null, { replace = false, fresh = false, message: text = "", tone, direction = "forward" }: NavigationOptions = {}) {
  const target = settle(id);
  const at = ours(history.state);
  const n = !at ? 1 : replace ? at.n : at.n + 1;
  const state = { visit, screen: target, n };
  if (!at || replace) history.replaceState(state, "");
  else history.pushState(state, "");
  if (fresh || !at) floor = n;
  shownN = n;
  // The message first: a screen's own handlers may say something of theirs.
  setMessage(text, tone);
  show(target, at ? direction : "none");
}

/** «← Atrás»: the step before in this visit if there is one, else the screen's own way back. */
export function back() {
  const at = ours(history.state);
  if (at && at.n > floor) return history.back();
  go((showing && SCREENS[showing]?.back) ?? landing(), { replace: true, direction: "back" });
}

addEventListener("popstate", (event) => {
  const state = ours(event.state);
  // A session stays where it is: its entry goes back on top, at its address.
  if (showing === "session" && allowed("session")) {
    history.pushState({ visit, screen: "session", n: (state?.n ?? shownN - 1) + 1 }, "", addressOf("session"));
    return;
  }
  const n = state?.n ?? 0;
  const direction = state && n < shownN ? "back" : "forward";
  // Going back, a step that no longer makes sense (a profile already saved, a
  // session already over) is passed by, as if it were not there; the floor's
  // own entry too (the name, p10-name, once its child is saved and the home has shown).
  if (state && n >= floor && direction === "back" && !allowed(state.screen)) {
    history.back();
    return;
  }
  // The steps behind the floor are over (signing in, a child already made):
  // going back they are crossed in one move to the visit's first entry, so
  // the landing shows once and the next Back leaves the page.
  if (state && direction === "back" && n < floor && n > 1) {
    history.go(1 - n);
    return;
  }
  const behind = !state || n < floor;
  // An entry of an earlier load has no screen of this visit's: a family page's address still names it.
  const named = !state && signedIn() ? familyPage() : null;
  const target = behind ? settle(named ?? landing()) : settle(state.screen);
  if (behind || target !== state.screen) {
    const at = behind ? (state?.n ?? 1) : n;
    history.replaceState({ visit, screen: target, n: at }, "");
    if (behind) floor = at;
  }
  shownN = state?.n ?? 1;
  setMessage("");
  // A step of the screen showing: only the step changes. Of another screen (Forward into it): the
  // screen shows, then its step.
  const stepped = target ? stepHandlers.get(target) : undefined;
  const at = stepped && !behind && state?.screen === target ? state : null;
  if (at && target === showing) {
    baseN = at.base ?? at.n;
    restep(at.step ?? "");
    window.scrollTo(0, 0);
    return stepped!(at.step ?? "");
  }
  show(target, direction);
  if (at?.step) {
    baseN = at.base ?? at.n;
    restep(at.step);
    stepped!(at.step);
  }
});

// «← Atrás» and «Volver» on any screen.
document.addEventListener("click", (event) => {
  const button = (event.target as Element | null)?.closest?.("[data-back]");
  if (!button || !showing || !sections.get(showing)?.contains(button)) return;
  event.preventDefault();
  back();
});

// In the lobby only suppress a repeat tap from the preceding screen. A click
// elsewhere, or activation from a keyboard or screen reader, is a new choice.
document.addEventListener(
  "click",
  (event) => {
    const target = event.target as Element | null;
    if (!showing || !sections.get(showing)?.contains(target)) return;
    const now = performance.now();
    const pointer = event.detail > 0 || ("pointerType" in event && Boolean(event.pointerType));
    // A step of a screen is a place of its own: a tap from the step before is a repeat tap, as one from the screen before is.
    const here = step ? `${showing}#${step}` : showing;
    const repeatTap = pointer && lastTap && lastTap.screen !== here && now - lastTap.at < SETTLE_MS.a05
      && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= REPEAT_TAP_RADIUS_PX;
    const secondTap = event.detail >= 2 || CONSENT_SCREENS.has(showing);
    if (SCREENS[showing]?.surface === "paper" && repeatTap && secondTap && now - shownAt < PAPER_SETTLE_MS) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (SCREENS[showing]?.surface === "ink" && now - shownAt < (showing === "a05" ? SETTLE_MS.a05 : INK_SETTLE_MS)) {
      if (showing !== "a05" || (repeatTap && !target?.closest?.("#mic-retry"))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (showing === "a05") setMessage(t("session.tap_again"), "info");
        return;
      }
    }
    // A label passes a tap on to its control as a click of its own (A05's faces), with no position the
    // tap had: the same tap, which keeps the place it was.
    const passedOn = target instanceof HTMLInputElement && lastTap !== null && now - lastTap.at < 50 && Boolean(target.closest("label"));
    if (!passedOn) lastTap = pointer ? { screen: here, at: now, x: event.clientX, y: event.clientY } : null;
  },
  true,
);

/**
 * The screen showing moved to another of its steps in place (A05's, FIGMA.md D61): for a moment
 * a tap where the last one was is taken as a repeat, as it is when a screen shows.
 */
export function restep(name: string) {
  step = name;
  shownAt = performance.now();
}

/** A screen that changes in place by steps: `handler` shows the step Back or Forward lands on ("" for the first). */
export function onStep(id: string, handler: (step: string) => void) {
  stepHandlers.set(id, handler);
}

/**
 * The screen showing goes on to its step `name` with an entry of its own in the history, so the
 * browser's Back comes back to the step before, as the screen's «Volver» does; replace: in place
 * of the step showing.
 */
export function goStep(name: string, { replace = false } = {}) {
  const at = ours(history.state);
  if (!showing || !at) return restep(name);
  const n = replace ? at.n : at.n + 1;
  const state: VisitState = { visit, screen: showing, n, step: name, base: baseN };
  if (replace) history.replaceState(state, "");
  else history.pushState(state, "");
  shownN = n;
  restep(name);
}

/** Leaves the screen showing and all its steps at once, to the step before it. */
export function leaveScreen() {
  if (baseN > floor && shownN > baseN) return history.go(baseN - 1 - shownN);
  back();
}

/** The screen showing now, or null. */
export function current() {
  return showing;
}

/** Prepare prerendered controls before the router names, focuses or shows their screen. */
export function onFirstShow(id: string, prepare: () => void) {
  if (showing === id) prepare();
  else firstVisits.set(id, prepare);
}

/** Runs `handler` each time the screen shows; at once if it is showing already. Returns how to stop. */
export function onShow(id: string, handler: () => void) {
  shownHandlers.set(id, [...(shownHandlers.get(id) ?? []), handler]);
  if (showing === id) handler();
  return () => {
    shownHandlers.set(id, (shownHandlers.get(id) ?? []).filter((one) => one !== handler));
  };
}

/** Runs `handler(next)` each time the screen gives way to another. Returns how to stop. */
export function onHide(id: string, handler: HideHandler) {
  hiddenHandlers.set(id, [...(hiddenHandlers.get(id) ?? []), handler]);
  return () => {
    hiddenHandlers.set(id, (hiddenHandlers.get(id) ?? []).filter((one) => one !== handler));
  };
}

/** Says how to tell whether something a screen needs (steps.js `needs`) is held. */
export function need(name: string, held: () => boolean) {
  needs.set(name, held);
}

/** The account as api/account last said it. */
export function getAccount() {
  return account;
}

/** Keeps the account, and tells each module that watches it. */
export function setAccount(next: Account | null | undefined) {
  account = next ?? { signed_in: false };
  for (const watcher of [...watchers]) watcher(account);
}

/** Runs `watcher(account)` each time the account changes. Returns how to stop. */
export function onAccount(watcher: AccountWatcher) {
  watchers.push(watcher);
  return () => {
    const at = watchers.indexOf(watcher);
    if (at !== -1) watchers.splice(at, 1);
  };
}
