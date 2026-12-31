// The family's sidebar (web/src/family-navigation.ts), run against the markup the build writes
// for it. Where each link leads is the router's to say (session-address.test.ts); a browser
// follows the links in test/browser/family-navigation.spec.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { testWindow } from "./support/dom.ts";
import { pageScript, pageSource, withoutImports } from "./support/page-code.ts";
import { hasClassDays } from "../web/src/class-days.ts";
import { SCREENS } from "../web/src/steps.ts";
import type { Account } from "../web/src/account.ts";

const html = await pageSource("index.html");
const sidebarMarkup = html.match(/<aside [^>]*id="family-sidebar"[\s\S]*?<\/aside>/)?.[0];
const accountMarkup = html.match(/<section [^>]*data-screen="account"[\s\S]*?<\/section>/)?.[0];
assert.ok(sidebarMarkup && accountMarkup, "the page has the family's sidebar and account settings");
const markup = sidebarMarkup + accountMarkup;
const script = withoutImports(await pageScript("family-navigation.ts"));

function family({ team = false, language = "es" } = {}) {
  const { document, MouseEvent } = testWindow();
  document.body.innerHTML = markup;
  const sidebar = document.getElementById("family-sidebar")!;
  const shown = new Map<string, () => void>();
  const hidden = new Map<string, () => void>();
  const went: string[] = [];
  // Where a student's days were opened from.
  let from = "home";
  let showing: string | null = null;
  let account: Account = { signed_in: true, team };
  let accountChanged: (account: Account) => void = () => assert.fail("the sidebar does not watch the account");
  let languageChanged: () => void = () => assert.fail("the sidebar does not watch the language");
  runInNewContext(script, {
    SCREENS, hasClassDays, classDays: { get: () => ({ from }) }, document, window: document.defaultView,
    $: (id: string) => document.getElementById(id),
    current: () => showing,
    getAccount: () => account,
    go: (screen: string) => went.push(screen),
    onShow: (screen: string, handler: () => void) => shown.set(screen, handler),
    onHide: (screen: string, handler: () => void) => hidden.set(screen, handler),
    onAccount: (watch: typeof accountChanged) => { accountChanged = watch; },
    onLanguage: (watch: typeof languageChanged) => { languageChanged = watch; },
    language: () => language,
    // The router's addresses, in short: the home's is the page's own.
    sessionAddress: (_id: null, screen: string) => (screen === "home" ? "/session/" : `/session/?page=${screen}`),
  });
  const link = (page: string) => document.querySelector<HTMLAnchorElement>(`a[data-family-page="${page}"]`)!;
  return {
    sidebar, went, root: document.documentElement,
    screens: () => [[...shown.keys()].sort(), [...hidden.keys()].sort()],
    /** The router changes the screen: the one that showed is told first. */
    show(screen: string) {
      if (showing) hidden.get(showing)?.();
      showing = screen;
      shown.get(screen)?.();
    },
    current: () => Object.fromEntries(["home", "billing", "account"].map((page) => [page, link(page).getAttribute("aria-current")])),
    href: (page: string) => link(page).getAttribute("href"),
    /** A click on a link's words; `keys` is what was held with it. True when the browser is left to follow the link. */
    click(page: string, keys: { button?: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) {
      return link(page).querySelector("span")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...keys }));
    },
    docs: () => document.getElementById("home-docs")!.getAttribute("href"),
    team: () => document.getElementById("team-panel")!,
    schedule: () => link("schedule"),
    openedFrom(screen: string) { from = screen; },
    sign(next: Account) { account = next; accountChanged(next); },
    speak(next: string) { language = next; languageChanged(); },
  };
}

test("the sidebar shows beside the family's students, its two pages, a student's settings, summaries, plan and days, and nowhere else", () => {
  const page = family();
  const beside = ["account", "billing", "days", "days-sign", "editor", "home", "plan", "schedule", "summaries"];
  assert.deepEqual(page.screens(), [beside, beside]);
  assert.equal(page.sidebar.hidden, true, "hidden as written");
  for (const screen of beside) {
    page.show(screen);
    assert.equal(page.sidebar.hidden, false, screen);
    assert.equal(page.root.hasAttribute("data-family"), true, `${screen}: the page's column makes room`);
  }
  // A session, the sign-in or the steps that add a student: the router tells the family's screen it gave way.
  page.show("a04");
  assert.equal(page.sidebar.hidden, true);
  assert.equal(page.root.hasAttribute("data-family"), false);
});

test("the sidebar highlights «Cuenta» for billing and «Inicio» for student settings, summaries, plan and days", () => {
  const page = family();
  page.show("home");
  assert.deepEqual(page.current(), { home: "page", billing: null, account: null });
  page.show("billing");
  assert.deepEqual(page.current(), { home: null, billing: "page", account: "location" });
  page.show("account");
  assert.deepEqual(page.current(), { home: null, billing: null, account: "page" });
  for (const under of ["editor", "summaries", "plan", "days", "days-sign"]) {
    page.show(under);
    assert.deepEqual(page.current(), { home: "location", billing: null, account: null }, under);
  }
});

test("the schedule's link shows while the platform keeps class days, and marks its own page", () => {
  const page = family();
  page.show("home");
  assert.equal(page.schedule().hidden, true, "a platform that says nothing of them");
  const plan = { days: [1], time: "17:00", studied: [], signedOn: null };
  for (const [classPlan, hidden] of [[null, false], [undefined, true], [plan, false]] as const) {
    page.sign({ signed_in: true, students: [{ id: "a", name: "Lucía", ...(classPlan === undefined ? {} : { classPlan }) }] });
    assert.equal(page.schedule().hidden, hidden, JSON.stringify(classPlan));
  }
  page.show("schedule");
  assert.equal(page.schedule().getAttribute("aria-current"), "page");
  assert.equal(page.schedule().getAttribute("href"), "/session/?page=schedule");
  assert.deepEqual(page.current(), { home: null, billing: null, account: null });
  // The days opened from it are a part of it.
  page.openedFrom("schedule");
  page.show("days");
  assert.equal(page.schedule().getAttribute("aria-current"), "location");
  assert.deepEqual(page.current(), { home: null, billing: null, account: null });
});

test("each link holds the address the router gives its page, and a plain click changes the screen in place", () => {
  const page = family();
  page.show("account");
  assert.deepEqual(["home", "billing", "account"].map(page.href), ["/session/", "/session/?page=billing", "/session/?page=account"]);
  assert.equal(page.click("billing", { metaKey: true }), true, "the browser can open billing in a new tab");
  assert.deepEqual(page.went, []);
  assert.equal(page.click("billing"), false, "the page does not load again");
  assert.deepEqual(page.went, ["billing"]);
  page.show("billing");
  // The page that shows is not opened again: no second entry in the history for it.
  assert.equal(page.click("billing"), false);
  assert.deepEqual(page.went, ["billing"]);
  // A new tab, a new window or the middle button: the browser's, at the link's own address.
  for (const keys of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    assert.equal(page.click("account", keys), true, JSON.stringify(keys));
  }
  assert.deepEqual(page.went, ["billing"]);
});

test("the documentation opens in the page's language, and the team's link shows for the team alone", () => {
  const page = family({ language: "en" });
  page.show("home");
  assert.equal(page.docs(), "docs?lang=en");
  page.speak("es");
  assert.equal(page.docs(), "docs?lang=es");
  assert.equal(page.team().hidden, true);
  assert.equal(page.team().getAttribute("href"), "https://admin.meetaule.com/");
  page.sign({ signed_in: true, team: true });
  assert.equal(page.team().hidden, false);
  // Signed out, the next family does not find the team's link showing.
  page.sign({ signed_in: false });
  assert.equal(page.team().hidden, true);
});
