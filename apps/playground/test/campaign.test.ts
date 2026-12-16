// The entry as it shows where it was opened (FIGMA.md D60): from a campaign's
// link (?src=fb01, web/src/campaign.ts) it is the Figma's D01 with Google and
// the email only; a browser that signed in before is not told it is free; in
// Facebook's or Instagram's browser (web/src/social-browser.ts) Google's row is
// hidden and the way to the browser is said. Opened anywhere else, the entry is
// the one it always was.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { sourceCode } from "../src/signin.ts";
import { campaignFrom } from "../web/src/campaign.ts";
import { AS_WRITTEN, type Opened, campaignKeys, saysFree, shownWays } from "../web/src/screens/Entry/opened.ts";
import { CODE_PROVIDERS } from "../web/src/signin.ts";
import { socialBrowser } from "../web/src/social-browser.ts";
import en from "../web/src/words/en.ts";
import es from "../web/src/words/es.ts";
import { COMPLETE } from "./fixtures.ts";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const { entryOpened }: { entryOpened(opened: Opened, language?: string): string } =
  await import(new URL("../.prerender/prerender.js", import.meta.url).href);

const STEPS = ["step_1", "step_2", "step_3", "step_4"] as const;
const opened = (as: Partial<Opened>): Opened => ({ ...AS_WRITTEN, ...as });

test("a campaign is a Facebook or WhatsApp group's code, fb or wa and two digits, and nothing else", () => {
  // The platform's signin::is_campaign keeps the same rule, tested with these same examples: by it, the family a code
  // signs up is told no count of its trial (steps.ts planLine, the platform's notices/trial.rs).
  for (const code of ["fb01", "fb21", "wa07", "fb99"]) {
    assert.equal(campaignFrom(`?src=${code}`), true, code);
    // Each is a code the server keeps for the sign-up.
    assert.equal(sourceCode(code), code, code);
  }
  // Other sources a link carries are kept by the server and leave the entry as it is.
  for (const code of ["piloto-docentes", "cesar", "fb1", "fb001", "FB01", "ig01", "fb-01", "wa", "xfb01", "fb01x", ""]) {
    assert.equal(campaignFrom(`?src=${encodeURIComponent(code)}`), false, code);
  }
  for (const search of [undefined, null, "", "?lang=en", "?source=fb01", "?src"]) assert.equal(campaignFrom(search), false, String(search));
  assert.equal(campaignFrom("?lang=en&src=wa03"), true);
});

test("Facebook's and Instagram's browsers are told apart by their user agent, and no other browser is", () => {
  const social = [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.38.109;FBBV/671234567;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.1;FBSS/3;FBID/phone;FBLC/es_LA;FBOP/5]",
    "Mozilla/5.0 (Linux; Android 14; SM-A546E Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.48.82;]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_1; es_PE; es; scale=3.00; 1179x2556; 659893442)",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240905.003; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 Instagram 357.0.0.25.101 Android",
  ];
  const browsers = [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WhatsApp/2.24",
  ];
  for (const agent of social) assert.equal(socialBrowser(agent), true, agent);
  for (const agent of [...browsers, "", null, undefined]) assert.equal(socialBrowser(agent), false, String(agent));
});

test("the ways in: D01's Google and email from a campaign, never Google in a social browser, every row elsewhere", () => {
  const ways = { google: true, links: { github: true, meta: false, apple: true }, email: true };
  const all = CODE_PROVIDERS;
  // As written: every way, and «o» before the email.
  assert.deepEqual(shownWays(ways, AS_WRITTEN, all), { google: true, rows: all, links: ways.links, email: true, or: true });
  // From a campaign: Google and the email only.
  assert.deepEqual(shownWays(ways, opened({ campaign: true }), all), { google: true, rows: [], links: ways.links, email: true, or: true });
  // In Facebook's or Instagram's browser: no Google, the rest as it was.
  assert.deepEqual(shownWays(ways, opened({ social: true }), all), { google: false, rows: all, links: ways.links, email: true, or: true });
  // Both: the email alone, with no «o» over it.
  assert.deepEqual(shownWays(ways, opened({ campaign: true, social: true }), all), { google: false, rows: [], links: ways.links, email: true, or: false });
});

test("only a browser that has not signed in before is told, from a campaign and with the beta open, that the session is free", () => {
  assert.equal(saysFree(opened({ campaign: true })), true);
  assert.equal(saysFree(opened({ campaign: true, returning: true })), false);
  assert.equal(saysFree(opened({ campaign: true, closedBeta: true })), false);
  assert.equal(saysFree(opened({ returning: false })), false);
  // Nor in the eyebrow or the title; and in Facebook's or Instagram's browser the first step names the email alone.
  assert.deepEqual(campaignKeys(opened({ campaign: true })), { eyebrow: "campaign.eyebrow", title: "campaign.title", step_1: "campaign.step_1" });
  assert.deepEqual(campaignKeys(opened({ campaign: true, returning: true })), { eyebrow: "campaign.eyebrow_back", title: "campaign.title_back", step_1: "campaign.step_1" });
  assert.deepEqual(campaignKeys(opened({ campaign: true, closedBeta: true })), { eyebrow: "campaign.eyebrow_back", title: "campaign.title_back", step_1: "campaign.step_1" });
  assert.deepEqual(campaignKeys(opened({ campaign: true, social: true })), { eyebrow: "campaign.eyebrow", title: "campaign.title", step_1: "campaign.step_1_email" });
  for (const words of [es, en]) {
    for (const back of [words.campaign.eyebrow_back, words.campaign.title_back]) assert.ok(!/gratu|gratis|free/i.test(back), back);
    assert.ok(!/google/i.test(words.campaign.step_1_email), words.campaign.step_1_email);
  }
});

test("from a campaign's link the entry is D01: eyebrow, title, help, how it goes, the ways in, and that it is free", () => {
  for (const [language, words] of [["es", es], ["en", en]] as const) {
    const entry = entryOpened(opened({ campaign: true }), language);
    const at = (text: string) => {
      const found = entry.indexOf(text);
      assert.ok(found !== -1, `${language}: ${text}`);
      return found;
    };
    const order = [
      at(`data-i18n="campaign.eyebrow">${words.campaign.eyebrow}<`),
      at(`<h2 class="question-title" id="p01-title" tabindex="-1" data-i18n="campaign.title">${words.campaign.title}</h2>`),
      at(`<p class="question-help" data-i18n="campaign.help">${words.campaign.help}</p>`),
      at(`<h3 id="campaign-how" data-i18n="campaign.how">${words.campaign.how}</h3>`),
      ...STEPS.map((step) => at(`<li data-i18n="campaign.${step}">${words.campaign[step]}</li>`)),
      at('class="provider google-row"'),
      at('id="email-start"'),
      at(`data-i18n="campaign.free">${words.campaign.free}</p>`),
    ];
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `${language}: in D01's order`);
    assert.match(entry, /<section class="campaign-how" aria-labelledby="campaign-how">/);
    // D01 draws no GitHub, Apple or Facebook row; and its eyebrow is not the splash line's.
    assert.ok(!entry.includes("data-provider="), language);
    assert.ok(!entry.includes('data-i18n="lines.welcome"'), language);
    assert.ok(!entry.includes('data-i18n="entry.title"'), language);
    assert.ok(!entry.includes('class="entry-browser"'), language);
  }
  // A browser that signed in before, or anyone while the beta is closed, sees the same entry with nothing that says
  // it is free.
  for (const [language, words, as] of [
    ["es", es, opened({ campaign: true, returning: true })],
    ["en", en, opened({ campaign: true, returning: true })],
    ["es", es, opened({ campaign: true, closedBeta: true })],
    ["en", en, opened({ campaign: true, closedBeta: true })],
  ] as const) {
    const back = entryOpened(as, language);
    assert.ok(back.includes(`data-i18n="campaign.eyebrow_back">${words.campaign.eyebrow_back}<`), language);
    assert.ok(back.includes(`data-i18n="campaign.title_back">${words.campaign.title_back}</h2>`), language);
    for (const key of ["campaign.eyebrow", "campaign.title", "campaign.free"]) assert.ok(!back.includes(`data-i18n="${key}"`), `${language}: ${key}`);
  }
});

test("in Facebook's or Instagram's browser the way to the browser is said first, and the steps name the email alone", () => {
  for (const as of [opened({ social: true }), opened({ social: true, campaign: true })]) {
    for (const [language, words] of [["es", es], ["en", en]] as const) {
      const entry = entryOpened(as, language);
      // The first thing in the screen's body, above the eyebrow and the title.
      assert.ok(entry.includes(`<div class="screen-body"><p class="entry-browser" data-i18n="entry.open_in_browser">${words.entry.open_in_browser}</p>`), language);
      assert.ok(entry.indexOf('class="entry-browser"') < entry.indexOf('id="entry-greeting"'), language);
      assert.match(entry, /<div class="provider google-row" data-google(?:="")? hidden>/);
      if (as.campaign) {
        assert.ok(entry.includes(`<li data-i18n="campaign.step_1_email">${words.campaign.step_1_email}</li>`), language);
        assert.ok(!entry.includes('data-i18n="campaign.step_1"'), language);
      }
    }
  }
});

test("opened anywhere else the entry is the one it always was", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  assert.match(entry, /<p class="question-step" id="entry-greeting" data-i18n="lines\.welcome">Te damos la bienvenida<\/p>/);
  assert.match(entry, /<h2 class="question-title" id="p01-title" tabindex="-1" data-i18n="entry\.title">Entra a Aule<\/h2>/);
  assert.equal(entry.split("data-provider=").length - 1, 3, "GitHub, Facebook and Apple keep their rows");
  for (const absent of ["campaign", "entry-browser"]) assert.ok(!entry.includes(absent), absent);
  for (const text of Object.values(es.campaign)) assert.ok(!html.includes(text), text);
  // The prerender's entry as written is the page's.
  assert.equal(entryOpened(AS_WRITTEN).includes('data-i18n="entry.title"'), true);
});

test("the words promise only what the product does", () => {
  for (const words of [es, en]) {
    const said = Object.values(words.campaign).join(" ");
    // No length: a primary session's is the grade's, not an hour.
    assert.ok(!/hora|hour|minut/i.test(said), said);
    // No places are counted: nothing about how many are left.
    assert.ok(!/cupo|quedan |places?\b|left\b/i.test(said), said);
  }
  // The summary names the topics only for Spanish speakers, and never why.
  assert.ok(!/por qué/.test(es.campaign.step_4));
  // And only after a session with challenges: a first session spent getting to know the child lists none.
  assert.match(es.campaign.step_4, /Cuando tu hijo resuelve retos/);
  assert.ok(!/topic/i.test(Object.values(en.campaign).join(" ")));
});

test("signed out, the page learns that the beta is closed only when it is", async () => {
  for (const closed of [true, false]) {
    const platform = createServer((request, response) => {
      response.writeHead(request.url === "/v1/auth/providers" ? 200 : 404, { "Content-Type": "application/json" });
      response.end(JSON.stringify(request.url === "/v1/auth/providers" ? { google: null, github: null, meta: null, apple: null, email: true, closed_beta: closed } : {}));
    });
    await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
    const server = createPlayground(
      readSettings({ ...COMPLETE, AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}`, AULE_ADMIN_TOKEN: "admin" }),
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const answer = await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/playground/api/account`)).json();
      assert.deepEqual(answer, { google_client_id: null, providers: ["email"], ...(closed ? { closed_beta: true } : {}), signed_in: false });
    } finally {
      server.close();
      platform.close();
    }
  }
});
