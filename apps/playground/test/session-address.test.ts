// A session's own address, /session/<id> (FIGMA.md D41): the router as it is,
// with the functions of home.js and app.js that say each screen's address, run
// against a stand-in for the browser's history.
import assert from "node:assert/strict";
import { functionSource as source, pageScript, statementSource } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { SCREENS, progressAt } from "../web/src/steps.ts";
import { onLanguage, t } from "../web/src/i18n.ts";

// The page's scripts are read from their sources; the page and its stylesheet as the build writes them.
const read = pageScript;
// The router as a script: its imports are given, and what it exports stays in scope.
const screens = (await read("screens.ts")).replace(/^import .*$/gm, "").replace(/^export /gm, "");
const app = await read("app.ts");
const home = await read("home.ts");

const SESSION = "01a215c0-9f37-718e-b5cf-bb3c99184cdd";
const OTHER = "01a215c0-9f37-718e-b5cf-bb3c99184cde";
const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The page loaded at `address`, with `recovery` as what api/session/recovery answers (an Error: it fails);
 * `later`: A05 asks again and that answer never comes.
 */
function page(address: string, recovery: Error | { available: boolean; [key: string]: unknown } = { available: false }, { later = false } = {}) {
  const entries: { state: unknown; url: URL }[] = [{ state: null, url: new URL(address) }];
  let at = 0;
  type PopListener = (event: { state: unknown }) => void;
  const popped: PopListener[] = [];
  const clone = (state: unknown) => (state == null ? null : structuredClone(state));
  const moved = (url?: string | URL | null) => (url == null ? entries[at].url : new URL(url, entries[at].url));
  const history = {
    get state() {
      return clone(entries[at].state);
    },
    pushState(state: unknown, _title: string, url?: string | URL | null) {
      entries.splice(at + 1, Infinity, { state: clone(state), url: moved(url) });
      at += 1;
    },
    replaceState(state: unknown, _title: string, url?: string | URL | null) {
      entries[at] = { state: clone(state), url: moved(url) };
    },
    back() {
      if (at === 0) return;
      at -= 1;
      // As a browser does: popstate comes later, with the entry's state.
      setImmediate(() => popped.forEach((listener) => listener({ state: clone(entries[at].state) })));
    },
  };
  const location = {
    get href() {
      return entries[at].url.href;
    },
    get pathname() {
      return entries[at].url.pathname;
    },
    get search() {
      return entries[at].url.search;
    },
    get hash() {
      return entries[at].url.hash;
    },
  };
  const section = (screen: string) => ({
    dataset: { screen }, hidden: true, classList: { add() {}, remove() {} }, querySelector: () => null,
    contains: (target: { screen: string }) => target.screen === screen,
  });
  type Click = Pick<MouseEvent, "clientX" | "clientY" | "detail" | "preventDefault" | "stopImmediatePropagation"> & {
    target: { id: string; screen: string; closest(selector: string): boolean };
    pointerType: string;
  };
  const capture: ((event: Click) => void)[] = [];
  let now = 0;
  const document = {
    querySelectorAll: () => Object.keys(SCREENS).map(section),
    getElementById: () => null,
    documentElement: { dataset: {} },
    addEventListener(type: string, listener: (typeof capture)[number], capturing: boolean) {
      if (type === "click" && capturing) capture.push(listener);
    },
  };
  const answer = async () => {
    if (recovery instanceof Error) throw recovery;
    return structuredClone(recovery);
  };
  const studied: string[] = [];
  const asked: string[] = [];
  const browser = runInNewContext(
    `${screens}
    let sessionId = null, recoverable = null, room = null, resumable = null, joiningLobby = false, lobbyStep = "pet", returning = false, homeVisit = 1, studyChoice = 0;
    ${home.match(/\nlet opened = [\s\S]*?\nlet found [^\n]*\n/)?.[0]}
    ${["openedSession", "foundAtLoad", "findResumable"].map((name) => source(home, name)).join("\n")}
    ${statementSource(app, "const STEP_TITLES ")}
    ${["showLobbyStep", "toLobbyReady", "showRecoverable", "offerRecovery", "screenAddress"].map((name) => source(app, name)).join("\n")}
    function askForMicrophone() {}
    function releaseLobbyTalk() {}
    // home.js's study(), for the student whose session a reload left open: A05.
    function study(id) {
      studied.push(id);
      go("a05");
    }
    addressFor(screenAddress);
    need("student", () => true);
    need("session", () => room !== null);
    need("ended", () => true);
    need("consent", () => true);
    const classDays = { get: () => ({ student: { id: "${OTHER}" } }) };
    need("days", () => true);
    const exam = classDays;
    need("plan", () => true);
    onShow("home", () => findResumable());
    onShow("a05", () => offerRecovery());
    ({
      go,
      back,
      current,
      foundAtLoad,
      restep,
      setAccount,
      familyPage,
      addressedStudent,
      offered: () => recoverable,
      // As app.js's join() and leave() do it.
      join(id) {
        room = {};
        sessionId = id;
        go("session");
      },
      end() {
        room = null;
        sessionId = null;
        go("session-end", { replace: true, fresh: true });
      },
    })`,
    {
      SCREENS, progressAt, onLanguage, t, URL, performance: { now: () => now }, history, location, document, studied, HTMLInputElement: class {},
      addEventListener: (type: string, listener: PopListener) => type === "popstate" && popped.push(listener),
      window: { scrollTo() {} },
      call(path: string) {
        asked.push(path);
        return answer();
      },
      fetch: async () => (later ? new Promise(() => {}) : { ok: true, json: answer }),
      closing: async () => undefined, lobbyShown: 1, lobbyEntry: { settled: Promise.resolve() },
      sessionRequest: () => ({ student_id: "k1" }),
      $: () => ({ dataset: {} }),
      write() {},
      writeWords() {},
      recoveryText: (key: string) => key,
    },
  );
  return Object.assign(browser, {
    history,
    studied,
    asked,
    click(id: string, time: number, clientX: number, clientY: number, detail = 1, pointerType = "mouse") {
      now = time;
      const event = {
        target: { id, screen: browser.current(), closest: (selector: string) => selector === "#" + id }, clientX, clientY, detail, pointerType,
        defaultPrevented: false, stopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() { this.stopped = true; },
      };
      for (const listener of capture) listener(event);
      assert.equal(event.defaultPrevented, event.stopped);
      return !event.stopped;
    },
    entries: () => entries.length,
    address: () => `${location.pathname}${location.search}${location.hash}`,
  });
}

test("lobby actions accept a new target or a keyboard activation immediately, preserving the cross-screen double tap guard", () => {
  for (const id of ["join", "resume", "restart"]) {
    const browser = page("https://playground.meetaule.com/session/");
    browser.setAccount({ signed_in: true });
    browser.go("home");
    assert.equal(browser.click("student-go", 1500, 120, 500), true);
    browser.go("a05");
    assert.equal(browser.click(id, 1600, 124, 506, 1, "touch"), false, "second tap under the same finger");
    assert.equal(browser.click(id, 1610, 125, 507, 2, "touch"), false, "a repeated tap still cannot submit");
    assert.equal(browser.click(id, 1620, 124, 506, 0, ""), true, "keyboard or assistive activation");

    browser.go("home");
    assert.equal(browser.click("student-go", 3000, 120, 500), true);
    browser.go("a05");
    assert.equal(browser.click(id, 3100, 480, 500), true, "the user points to a different control");

    browser.go("home");
    assert.equal(browser.click("student-go", 5000, 120, 500), true);
    browser.go("a05");
    assert.equal(browser.click(id, 6200, 120, 500), true, "a later click at the same spot is intentional");
  }
});

test("a microphone retry is available even at the preceding tap's position", () => {
  const browser = page("https://playground.meetaule.com/session/");
  browser.setAccount({ signed_in: true });
  browser.go("home");
  assert.equal(browser.click("student-go", 1500, 120, 500), true);
  browser.go("a05");
  assert.equal(browser.click("mic-retry", 1600, 120, 500, 1, "touch"), true);
});

test("a step A05 moves to in place keeps a repeat tap from landing on it, as a screen that shows does (D61)", () => {
  const browser = page("https://playground.meetaule.com/session/");
  browser.setAccount({ signed_in: true });
  browser.go("home");
  browser.go("a05");
  // Long after A05 showed, a tap on a face chooses it, and the lobby moves to the microphone's step.
  assert.equal(browser.click("pet-cuy", 5000, 120, 500, 1, "touch"), true);
  browser.restep("mic");
  assert.equal(browser.click("lobby-talk", 5150, 121, 501, 1, "touch"), false, "the same finger again");
  assert.equal(browser.click("lobby-talk", 5200, 300, 500, 1, "touch"), true, "a tap elsewhere is a new choice");
  assert.equal(browser.click("lobby-next", 7000, 120, 500, 1, "touch"), true, "and later, the same place too");
});

test("on a family's screen, the second click of a double click where the last screen's button was is not taken (D61)", () => {
  const browser = page("https://playground.meetaule.com/session/");
  browser.setAccount({ signed_in: true });
  browser.go("p04");
  // «Autorizo», then «Sí, guardar» comes up under the same pointer.
  assert.equal(browser.click("consent-ok", 5000, 400, 600), true);
  browser.go("p04-keep");
  assert.equal(browser.click("keep-yes", 5120, 401, 601, 2), false, "the double click's second");
  // On this question a touch screen's second tap, which may count as a click of its own, is not taken either.
  assert.equal(browser.click("keep-yes", 5130, 401, 601, 1, "touch"), false, "a second tap counted as single");
  assert.equal(browser.click("keep-yes", 5200, 400, 700), true, "another place");
  assert.equal(browser.click("keep-yes", 5900, 400, 600), true, "the same place, once the screen has settled");
});

test("on a family's other screens, a click of its own where the last screen's button was is taken", () => {
  const browser = page("https://playground.meetaule.com/session/");
  browser.setAccount({ signed_in: true });
  browser.go("p04-keep");
  assert.equal(browser.click("keep-no", 5000, 400, 660), true);
  browser.go("p10-name");
  assert.equal(browser.click("child-name", 5130, 401, 661), true, "a click of its own, not a double click's second");
});

test("returning straight to a recoverable session has no preceding tap to suppress", () => {
  const browser = page("https://playground.meetaule.com/session/");
  browser.setAccount({ signed_in: true });
  browser.go("a05");
  assert.equal(browser.click("resume", 20, 160, 250), true);
});

test("the session's id goes into the address once the session exists, by replaceState and with no entry of its own (D41)", async () => {
  const browser = page("https://playground.meetaule.com/session/?src=feria#top");
  browser.setAccount({ signed_in: true });
  browser.go("home", { fresh: true });
  browser.go("a05");
  await tick();
  assert.equal(browser.address(), "/session/?src=feria#top");
  browser.join(SESSION);
  assert.equal(browser.address(), `/session/${SESSION}?src=feria#top`, "the query and the hash stay");
  assert.equal(browser.entries(), 3, "the home, A05 and the session: the id took no entry");
  // Back during a session does nothing, and the address keeps the id.
  browser.history.back();
  await tick();
  assert.equal(browser.current(), "session");
  assert.equal(browser.address(), `/session/${SESSION}?src=feria#top`);
  // Once it is over, the end screen is at the session page's own address.
  browser.end();
  assert.equal(browser.address(), "/session/?src=feria#top");
});

test("reloaded at its address, the family's open session goes straight to A05 to carry it on, and the address keeps it (D41)", async () => {
  const open = { available: true, session_id: SESSION, student_id: "k1", remaining_seconds: 300 };
  const browser = page(`https://playground.meetaule.com/session/${SESSION}`, open);
  browser.setAccount({ signed_in: true, students: [{ id: "k1" }] });
  // As signin.js starts a signed-in family: the home, which asks about the address's session.
  browser.go("home", { fresh: true });
  assert.equal(browser.address(), `/session/${SESSION}`, "left alone while the home asks");
  await tick();
  assert.deepEqual(browser.studied, ["k1"], "its student is chosen, as after a reload");
  assert.equal(browser.current(), "a05");
  assert.equal(browser.offered()?.session_id, SESSION, "A05 offers «Seguir con la sesión»");
  assert.equal(browser.address(), `/session/${SESSION}`);
  browser.join(SESSION);
  assert.equal(browser.address(), `/session/${SESSION}`);
});

// Regression: 2026-12-30, on a slow connection a reload in the middle of a session showed the faces again.
test("reloaded at its address, the page asks about the session while it reads the account, and A05 opens on it with no wait (D22)", async () => {
  const open = { available: true, session_id: SESSION, student_id: "k1", remaining_seconds: 300 };
  const browser = page(`https://playground.meetaule.com/session/${SESSION}`, open, { later: true });
  assert.deepEqual(browser.asked, ["api/session/recovery"], "asked before the account is known");
  browser.setAccount({ signed_in: true, students: [{ id: "k1" }] });
  browser.go("home", { fresh: true });
  await tick();
  assert.equal(browser.current(), "a05");
  assert.deepEqual(browser.asked, ["api/session/recovery"], "and once");
  assert.equal(browser.offered()?.session_id, SESSION, "offered while A05 asks again");
  // Only as the page loads: a session of this page's own may still be closing.
  browser.end();
  browser.go("home");
  browser.go("a05");
  assert.equal(browser.foundAtLoad("k1"), undefined);
  // At the page's own address nothing is asked until the home shows.
  assert.deepEqual(page("https://playground.meetaule.com/session/", open).asked, []);
});

test("at any other session's address, or a malformed one, the page is as at /session/ and puts that address back (D41)", async () => {
  // The same for each: what the page asks about is the sign-in's session, never the address's.
  for (const [why, recovery] of [
    ["unknown, or another family's: this sign-in has none open", { available: false }],
    ["ended", { available: false, session_id: SESSION, end_reason: "child_ended", language: "es" }],
    ["the family's open session is another one", { available: true, session_id: OTHER, student_id: "k1", remaining_seconds: 300 }],
    ["the check failed", new Error("offline")],
  ] as const) {
    const browser = page(`https://playground.meetaule.com/session/${SESSION}?src=feria`, recovery);
    browser.setAccount({ signed_in: true, students: [{ id: "k1" }] });
    browser.go("home", { fresh: true });
    await tick();
    assert.deepEqual(browser.studied, [], why);
    assert.equal(browser.current(), "home", why);
    assert.equal(browser.address(), "/session/?src=feria", why);
  }
  const signedOut = page(`https://playground.meetaule.com/session/${SESSION}`);
  signedOut.setAccount({ signed_in: false, providers: ["email"] });
  signedOut.go("p01");
  assert.equal(signedOut.address(), "/session/", "signed out");
  for (const junk of [SESSION.toUpperCase(), `${SESSION}x`, "not-a-session"]) {
    const browser = page(`https://playground.meetaule.com/session/${junk}`);
    browser.setAccount({ signed_in: true, students: [] });
    browser.go("home", { fresh: true });
    assert.equal(browser.address(), "/session/", junk);
  }
});

// --- The family's pages (FIGMA.md D56) ----------------------------------------------------------

test("a family page's address names it, the home's names none, and what else the address asks for stays (D56)", async () => {
  const browser = page("https://playground.meetaule.com/session/?lang=en&page=account#top");
  browser.setAccount({ signed_in: true, students: [{ id: "k1" }] });
  // As signin-page.js starts a signed-in family: at the page its address names.
  assert.equal(browser.familyPage(), "account");
  browser.go(browser.familyPage(), { fresh: true });
  assert.equal(browser.current(), "account");
  assert.equal(browser.address(), "/session/?lang=en&page=account#top");
  browser.go("billing");
  assert.equal(browser.address(), "/session/?lang=en&page=billing#top");
  browser.go("home");
  assert.equal(browser.address(), "/session/?lang=en#top");
  assert.equal(browser.entries(), 3, "each page is a step of the visit");
  // Back and Forward find each page at its own address.
  browser.history.back();
  await tick();
  assert.deepEqual([browser.current(), browser.address()], ["billing", "/session/?lang=en&page=billing#top"]);
  browser.history.back();
  await tick();
  assert.deepEqual([browser.current(), browser.address()], ["account", "/session/?lang=en&page=account#top"]);
  // From the family's students a session's address carries no page's name.
  browser.go("home");
  browser.go("a05");
  browser.join(SESSION);
  assert.equal(browser.address(), `/session/${SESSION}?lang=en#top`);
});

test("a payment's return and a notice's link open billing, and its address then names the page alone (D56)", () => {
  const browser = page("https://playground.meetaule.com/session/?billing=return&src=feria");
  browser.setAccount({ signed_in: true, students: [{ id: "k1" }] });
  assert.equal(browser.familyPage(), "billing");
  browser.go(browser.familyPage(), { fresh: true });
  assert.equal(browser.current(), "billing");
  assert.equal(browser.address(), "/session/?src=feria&page=billing", "a reload does not ask the provider again");
  assert.equal(browser.entries(), 1);
  // With no earlier screen in this visit, Aule's Back action returns to the account settings.
  browser.back();
  assert.deepEqual([browser.current(), browser.address()], ["account", "/session/?src=feria&page=account"]);
  assert.equal(browser.entries(), 1);
  // Only what the page knows is a page: anything else in its place is the family's students.
  for (const query of ["?page=admin", "?page=home", "?page=session", "?page=", "?billing=1", ""]) {
    const other = page(`https://playground.meetaule.com/session/${query}`);
    other.setAccount({ signed_in: true, students: [{ id: "k1" }] });
    assert.equal(other.familyPage(), null, query);
    other.go("home", { fresh: true });
    assert.equal(other.address(), query.startsWith("?page") ? "/session/" : `/session/${query}`, query);
  }
});

test("a student's days of class have their address, which an email's link opens, and no other page keeps the student (D95)", () => {
  const browser = page(`https://playground.meetaule.com/session/?page=days&student=${OTHER}&src=correo`);
  assert.deepEqual([browser.familyPage(), browser.addressedStudent("days"), browser.addressedStudent("plan")], ["days", OTHER, null]);
  browser.setAccount({ signed_in: true });
  browser.go("days", { replace: true });
  assert.equal(browser.address(), `/session/?page=days&student=${OTHER}&src=correo`, "as it was written");
  browser.go("home");
  assert.equal(browser.address(), "/session/?src=correo");
  browser.go("days");
  assert.equal(browser.address(), `/session/?src=correo&page=days&student=${OTHER}`);
  browser.go("billing");
  assert.equal(browser.address(), "/session/?src=correo&page=billing");
  // The family's week is a page of its own, for all of its students.
  assert.equal(page("https://playground.meetaule.com/session/?page=schedule").familyPage(), "schedule");
  // Only a student's id is read, and only on the page that is a student's.
  for (const query of ["?page=days", "?page=days&student=", "?page=days&student=../x", `?student=${OTHER}`, `?page=billing&student=${OTHER}`]) {
    assert.equal(page(`https://playground.meetaule.com/session/${query}`).addressedStudent("days"), null, query);
  }
});

test("a student's learning plan has its address, which the exam's email opens (D97)", () => {
  const browser = page(`https://playground.meetaule.com/session/?page=plan&student=${OTHER}`);
  assert.deepEqual([browser.familyPage(), browser.addressedStudent("plan"), browser.addressedStudent("days")], ["plan", OTHER, null]);
  browser.setAccount({ signed_in: true });
  browser.go("plan", { replace: true });
  assert.equal(browser.address(), `/session/?page=plan&student=${OTHER}`);
  browser.go("exam-result");
  assert.equal(browser.address(), "/session/");
});

test("signed out, a link to a family page keeps its name through the sign-in and shows nothing of the family (D56)", () => {
  const browser = page("https://playground.meetaule.com/session/?page=billing");
  browser.setAccount({ signed_in: false, providers: ["email"] });
  // The page asks for the one its address names, and gets the sign-in.
  browser.go("billing");
  assert.equal(browser.current(), "p01");
  assert.equal(browser.address(), "/session/?page=billing");
  browser.setAccount({ signed_in: true, students: [{ id: "k1" }] });
  browser.go(browser.familyPage(), { replace: true, fresh: true });
  assert.deepEqual([browser.current(), browser.address()], ["billing", "/session/?page=billing"]);
});
