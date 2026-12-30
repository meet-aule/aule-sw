// Run the billing page's handlers against delayed responses in one shared
// tab. Every account, device and payment here is a local fixture.
import assert from "node:assert/strict";
import { pageScript } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { Account, Plan } from "../web/src/account.ts";
import type { Billing } from "../web/src/api.ts";
import { countIn, localeOf, wordsIn } from "../web/src/i18n.ts";
import { appFrom } from "../web/src/in-app.ts";
import { planLine, planName, tierWords } from "../web/src/steps.ts";

const script = await pageScript("billing.ts");
const source = script.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
// What billing.js imports, which page() gives in its place. A name it lacks
// throws inside draw(), and read() shows that as the panel's error, so every
// test would fail as if the panel were wrong (Regression: #539).
const imported = [...script.matchAll(/^import \{([^}]*)\}/gm)]
  .flatMap(([, names]) => names.split(",").map((name) => name.trim().split(/\s+as\s+/).at(-1)!));

type Listener = () => void | Promise<void>;
type Card = { querySelector(selector: string): ReturnType<typeof element> };
type Reply = Billing | Account | { checkout_url: string; status?: string };
type Call = PromiseWithResolvers<Reply> & { path: string; body?: unknown };

function element() {
  const handlers = new Map<string, Listener>();
  return {
    children: [] as Card[], disabled: false, focused: 0, textContent: "", checked: false, hidden: false, open: false,
    addEventListener(name: string, handler: Listener) { handlers.set(name, handler); },
    focus() { this.focused++; },
    fire(name: string) { return handlers.get(name)!(); },
    replaceChildren(...items: Card[]) { this.children = items; },
  };
}

function page(plan?: Plan, { search = "", cookie = "", lang = "es", agrees = true } = {}) {
  const fields = new Map<string, ReturnType<typeof element>>();
  const $ = (id: string) => {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id)!;
  };
  const buttons = ["billing-subscribe", "billing-cancel", "billing-refund"].map($);
  Object.assign($("billing-card"), { content: { firstElementChild: { cloneNode(): Card {
    const parts = new Map<string, ReturnType<typeof element>>();
    return { querySelector(selector: string) {
      if (!parts.has(selector)) parts.set(selector, element());
      return parts.get(selector)!;
    } };
  } } } });
  Object.assign($("billing-panel"), { querySelectorAll: () => buttons });
  for (const id of ["billing-offer", "billing-cancel", "billing-refund", "billing-trial"]) $(id).hidden = true;
  const calls: Call[] = [];
  // What the browser asked the family to confirm.
  const asked: string[] = [];
  let account: Account = { signed_in: true, name: "First fixture", plan };
  let accountChanged: (next: Account) => void;
  // The router's side of the page (screens.js): what it runs as the billing page shows and as it gives way.
  let shown: () => void = () => assert.fail("billing.js does not read as its page shows");
  let hidden: () => void = () => assert.fail("billing.js does not forget as its page gives way");
  let showing = "billing";
  const redirects: string[] = [];
  // The tab's address and cookies, read as in-app.js reads a browser's.
  const location = { search };
  let seen: Listener = () => assert.fail("billing.js does not ask again as its tab shows");
  const document = { createElement: element, cookie, visibilityState: "visible",
    addEventListener(name: string, handler: Listener) { if (name === "visibilitychange") seen = handler; } };
  const context = {
    $, current: () => showing, getAccount: () => account, setAccount: (next: Account) => { account = next; accountChanged(next); }, onAccount: (watch: typeof accountChanged) => { accountChanged = watch; },
    onShow(screen: string, handler: () => void) { if (screen === "billing") shown = handler; },
    onHide(screen: string, handler: () => void) { if (screen === "billing") hidden = handler; },
    onLanguage() {}, language: () => lang, locale: () => localeOf(lang), t: (key: string, values?: Parameters<typeof wordsIn>[2]) => wordsIn(lang, key, values),
    count: (key: string, n: number, values?: Parameters<typeof wordsIn>[2]) => countIn(lang, key, n, values), planLine, planName, tierWords,
    openedFromApp: () => appFrom(location.search, document.cookie),
    call(path: string, body?: unknown) {
      const response = Promise.withResolvers<Reply>();
      calls.push({ path, body, ...response });
      return response.promise;
    },
    document,
    window: { confirm: (words: string) => { asked.push(words); return agrees; }, location: { assign: (url: string) => redirects.push(url) } },
    setTimeout, clearTimeout, queueMicrotask, URL, URLSearchParams, location,
  };
  assert.deepEqual(imported.filter((name) => !(name in context)), [], "billing.js imports these and the test page does not give them");
  runInNewContext(source, context);
  function signOut() { account = { signed_in: false }; accountChanged(account); }
  function signIn() { account = { signed_in: true, name: "Second fixture" }; accountChanged(account); }
  // The family opens «Pagos», and leaves it for another of its screens.
  function openPanel() { showing = "billing"; shown(); }
  function leavePage() { hidden(); showing = "home"; }
  // The family comes back to the tab.
  const comeBack = () => seen();
  return { $, calls, asked, redirects, signIn, signOut, openPanel, leavePage, comeBack };
}

const previous: Billing = {
  available: true, price_cents: 5900, subscription: { status: "pending" },
  payments: [{ amount_cents: 5900, currency: "PEN", status: "approved" }],
  devices: [{ id: "test-device", included_months: 1, activated_at: "2026-01-01" }],
};
// Finish the async billing handlers, including continuations across the VM.
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a new family sees no old billing while its read is pending, even after a late refresh", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, signIn, signOut, openPanel, comeBack } = page();
  openPanel();
  calls[0].resolve(previous);
  await settle();
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.pending"));
  assert.equal($("billing-offer").hidden, false);
  assert.equal($("billing-cancel").hidden, false);
  assert.equal($("billing-history").children.length, 1);
  assert.equal($("billing-devices").children.length, 1);
  $("billing-consent").checked = true;
  const refreshing = comeBack();
  signOut();
  signIn();
  openPanel();
  calls[1].resolve(previous);
  await refreshing;
  context.mock.timers.tick(3000);
  assert.equal($("billing-state").textContent, "");
  assert.equal($("billing-offer").hidden, true);
  assert.equal($("billing-cancel").hidden, true);
  assert.equal($("billing-consent").checked, false);
  assert.deepEqual($("billing-history").children, []);
  assert.deepEqual($("billing-devices").children, []);
  assert.deepEqual(calls.map(({ path }) => path), ["api/billing/refresh", "api/billing/refresh", "api/billing/refresh"]);
  calls[2].resolve({ available: false });
  await settle();
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.unavailable"));
});

test("sign-out cancels an already scheduled reread", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { calls, signIn, signOut, comeBack } = page();
  const refreshing = comeBack();
  calls[0].resolve(previous);
  await refreshing;
  signOut();
  signIn();
  await settle();
  context.mock.timers.tick(3000);
  assert.equal(calls.length, 1);
});

test("leaving the page forgets what it showed, cancels a scheduled reread and a late checkout, and reads again on return", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, redirects, openPanel, leavePage, comeBack } = page();
  const refreshing = comeBack();
  calls[0].resolve(previous);
  await refreshing;
  assert.equal($("billing-history").children.length, 1);
  $("billing-consent").checked = true;
  $("billing-consent").fire("change");
  $("billing-subscribe").fire("click");
  leavePage();
  assert.equal($("billing-state").textContent, "");
  assert.equal($("billing-offer").hidden, true);
  assert.deepEqual($("billing-history").children, []);
  assert.equal($("billing-cancel").disabled, false, "the next visit finds its buttons free");
  calls[1].resolve({ checkout_url: "https://sandbox.mercadopago.com.pe/old-fixture" });
  await settle();
  context.mock.timers.tick(3000);
  assert.deepEqual(redirects, [], "a checkout answered after the family left takes nobody to pay");
  assert.deepEqual(calls.map(({ path }) => path), ["api/billing/refresh", "api/billing/subscribe"]);
  openPanel();
  assert.equal(calls.at(-1)!.path, "api/billing/refresh");
});

// Nobody has to say that they paid: the page asks the provider each time it opens, and still shows
// what the platform knows when the provider cannot be asked.
test("each opening asks the provider, and falls back to what the platform knows", async () => {
  for (const search of ["?billing=return&lang=es", "", "?page=billing"]) {
    const { $, calls, openPanel } = page(undefined, { search });
    openPanel();
    assert.deepEqual(calls.map(({ path, body }) => [path, body !== undefined]), [["api/billing/refresh", true]], search);
    calls[0].reject(new Error("fixture failure"));
    await settle();
    assert.deepEqual([calls[1].path, calls[1].body], ["api/billing", undefined]);
    calls[1].resolve({ available: true, price_cents: 5900 });
    await settle();
    assert.equal($("billing-offer").hidden, false);
    assert.notEqual($("billing-state").textContent, wordsIn("es", "billing.error"));
  }
});

test("back from paying, the page follows the payment by itself until it arrives, and the plan with it", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, openPanel } = page(undefined, { search: "?billing=return" });
  const nothing: Billing = { available: true, tiers: [PAID] };
  openPanel();
  calls[0].resolve(nothing);
  await settle();
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.confirming"));
  context.mock.timers.tick(2500);
  calls[1].resolve(nothing);
  await settle();
  context.mock.timers.tick(7500);
  calls[2].resolve(nothing);
  await settle();
  context.mock.timers.tick(2500);
  calls[3].resolve({ ...nothing, paid_until: "2027-01-14T17:00:00Z", payments: [{ amount_cents: 5900, currency: "PEN", status: "approved" }] });
  await settle();
  assert.match($("billing-state").textContent, /^Pagado hasta/);
  assert.deepEqual(calls.map(({ path }) => path), ["api/billing/refresh", "api/billing", "api/billing/refresh", "api/billing", "api/account"]);
  context.mock.timers.tick(60_000);
  await settle();
  assert.equal(calls.length, 5, "a payment that arrived is not looked for again");
});

test("the page asking by itself keeps the plan being chosen and what it said was missing", async () => {
  const { $, calls, openPanel, comeBack } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [PAID, TEST_PLAN] });
  await settle();
  const [card] = $("billing-options").children;
  card.querySelector("input").fire("change");
  $("billing-subscribe").fire("click");
  const again = comeBack();
  calls[1].resolve({ available: true, tiers: [{ ...PAID }, { ...TEST_PLAN }] });
  await again;
  assert.equal($("billing-options").children[0], card);
  assert.equal($("billing-consent-error").textContent, wordsIn("es", "billing.accept"));
  assert.equal($("billing-total-price").textContent, "S/59 cada mes");
});

test("a payment that takes longer than two minutes is left to arrive on its own", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, openPanel } = page(undefined, { search: "?billing=return" });
  openPanel();
  for (let n = 0; n < 24; n++) {
    calls[n].resolve({ available: true, tiers: [PAID] });
    await settle();
    context.mock.timers.tick(n % 2 ? 7500 : 2500);
  }
  await settle();
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.not_yet"));
  assert.equal(calls.length, 24);
});

test("an old checkout cannot redirect or unlock a new family's pending action", async () => {
  const { $, calls, redirects, signIn, signOut, openPanel } = page();
  async function offer() {
    openPanel();
    calls.at(-1)!.resolve({ available: true, price_cents: 5900 });
    await settle();
    assert.equal($("billing-offer").hidden, false);
    $("billing-consent").checked = true;
  }
  await offer();
  $("billing-subscribe").fire("click");
  assert.equal($("billing-cancel").disabled, true);
  signOut();
  assert.equal($("billing-cancel").disabled, false);
  signIn();
  await offer();
  $("billing-subscribe").fire("click");
  const checkouts = calls.filter(({ path }) => path === "api/billing/subscribe");
  assert.equal(checkouts.length, 2);
  checkouts[0].resolve({ checkout_url: "https://sandbox.mercadopago.com.pe/old-fixture" });
  await settle();
  assert.deepEqual(redirects, []);
  assert.equal($("billing-cancel").disabled, true);
  checkouts[1].reject(new Error("fixture failure"));
  await settle();
  assert.equal($("billing-cancel").disabled, false);
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.error"));
});

test("a scheduled read for the same family preserves its own checkout response", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, redirects, comeBack } = page();
  const refreshing = comeBack();
  calls[0].resolve({ available: true, price_cents: 5900 });
  await refreshing;
  $("billing-consent").checked = true;
  $("billing-subscribe").fire("click");
  context.mock.timers.tick(2500);
  assert.deepEqual(calls.map(({ path }) => path), ["api/billing/refresh", "api/billing/subscribe", "api/billing"]);
  calls[2].resolve({ available: true, price_cents: 5900 });
  await settle();
  const checkout = "https://sandbox.mercadopago.com.pe/current-fixture";
  calls[1].resolve({ checkout_url: checkout });
  await settle();
  assert.deepEqual(redirects, [checkout]);
});

// Under the name the platform sends: the page says it in the family's language.
const PAID = { id: "paid", name: "Monthly plan", price_cents: 5900, currency: "PEN", sessions_per_week: 3, minutes_per_month: null };
const HOURS = { id: "hours", name: "Diez horas", price_cents: 2900, currency: "PEN", sessions_per_week: null, minutes_per_month: 600 };

const TEST_PLAN = { ...PAID, id: "prueba-pago", name: "Prueba de pago", price_cents: 500 };

test("two visible plans require a choice, then consent for that price before checkout", async () => {
  const { $, calls, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [PAID, TEST_PLAN] });
  await settle();
  const cards = $("billing-options").children;
  assert.deepEqual(cards.map((card) => [
    card.querySelector(".billing-name").textContent, card.querySelector("b").textContent,
    card.querySelector(".billing-includes").textContent, card.querySelector("input").checked,
  ]), [
    ["Plan mensual", "S/59", "3 sesiones cada 7 días", false],
    ["Prueba de pago", "S/5", "3 sesiones cada 7 días", false],
  ]);
  const consent = $("billing-consent");
  const buy = $("billing-subscribe");
  assert.equal(buy.disabled, true);
  assert.equal($("billing-renewal").hidden, true);
  cards[0].querySelector("input").fire("change");
  consent.checked = true;
  consent.fire("change");
  assert.equal(buy.disabled, false);
  cards[1].querySelector("input").fire("change");
  assert.equal(consent.checked, false);
  assert.equal($("billing-consent-words").textContent, "Autorizo la renovación automática de S/5 cada mes. Puedo cancelarla desde mi cuenta.");
  // Without the authorization nothing is sent: the page says what is missing and goes to it.
  buy.fire("click");
  assert.equal(calls.length, 1);
  assert.equal($("billing-consent-error").textContent, wordsIn("es", "billing.accept"));
  assert.equal(consent.focused, 1);
  consent.checked = true;
  consent.fire("change");
  assert.equal($("billing-consent-error").textContent, "");
  buy.fire("click");
  const checkout = calls.at(-1)!;
  assert.equal(checkout.path, "api/billing/subscribe");
  assert.deepEqual(JSON.parse(JSON.stringify(checkout.body)), { accept_recurring: true, tier_id: "prueba-pago", language: "es" });
});

test("a single plan is selected and refreshed terms require fresh consent", async () => {
  const { $, calls, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [HOURS] });
  await settle();
  const [card] = $("billing-options").children;
  assert.equal(card.querySelector("input").checked, true);
  assert.equal(card.querySelector("b").textContent, "S/29");
  assert.equal(card.querySelector(".billing-includes").textContent, "600 minutos cada 30 días");
  const consent = $("billing-consent");
  consent.checked = true;
  consent.fire("change");
  openPanel();
  calls[1].resolve({ available: true, tiers: [{ ...HOURS, price_cents: 500 }] });
  await settle();
  assert.equal(consent.checked, false);
  assert.match($("billing-consent-words").textContent, /S\/5 cada mes/);
  consent.checked = true;
  consent.fire("change");
  openPanel();
  calls[2].resolve({ available: true, tiers: [{ ...HOURS, price_cents: 500, minutes_per_month: 200 }] });
  await settle();
  assert.equal(consent.checked, false);
});

test("a pre-catalog response uses its quoted price and posts without a tier id", async () => {
  const { $, calls, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, price_cents: 1250 });
  await settle();
  assert.equal($("billing-options").children[0].querySelector("b").textContent, "S/12.5");
  $("billing-consent").checked = true;
  $("billing-consent").fire("change");
  $("billing-subscribe").fire("click");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].body)), { accept_recurring: true, language: "es" });
});

test("a month paid at once needs no renewal's consent, says it is paid once, posts to month and goes to its checkout", async () => {
  const { $, calls, redirects, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [PAID] });
  await settle();
  const consent = $("billing-consent");
  const buy = $("billing-subscribe");
  consent.checked = true;
  consent.fire("change");
  // Choosing the other way takes the renewal's consent back.
  $("billing-way-month").checked = true;
  $("billing-way-month").fire("change");
  assert.equal(consent.checked, false);
  assert.equal($("billing-renewal").hidden, true);
  assert.equal($("billing-total-price").textContent, "S/59, una sola vez");
  assert.equal(buy.disabled, false);
  buy.fire("click");
  const checkout = calls.at(-1)!;
  assert.equal(checkout.path, "api/billing/month");
  assert.deepEqual(JSON.parse(JSON.stringify(checkout.body)), { accept_month: true, tier_id: "paid", language: "es" });
  checkout.resolve({ status: "pending", checkout_url: "https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=1" });
  await settle();
  assert.deepEqual(redirects, ["https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=1"]);
});

test("a month paid at once says until when, and still offers the next one", async () => {
  const { $, calls, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [PAID], paid_until: "2027-01-14T17:00:00Z" });
  await settle();
  assert.equal($("billing-state").textContent,
    wordsIn("es", "billing.paid_until", { date: new Date("2027-01-14T17:00:00Z").toLocaleDateString("es-PE") }));
  assert.equal($("billing-offer").hidden, false);
});

test("beside an offer the page says nothing of a payment to a family that is not back from paying", async () => {
  const { $, calls, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [PAID] });
  await settle();
  assert.equal($("billing-state").textContent, "");
  assert.equal($("billing-history-title").hidden, true);
});

test("a family on the waitlist sees its status and no offer", async () => {
  const waiting = page();
  waiting.openPanel();
  waiting.calls[0].resolve({ available: true, waitlist: true, tiers: [PAID] });
  await settle();
  assert.equal(waiting.$("billing-state").textContent, wordsIn("es", "billing.waitlist"));
  assert.equal(waiting.$("billing-offer").hidden, true);
});

test("a family on a plan the team gives at no cost, or with nothing on sale, is offered nothing to buy", async () => {
  const beta = page({ plan: "granted", tier: { id: "beta", name: "Beta cerrada", price_cents: 0 } });
  beta.openPanel();
  beta.calls[0].resolve({ available: true, tiers: [PAID] });
  await settle();
  assert.equal(beta.$("billing-offer").hidden, true);
  assert.equal(beta.$("billing-state").textContent, "Beta cerrada · Gratis");

  const nothing = page({ plan: "none" });
  nothing.openPanel();
  nothing.calls[0].resolve({ available: true, tiers: [] });
  await settle();
  assert.equal(nothing.$("billing-offer").hidden, true, "the old plan's words would offer what cannot be bought");

  // A grant of a tier with a price is no gift of it: the family may still buy it.
  const paying = page({ plan: "granted", tier: { ...PAID, price_cents: 5900 } });
  paying.openPanel();
  paying.calls[0].resolve({ available: true, tiers: [PAID] });
  await settle();
  assert.equal(paying.$("billing-offer").hidden, false);
});

test("included access, unavailable billing and active agreements do not offer another checkout", async () => {
  for (const [fields, status] of [
    [{ free_access: true }, "free"],
    [{ included_until: "2026-12-29" }, "included"],
    [{ available: false }, "unavailable"],
    ...["creating", "authorized", "paused"].map((status): [Billing, string] => [{ subscription: { status } }, status]),
  ] satisfies [Billing, string][]) {
    const { $, calls, openPanel } = page();
    openPanel();
    calls[0].resolve({ available: true, tiers: [PAID], ...fields });
    await settle();
    assert.equal($("billing-state").textContent, wordsIn("es", "billing." + status));
    assert.equal($("billing-offer").hidden, true);
    assert.equal($("billing-subscribe").disabled, true);
    assert.equal($("billing-cancel").hidden, !("subscription" in fields && fields.subscription));
  }
});

// Regression: #539. Opened from the family app (in-app.js), by its address or
// by the cookie the server keeps for a day, the page shows the plan, its
// payments and its renewal, and nothing to buy on the web (#527). The same
// answer on the web still offers the plan and Mercado Pago.
test("opened from the family app, the panel shows the plan and its payments and offers nothing to buy", async () => {
  const answer = { ...previous, tiers: [PAID] };
  for (const opened of [{ search: "?app=android" }, { search: "", cookie: "other=1; aule_app=ios" }]) {
    const { $, calls, openPanel } = page(undefined, opened);
    openPanel();
    calls[0].resolve(answer);
    await settle();
    assert.equal($("billing-state").textContent, wordsIn("es", "billing.pending_app"));
    assert.doesNotMatch($("billing-state").textContent, /Mercado Pago/);
    assert.equal($("billing-offer").hidden, true);
    assert.deepEqual($("billing-options").children, []);
    assert.equal($("billing-subscribe").disabled, true);
    $("billing-subscribe").fire("click");
    assert.deepEqual(calls.map(({ path }) => path), ["api/billing/refresh"], "no checkout is asked for");
    assert.equal($("billing-cancel").hidden, false);
    assert.equal($("billing-history").children.length, 1);
    assert.equal($("billing-devices").children.length, 1);
  }
  const web = page(undefined, { search: "?app=desktop", cookie: "aule_app=web" });
  web.openPanel();
  web.calls[0].resolve(answer);
  await settle();
  assert.equal(web.$("billing-state").textContent, wordsIn("es", "billing.pending"));
  assert.equal(web.$("billing-offer").hidden, false);
  assert.equal(web.$("billing-options").children.length, 1);
});

// --- The free trial that asks for a card ---
//
// Its days, dates and amounts are the platform's; every one here is made up.

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const dayOf = (at: string, lang = "es") => new Date(at).toLocaleDateString(localeOf(lang), { day: "numeric", month: "long" });
const sent = (call: Call) => JSON.parse(JSON.stringify(call.body)) as unknown;
/** What a platform with the card's trial answers to a family with nothing bought. */
const OFFER: Billing = { available: true, tiers: [PAID], subscription: null, payments: [], paid_until: null, trial_days: 7, refund_until: null, refund_pending: false };

test("before leaving a card the page says nothing today, how much and when, that it repeats and that cancelling before is free, and authorizes that", async () => {
  for (const [lang, says, consents, starts] of [
    ["es", (day: string) => `Hoy pagas S/ 0. El ${day} se cobran S/ 59, y luego S/ 59 cada mes. Si cancelas antes, no pagas nada.`,
      (day: string) => `Autorizo que se cobren S/ 59 el ${day}, y luego S/ 59 cada mes. Si cancelo antes, no pago nada.`, "Empezar 7 días gratis"],
    ["en", (day: string) => `Today you pay S/ 0. On ${day} S/ 59 is charged, and then S/ 59 every month. If you cancel before, you pay nothing.`,
      (day: string) => `I authorize a charge of S/ 59 on ${day}, and then S/ 59 every month. If I cancel before, I pay nothing.`, "Start 7 free days"],
  ] as const) {
    const { $, calls, redirects, openPanel } = page({ plan: "diagnosis", free_diagnosis: true, card_trial_days: 7 }, { lang });
    openPanel();
    calls[0].resolve(OFFER);
    await settle();
    const day = dayOf(inDays(7), lang);
    assert.equal($("billing-trial").hidden, false);
    assert.equal($("billing-trial").textContent, says(day));
    assert.equal($("billing-consent-words").textContent, consents(day));
    assert.equal($("billing-renewal").hidden, false);
    assert.equal($("billing-total").hidden, true, "a total of the month's price would deny that nothing is paid today");
    const buy = $("billing-subscribe");
    assert.equal(buy.textContent, starts);
    // Nothing is sent without the authorization, which is asked for as it always was.
    buy.fire("click");
    assert.equal(calls.length, 1);
    assert.equal($("billing-consent-error").textContent, wordsIn(lang, "billing.accept"));
    $("billing-consent").checked = true;
    $("billing-consent").fire("change");
    buy.fire("click");
    assert.equal(calls[1].path, "api/billing/subscribe");
    assert.deepEqual(sent(calls[1]), { accept_recurring: true, tier_id: "paid", trial_days: 7, language: lang });
    calls[1].resolve({ checkout_url: "https://www.mercadopago.com.pe/subscriptions/checkout?preapproval_id=1" });
    await settle();
    assert.equal(redirects.length, 1);
  }
});

test("a month paid at once says it is paid today and until when it can be given back, and sends the days shown", async () => {
  for (const [lang, says, total] of [
    ["es", "Hoy pagas S/ 59, una sola vez. Si cancelas antes de 7 días, te devolvemos todo tu dinero.", "S/59, una sola vez"],
    ["en", "Today you pay S/ 59, once. If you cancel before 7 days are up, we give all your money back.", "S/59, once"],
  ] as const) {
    const { $, calls, openPanel } = page(undefined, { lang });
    openPanel();
    calls[0].resolve(OFFER);
    await settle();
    $("billing-way-month").checked = true;
    $("billing-way-month").fire("change");
    assert.equal($("billing-trial").textContent, says);
    assert.equal($("billing-renewal").hidden, true);
    assert.equal($("billing-total").hidden, false);
    assert.equal($("billing-total-price").textContent, total);
    assert.equal($("billing-subscribe").textContent, wordsIn(lang, "billing.subscribe"));
    $("billing-subscribe").fire("click");
    assert.equal(calls[1].path, "api/billing/month");
    assert.deepEqual(sent(calls[1]), { accept_month: true, tier_id: "paid", trial_days: 7, language: lang });
  }
});

test("the free days are said as many as they come, and other days than the ones authorized are authorized again", async () => {
  const { $, calls, openPanel } = page();
  openPanel();
  calls[0].resolve({ ...OFFER, trial_days: 1 });
  await settle();
  assert.equal($("billing-subscribe").textContent, "Empezar 1 día gratis");
  assert.ok($("billing-trial").textContent.includes(`El ${dayOf(inDays(1))} se cobran`));
  const consent = $("billing-consent");
  consent.checked = true;
  consent.fire("change");
  openPanel();
  calls[1].resolve({ ...OFFER, trial_days: 1 });
  await settle();
  assert.equal(consent.checked, true, "the same offer keeps what was authorized");
  openPanel();
  calls[2].resolve({ ...OFFER, trial_days: 14 });
  await settle();
  assert.equal(consent.checked, false);
  assert.equal($("billing-subscribe").textContent, "Empezar 14 días gratis");
  // With none to have, the offer is the one there always was.
  openPanel();
  calls[3].resolve({ ...OFFER, trial_days: null });
  await settle();
  assert.equal($("billing-trial").hidden, true);
  assert.equal($("billing-subscribe").textContent, "Continuar a Mercado Pago");
});

test("a purchase refused because the free days changed says so and draws the new offer, to be authorized again", async () => {
  for (const [shown, now, way] of [[7, null, "card"], [null, 7, "card"], [7, 14, "month"]] as const) {
    const { $, calls, redirects, openPanel } = page();
    openPanel();
    calls[0].resolve({ ...OFFER, trial_days: shown });
    await settle();
    if (way === "month") {
      $("billing-way-month").checked = true;
      $("billing-way-month").fire("change");
    } else {
      $("billing-consent").checked = true;
      $("billing-consent").fire("change");
    }
    $("billing-subscribe").fire("click");
    calls[1].reject(new Error("payment_unavailable"));
    await settle();
    assert.equal(calls[2].path, "api/billing", "what is offered now is read");
    calls[2].resolve({ ...OFFER, trial_days: now });
    await settle();
    assert.equal($("billing-state").textContent, "La oferta cambió mientras veías esta página. Mira cómo queda ahora antes de continuar.");
    assert.equal($("billing-consent").checked, false);
    assert.equal($("billing-subscribe").disabled, false);
    assert.equal($("billing-trial").hidden, now === null);
    if (now) assert.match($("billing-trial").textContent, way === "card" ? /^Hoy pagas S\/ 0\./ : /antes de 14 días/);
    assert.equal(calls.length, 3, "nothing is bought by itself");
    assert.deepEqual(redirects, []);
  }
});

test("a purchase that fails with the same offer, or whose offer cannot be read again, is the error it always was", async () => {
  for (const again of [OFFER, null]) {
    const { $, calls, openPanel } = page();
    openPanel();
    calls[0].resolve(OFFER);
    await settle();
    $("billing-consent").checked = true;
    $("billing-consent").fire("change");
    $("billing-subscribe").fire("click");
    calls[1].reject(new Error("payment_unavailable"));
    await settle();
    if (again) calls[2].resolve(again); else calls[2].reject(new Error("failed"));
    await settle();
    assert.equal($("billing-state").textContent, wordsIn("es", "billing.error"));
    assert.equal($("billing-subscribe").disabled, false);
    assert.equal($("billing-consent").checked, true, "the same offer is still authorized");
  }
});

/** A family in its card's free days, and what billing says of it. */
const freeDays = (fields: Partial<Plan> = {}): Plan => ({
  plan: "card_trial", ends_at: inDays(5), used: 1, allowed: null, left: null, free_diagnosis: false, card_trial_days: null, renews: true, tier: { price_cents: 5900 }, ...fields,
});
const AUTHORIZED: Billing = { ...OFFER, trial_days: null, subscription: { status: "authorized", amount_cents: 5900, trial_days: 7, cancelled_at: null } };
const CANCELLED: Billing = { ...AUTHORIZED, subscription: { status: "cancelled", amount_cents: 5900, trial_days: 7, cancelled_at: "2026-12-30T12:00:00Z" } };

test("in the free days the page says the charge's date and amount and cancels in one press and its confirmation, and says it did", async () => {
  for (const [lang, charge, confirms, cancelled] of [
    ["es", (day: string) => `Tus días gratis duran hasta el ${day}. Ese día se cobran S/ 59, y luego S/ 59 cada mes. Si cancelas antes, no pagas nada.`,
      (day: string) => `¿Cancelar la renovación? No se te cobrará nada y puedes usar Aule hasta el ${day}.`,
      (day: string) => `Cancelaste la renovación: no se te cobrará nada. Puedes usar Aule hasta el ${day}.`],
    ["en", (day: string) => `Your free days last until ${day}. That day S/ 59 is charged, and then S/ 59 every month. If you cancel before, you pay nothing.`,
      (day: string) => `Cancel the renewal? Nothing will be charged and you can use Aule until ${day}.`,
      (day: string) => `You cancelled the renewal: nothing will be charged. You can use Aule until ${day}.`],
  ] as const) {
    // The account may not be read again after cancelling: the page says the same.
    for (const read of [true, false]) {
      const plan = freeDays();
      const day = dayOf(plan.ends_at!, lang);
      const { $, calls, asked, openPanel } = page(plan, { lang });
      openPanel();
      calls[0].resolve(AUTHORIZED);
      await settle();
      assert.equal($("billing-state").textContent, charge(day));
      assert.equal($("billing-offer").hidden, true);
      assert.equal($("billing-refund").hidden, true);
      assert.equal($("billing-cancel").hidden, false);
      assert.equal(calls.length, 1, "the plan already says it");
      $("billing-cancel").fire("click");
      assert.deepEqual(asked, [confirms(day)]);
      assert.equal(calls[1].path, "api/billing/cancel");
      calls[1].resolve({});
      await settle();
      calls[2].resolve(CANCELLED);
      await settle();
      assert.equal(calls[3].path, "api/account", "no payment says that the plan no longer renews");
      if (read) calls[3].resolve({ signed_in: true, plan: { ...plan, renews: false } }); else calls[3].reject(new Error("failed"));
      await settle();
      assert.equal($("billing-state").textContent, cancelled(day));
      assert.equal($("billing-cancel").hidden, true);
      assert.equal(calls.length, 4);
    }
  }
});

test("cancelling is confirmed before anything is sent, and once the free days are over it no longer says that nothing is charged", async () => {
  const refuses = page(freeDays(), { agrees: false });
  refuses.openPanel();
  refuses.calls[0].resolve(AUTHORIZED);
  await settle();
  refuses.$("billing-cancel").fire("click");
  assert.equal(refuses.asked.length, 1);
  assert.equal(refuses.calls.length, 1);

  const late = page(freeDays({ ends_at: inDays(-0.1) }));
  late.openPanel();
  late.calls[0].resolve(AUTHORIZED);
  await settle();
  assert.match(late.$("billing-state").textContent, /^Tus días gratis terminaron el .* Estamos confirmando el cobro de S\/ 59\.$/);
  late.$("billing-cancel").fire("click");
  assert.deepEqual(late.asked, [wordsIn("es", "billing.confirm_cancel")]);
});

test("sessions used up do not hide the charge that comes, and back from leaving the card the plan is read before it is said", async () => {
  const plan = freeDays({ allowed: 3, left: 0 });
  const capped = page(plan);
  capped.openPanel();
  capped.calls[0].resolve(AUTHORIZED);
  await settle();
  assert.match(capped.$("billing-state").textContent, /Ese día se cobran S\/ 59/);

  const back = page({ plan: "diagnosis", free_diagnosis: true, card_trial_days: 7, renews: false }, { search: "?billing=return" });
  back.openPanel();
  back.calls[0].resolve({ ...OFFER, subscription: { status: "pending", amount_cents: 5900, trial_days: 7 } });
  await settle();
  assert.equal(back.$("billing-state").textContent, "Tus días gratis empiezan cuando Mercado Pago confirme tu tarjeta.");
  const again = back.comeBack();
  back.calls[1].resolve(AUTHORIZED);
  await settle();
  assert.equal(back.calls[2].path, "api/account");
  back.calls[2].resolve({ signed_in: true, plan: freeDays() });
  await again;
  assert.match(back.$("billing-state").textContent, /^Tus días gratis duran hasta el/);
  assert.equal(back.$("billing-offer").hidden, true);
  assert.equal(back.calls.length, 3);
});

test("a card that could not be charged yet is said as that, not as a trial that ended, and can still be cancelled", async () => {
  const plan: Plan = { plan: "none", allowed: 0, left: 0, free_diagnosis: true, card_trial_days: null, renews: true, tier: { price_cents: 5900 } };
  for (const [lang, says] of [
    ["es", "Todavía no pudimos cobrar tu tarjeta. Las sesiones esperan hasta que se haga el cobro."],
    ["en", "We could not charge your card yet. Sessions wait until the charge goes through."],
  ] as const) {
    const { $, calls, openPanel } = page(plan, { lang });
    openPanel();
    calls[0].resolve(AUTHORIZED);
    await settle();
    assert.equal($("billing-state").textContent, says);
    assert.equal($("billing-cancel").hidden, false);
    assert.equal($("billing-offer").hidden, true);
  }
});

const MONTH: Billing = { ...OFFER, trial_days: null, paid_until: inDays(28), refund_until: inDays(5), payments: [{ amount_cents: 5900, currency: "PEN", status: "approved" }] };

test("a month paid at once is given back in its days: confirmed, asked for, on its way and then returned", async () => {
  for (const [lang, until, confirms, coming, done] of [
    ["es", (at: string) => ` Si cancelas hasta el ${at}, te devolvemos todo tu dinero.`, "¿Cancelar el mes que pagaste? Te devolvemos todo tu dinero y el mes termina.",
      "Ya recibimos tu pedido. Tu dinero está en camino.", "Te devolvimos tu dinero."],
    ["en", (at: string) => ` If you cancel by ${at}, we give all your money back.`, "Cancel the month you paid for? We give all your money back and the month ends.",
      "We have your request. Your money is on its way.", "We gave your money back."],
  ] as const) {
    // The tab is still at the address it came back from paying with.
    const { $, calls, asked, openPanel, comeBack } = page({ plan: "paid", ends_at: MONTH.paid_until, allowed: null }, { lang, search: "?billing=return" });
    openPanel();
    calls[0].resolve(MONTH);
    await settle();
    const at = new Date(MONTH.refund_until!).toLocaleString(localeOf(lang), { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
    assert.ok($("billing-state").textContent.endsWith(until(at)), $("billing-state").textContent);
    assert.equal($("billing-refund").hidden, false);
    assert.equal($("billing-cancel").hidden, true);
    $("billing-refund").fire("click");
    assert.deepEqual(asked, [confirms]);
    assert.equal(calls[1].path, "api/billing/refund");
    assert.equal($("billing-refund").disabled, true);
    const pending = { ...MONTH, refund_until: null, refund_pending: true };
    calls[1].resolve(pending);
    await settle();
    calls[2].resolve(pending);
    await settle();
    assert.equal($("billing-state").textContent, coming);
    assert.equal($("billing-refund").hidden, true);
    assert.equal(calls.length, 3);
    const again = comeBack();
    calls[3].resolve({ ...MONTH, paid_until: null, refund_until: null, payments: [{ ...MONTH.payments![0], status: "refunded" }] });
    await again;
    assert.equal($("billing-state").textContent, done);
    assert.equal($("billing-refund").hidden, true);
    assert.equal($("billing-offer").hidden, false);
    assert.equal(calls[4].path, "api/account", "the month ended with its money");
  }
});

test("no refund is offered once its days are over, asked for or not said, and none is asked for without the family's yes", async () => {
  for (const fields of [{ refund_until: inDays(-1) }, { refund_until: null }, { refund_until: undefined }, { refund_pending: true }, { available: false }]) {
    const { $, calls, openPanel } = page({ plan: "paid", ends_at: MONTH.paid_until, allowed: null });
    openPanel();
    calls[0].resolve({ ...MONTH, ...fields });
    await settle();
    assert.equal($("billing-refund").hidden, true, JSON.stringify(fields));
    assert.doesNotMatch($("billing-state").textContent, /Si cancelas/);
  }
  const { $, calls, openPanel } = page({ plan: "paid", ends_at: MONTH.paid_until, allowed: null }, { agrees: false });
  openPanel();
  calls[0].resolve(MONTH);
  await settle();
  $("billing-refund").fire("click");
  assert.equal(calls.length, 1);
  // A request the platform refuses is the error of any other action.
  const late = page({ plan: "paid", ends_at: MONTH.paid_until, allowed: null });
  late.openPanel();
  late.calls[0].resolve(MONTH);
  await settle();
  late.$("billing-refund").fire("click");
  late.calls[1].reject(new Error("payment_unavailable"));
  await settle();
  assert.equal(late.$("billing-state").textContent, wordsIn("es", "billing.error"));
  assert.equal(late.calls.length, 2);
});

test("inside the family app the card's trial sells nothing, and what was bought can be cancelled and given back", async () => {
  const sold = /S\/|tarjeta|\bcard\b|Mercado Pago|Pagos|Billing/;
  for (const lang of ["es", "en"]) {
    for (const [plan, billing, button] of [
      [{ plan: "diagnosis", free_diagnosis: true, card_trial_days: 7 }, OFFER, null],
      [{ plan: "diagnosis", free_diagnosis: true, card_trial_days: 7 }, { ...OFFER, subscription: { status: "pending", trial_days: 7 } }, "billing-cancel"],
      [freeDays(), AUTHORIZED, "billing-cancel"],
      [freeDays({ renews: false }), CANCELLED, null],
      [{ plan: "none", free_diagnosis: true, renews: true, tier: { price_cents: 5900 } }, AUTHORIZED, "billing-cancel"],
      [{ plan: "paid", ends_at: MONTH.paid_until }, MONTH, "billing-refund"],
    ] satisfies [Plan, Billing, string | null][]) {
      const { $, calls, openPanel } = page(plan, { search: "?app=ios", lang });
      openPanel();
      calls[0].resolve(billing);
      await settle();
      const said = `${lang} ${plan.plan} ${billing.subscription?.status}`;
      assert.doesNotMatch($("billing-state").textContent, sold, said);
      assert.equal($("billing-offer").hidden, true, said);
      assert.equal($("billing-trial").textContent, "", said);
      $("billing-subscribe").fire("click");
      assert.equal(calls.length, 1, said);
      for (const id of ["billing-cancel", "billing-refund"]) assert.equal($(id).hidden, id !== button, `${said} ${id}`);
    }
  }
});

test("a platform that sends none of the card trial's fields gets the page it always had, and the same requests", async () => {
  for (const [lang, total, consents, once, go, active, confirms, cancelled] of [
    ["es", "S/59 cada mes", "Autorizo la renovación automática de S/59 cada mes. Puedo cancelarla desde mi cuenta.", "S/59, una sola vez", "Continuar a Mercado Pago",
      "Renovación mensual autorizada · S/59 al mes", "¿Cancelar la renovación mensual? Conservas el acceso por el tiempo ya pagado.", "Renovación cancelada. Conservas el tiempo pagado."],
    ["en", "S/59 every month", "I authorize automatic renewal at S/59 every month. I can cancel from my account.", "S/59, once", "Continue to Mercado Pago",
      "Monthly renewal authorized · S/59 per month", "Cancel monthly renewal? You keep access for the time already paid for.", "Renewal cancelled. You keep the time paid for."],
  ] as const) {
    const offer: Billing = { available: true, tiers: [PAID] };
    const buying = page({ plan: "trial", allowed: 4, left: 0, ends_at: "2027-01-03T12:00:00Z" }, { lang });
    const { $ } = buying;
    buying.openPanel();
    buying.calls[0].resolve(offer);
    await settle();
    const nothingNew = () => {
      assert.deepEqual([$("billing-trial").hidden, $("billing-trial").textContent, $("billing-refund").hidden], [true, "", true]);
      assert.equal($("billing-subscribe").textContent, go);
      assert.equal($("billing-total").hidden, false);
    };
    nothingNew();
    assert.equal($("billing-state").textContent, "");
    assert.equal($("billing-total-price").textContent, total);
    assert.equal($("billing-consent-words").textContent, consents);
    $("billing-consent").checked = true;
    $("billing-consent").fire("change");
    $("billing-subscribe").fire("click");
    assert.deepEqual(sent(buying.calls[1]), { accept_recurring: true, tier_id: "paid", language: lang });
    // A purchase it refuses is an error, and nothing else is read.
    buying.calls[1].reject(new Error("payment_unavailable"));
    await settle();
    assert.equal($("billing-state").textContent, wordsIn(lang, "billing.error"));
    assert.equal(buying.calls.length, 2);
    $("billing-way-month").checked = true;
    $("billing-way-month").fire("change");
    nothingNew();
    assert.equal($("billing-total-price").textContent, once);
    $("billing-subscribe").fire("click");
    assert.deepEqual(sent(buying.calls[2]), { accept_month: true, tier_id: "paid", language: lang });

    const paying = page({ plan: "paid", allowed: 3, left: 2, ends_at: "2027-01-14T17:00:00Z" }, { lang });
    paying.openPanel();
    paying.calls[0].resolve({ ...offer, subscription: { status: "authorized", amount_cents: 5900 }, payments: [{ amount_cents: 5900, currency: "PEN", status: "approved" }] });
    await settle();
    assert.equal(paying.$("billing-state").textContent, active);
    paying.$("billing-cancel").fire("click");
    assert.deepEqual(paying.asked, [confirms]);
    paying.calls[1].resolve({});
    await settle();
    paying.calls[2].resolve({ ...offer, subscription: { status: "cancelled", amount_cents: 5900, cancelled_at: "2026-12-30T12:00:00Z" }, payments: [{ amount_cents: 5900, currency: "PEN", status: "approved" }] });
    await settle();
    assert.equal(paying.$("billing-state").textContent, cancelled);
    assert.equal(paying.$("billing-refund").hidden, true);
    assert.deepEqual(paying.calls.map(({ path }) => path), ["api/billing/refresh", "api/billing/cancel", "api/billing"]);

    // Money the team gave back by hand is in the list of payments, as before, and nowhere else.
    const returned = page({ plan: "none", allowed: 0, left: 0 }, { lang });
    returned.openPanel();
    returned.calls[0].resolve({ ...offer, payments: [{ amount_cents: 5900, currency: "PEN", status: "refunded" }] });
    await settle();
    assert.equal(returned.$("billing-state").textContent, "");
    assert.equal(returned.$("billing-history").children.length, 1);
  }
});
