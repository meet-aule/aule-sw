// Run the page's billing handlers against delayed responses in one shared
// tab. Every account, device and payment here is a local fixture.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { wordsIn } from "../public/i18n.js";
import { tierWords } from "../public/steps.js";

const source = (await readFile(new URL("../public/billing.js", import.meta.url), "utf8"))
  .replace(/^import .*;\n/gm, "").replace(/^export /gm, "");

function element() {
  const handlers = new Map();
  return {
    children: [], disabled: false, textContent: "",
    addEventListener(name, handler) { handlers.set(name, handler); },
    fire(name) { return handlers.get(name)(); },
    replaceChildren(...items) { this.children = items; },
  };
}

function page(plan) {
  const fields = new Map();
  const $ = (id) => {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id);
  };
  const buttons = ["billing-subscribe", "billing-month", "billing-refresh", "billing-cancel"].map($);
  $("home-menu").classList = { toggle() {} };
  $("billing-card").content = { firstElementChild: { cloneNode() {
    const parts = new Map();
    return { querySelector(selector) {
      if (!parts.has(selector)) parts.set(selector, element());
      return parts.get(selector);
    } };
  } } };
  const panel = $("billing-panel");
  panel.querySelectorAll = () => buttons;
  panel.querySelector = () => ({ focus() {} });
  $("billing-offer").hidden = $("billing-cancel").hidden = true;
  const calls = [];
  let account = { signed_in: true, name: "First fixture", plan };
  let accountChanged;
  const redirects = [];
  const showBilling = runInNewContext(source + "\nshowBilling", {
    $, current: () => "home", getAccount: () => account, onAccount: (watch) => { accountChanged = watch; },
    onLanguage() {}, language: () => "es", locale: () => "es-PE", t: (key, values) => wordsIn("es", key, values), tierWords,
    call(path, body) {
      const response = Promise.withResolvers();
      calls.push({ path, body, ...response });
      return response.promise;
    },
    document: { createElement: element },
    window: { confirm: () => true, location: { assign: (url) => redirects.push(url) } },
    setTimeout, clearTimeout, queueMicrotask, URL, URLSearchParams, location: { search: "?billing=return" },
  });
  function signOut() { account = { signed_in: false }; accountChanged(account); }
  function signIn() { account = { signed_in: true, name: "Second fixture" }; accountChanged(account); }
  function openPanel() { panel.open = true; panel.fire("toggle"); }
  return { $, calls, redirects, showBilling, signIn, signOut, openPanel };
}

const previous = {
  available: true, price_cents: 5900, subscription: { status: "pending" },
  payments: [{ amount_cents: 5900, currency: "PEN", status: "approved" }],
  devices: [{ activated_at: "2026-01-01" }],
};
// Finish the async billing handlers, including continuations across the VM.
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a new family sees no old billing while its read is pending, even after a late refresh", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, signIn, signOut, openPanel } = page();
  openPanel();
  calls[0].resolve(previous);
  await settle();
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.pending"));
  assert.equal($("billing-offer").hidden, false);
  assert.equal($("billing-cancel").hidden, false);
  assert.equal($("billing-history").children.length, 1);
  assert.equal($("billing-devices").children.length, 1);
  $("billing-consent").checked = true;
  const refreshing = $("billing-refresh").fire("click");
  signOut();
  assert.equal($("billing-panel").open, false);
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
  assert.deepEqual(calls.map(({ path }) => path), ["api/billing", "api/billing/refresh", "api/billing"]);
  calls[2].resolve({ available: false });
  await settle();
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.unavailable"));
});

test("sign-out cancels an already scheduled reread and a queued payment return", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, signIn, signOut, showBilling } = page();
  const refreshing = $("billing-refresh").fire("click");
  calls[0].resolve(previous);
  await refreshing;
  let reopened = false;
  showBilling(() => { reopened = true; });
  signOut();
  signIn();
  await settle();
  context.mock.timers.tick(3000);
  assert.equal(reopened, false);
  assert.equal(calls.length, 1);
});

test("an old checkout cannot redirect or unlock a new family's pending action", async () => {
  const { $, calls, redirects, signIn, signOut, openPanel } = page();
  async function offer() {
    openPanel();
    calls.at(-1).resolve({ available: true, price_cents: 5900 });
    await settle();
    assert.equal($("billing-offer").hidden, false);
    $("billing-consent").checked = true;
  }
  await offer();
  $("billing-subscribe").fire("click");
  assert.equal($("billing-refresh").disabled, true);
  signOut();
  assert.equal($("billing-refresh").disabled, false);
  signIn();
  await offer();
  $("billing-subscribe").fire("click");
  const checkouts = calls.filter(({ path }) => path === "api/billing/subscribe");
  assert.equal(checkouts.length, 2);
  checkouts[0].resolve({ checkout_url: "https://sandbox.mercadopago.com.pe/old-fixture" });
  await settle();
  assert.deepEqual(redirects, []);
  assert.equal($("billing-refresh").disabled, true);
  checkouts[1].reject(new Error("fixture failure"));
  await settle();
  assert.equal($("billing-refresh").disabled, false);
  assert.equal($("billing-state").textContent, wordsIn("es", "billing.error"));
});

test("a scheduled read for the same family preserves its own checkout response", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, redirects } = page();
  const refreshing = $("billing-refresh").fire("click");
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

const PAID = { id: "paid", name: "Plan mensual", price_cents: 5900, currency: "PEN", sessions_per_week: 3, minutes_per_month: null };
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
  assert.equal(buy.disabled, true);
  assert.equal($("billing-consent-words").textContent, "Autorizo la renovación automática de S/5 cada mes. Puedo cancelarla desde mi cuenta.");
  buy.fire("click");
  assert.equal(calls.length, 1);
  consent.checked = true;
  consent.fire("change");
  buy.fire("click");
  const checkout = calls.at(-1);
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
  assert.equal($("billing-subscribe").disabled, true);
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
    ...["creating", "authorized", "paused"].map((status) => [{ subscription: { status } }, status]),
  ]) {
    const { $, calls, openPanel } = page();
    openPanel();
    calls[0].resolve({ available: true, tiers: [PAID], ...fields });
    await settle();
    assert.equal($("billing-state").textContent, wordsIn("es", "billing." + status));
    assert.equal($("billing-offer").hidden, true);
    assert.equal($("billing-subscribe").disabled, true);
    assert.equal($("billing-cancel").hidden, !fields.subscription);
  }
});

test("one month is paid without renewal consent, for the plan chosen, and goes to its checkout", async () => {
  const { $, calls, redirects, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [PAID, HOURS] });
  await settle();
  const month = $("billing-month");
  assert.equal(month.disabled, true, "a plan is chosen first");
  $("billing-options").children[1].querySelector("input").fire("change");
  assert.equal($("billing-consent").checked, false);
  assert.equal($("billing-subscribe").disabled, true);
  assert.equal(month.disabled, false);
  month.fire("click");
  const checkout = calls.at(-1);
  assert.equal(checkout.path, "api/billing/month");
  assert.deepEqual(JSON.parse(JSON.stringify(checkout.body)), { tier_id: "hours", language: "es" });
  const url = "https://sandbox.mercadopago.com.pe/month-fixture";
  checkout.resolve({ kind: "month", status: "pending", checkout_url: url });
  await settle();
  assert.deepEqual(redirects, [url]);
});

test("a month waiting for payment, and a month paid, are said without a subscription", async () => {
  const waiting = page();
  waiting.openPanel();
  waiting.calls[0].resolve({ available: true, tiers: [PAID], month: { status: "pending", checkout_url: "https://sandbox.mercadopago.com.pe/month-fixture" } });
  await settle();
  assert.equal(waiting.$("billing-state").textContent, wordsIn("es", "billing.month_pending"));
  assert.equal(waiting.$("billing-offer").hidden, false, "asking again resumes the same month");

  const paid = page({ plan: "paid", tier: PAID });
  paid.openPanel();
  paid.calls[0].resolve({ available: true, tiers: [PAID], month: { status: "approved" } });
  await settle();
  assert.equal(paid.$("billing-state").textContent, wordsIn("es", "billing.month_paid"));
  assert.equal(paid.$("billing-offer").hidden, false, "another month or a subscription can follow");
  assert.equal(paid.$("billing-cancel").hidden, true, "there is no renewal to cancel");
});
