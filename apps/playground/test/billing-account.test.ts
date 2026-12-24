// Run the billing page's handlers against delayed responses in one shared
// tab. Every account, device and payment here is a local fixture.
import assert from "node:assert/strict";
import { pageScript } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { Account, Plan } from "../web/src/account.ts";
import type { Billing } from "../web/src/api.ts";
import { wordsIn } from "../web/src/i18n.ts";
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
type Reply = Billing | { checkout_url: string; status?: string };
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

function page(plan?: Plan, { search = "", cookie = "" } = {}) {
  const fields = new Map<string, ReturnType<typeof element>>();
  const $ = (id: string) => {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id)!;
  };
  const buttons = ["billing-subscribe", "billing-cancel"].map($);
  Object.assign($("billing-card"), { content: { firstElementChild: { cloneNode(): Card {
    const parts = new Map<string, ReturnType<typeof element>>();
    return { querySelector(selector: string) {
      if (!parts.has(selector)) parts.set(selector, element());
      return parts.get(selector)!;
    } };
  } } } });
  Object.assign($("billing-panel"), { querySelectorAll: () => buttons });
  $("billing-offer").hidden = $("billing-cancel").hidden = true;
  const calls: Call[] = [];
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
    onLanguage() {}, language: () => "es", locale: () => "es-PE", t: (key: string, values?: Parameters<typeof wordsIn>[2]) => wordsIn("es", key, values), planLine, planName, tierWords,
    openedFromApp: () => appFrom(location.search, document.cookie),
    call(path: string, body?: unknown) {
      const response = Promise.withResolvers<Reply>();
      calls.push({ path, body, ...response });
      return response.promise;
    },
    document,
    window: { confirm: () => true, location: { assign: (url: string) => redirects.push(url) } },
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
  return { $, calls, redirects, signIn, signOut, openPanel, leavePage, comeBack };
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
