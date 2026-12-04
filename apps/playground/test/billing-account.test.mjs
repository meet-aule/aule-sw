// Run the page's billing handlers against delayed responses in one shared
// tab. Every account, device and payment here is a local fixture.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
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
  const buttons = ["billing-subscribe", "billing-refresh", "billing-cancel"].map($);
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
    onLanguage() {}, language: () => "es", locale: () => "es-PE", t: (key) => key, tierWords,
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
  available: true, subscription: { status: "pending" },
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
  assert.equal($("billing-state").textContent, "billing.pending");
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
  assert.equal($("billing-state").textContent, "billing.unavailable");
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
    calls.at(-1).resolve({ available: true });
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
  assert.equal($("billing-state").textContent, "billing.error");
});

test("a scheduled read for the same family preserves its own checkout response", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { $, calls, redirects } = page();
  const refreshing = $("billing-refresh").fire("click");
  calls[0].resolve({ available: true });
  await refreshing;
  $("billing-consent").checked = true;
  $("billing-subscribe").fire("click");
  context.mock.timers.tick(2500);
  assert.deepEqual(calls.map(({ path }) => path), ["api/billing/refresh", "api/billing/subscribe", "api/billing"]);
  calls[2].resolve({ available: true });
  await settle();
  const checkout = "https://sandbox.mercadopago.com.pe/current-fixture";
  calls[1].resolve({ checkout_url: checkout });
  await settle();
  assert.deepEqual(redirects, [checkout]);
});

const PAID = { id: "paid", name: "Plan mensual", price_cents: 5900, currency: "PEN", sessions_per_week: 3, minutes_per_month: null };
const HOURS = { id: "hours", name: "Diez horas", price_cents: 2900, currency: "PEN", sessions_per_week: null, minutes_per_month: 600 };

test("with more than one plan on sale the family picks one, sees what each includes, and agrees to the one it buys", async () => {
  const { $, calls, openPanel } = page();
  openPanel();
  calls[0].resolve({ available: true, tiers: [PAID, HOURS] });
  await settle();
  assert.equal($("billing-tier-label").hidden, false);
  assert.deepEqual(
    $("billing-tier").children.map((option) => [option.value, option.textContent]),
    [
      ["paid", "Plan mensual · S/59 al mes · 3 sesiones cada 7 días"],
      ["hours", "Diez horas · S/29 al mes · 600 minutos cada 30 días"],
    ],
  );
  assert.equal($("billing-offer-words").hidden, true, "the one plan's words would name the wrong price");
  assert.equal($("billing-consent-tier").textContent, "Autorizo la renovación automática de S/59 cada mes. Puedo cancelarla desde mi cuenta.");
  // Agreeing to one price is not agreeing to another: another tier unticks the box.
  $("billing-consent").checked = true;
  $("billing-tier").value = "hours";
  $("billing-tier").fire("change");
  assert.equal($("billing-consent").checked, false);
  assert.equal($("billing-offer-tier").textContent, "S/29 al mes · 600 minutos cada 30 días.");
  assert.equal($("billing-consent-tier").textContent, "Autorizo la renovación automática de S/29 cada mes. Puedo cancelarla desde mi cuenta.");
  $("billing-consent").checked = true;
  $("billing-subscribe").fire("click");
  const checkout = calls.find(({ path }) => path === "api/billing/subscribe");
  // The body was made in the page's own realm: compared as the JSON it is sent as.
  assert.deepEqual(JSON.parse(JSON.stringify(checkout.body)), { accept_recurring: true, tier_id: "hours", language: "es" });
});

test("the one plan on sale is named as it is: the old plan word for word, another at its own price and minutes", async () => {
  const one = page();
  one.openPanel();
  one.calls[0].resolve({ available: true, tiers: [PAID] });
  await settle();
  assert.equal(one.$("billing-tier-label").hidden, true);
  assert.equal(one.$("billing-offer-tier").textContent, "S/59 al mes · 3 sesiones cada 7 días.");
  assert.equal(one.$("billing-consent-tier").textContent, "Autorizo la renovación automática de S/59 cada mes. Puedo cancelarla desde mi cuenta.");
  one.$("billing-consent").checked = true;
  one.$("billing-subscribe").fire("click");
  assert.equal(one.calls.find(({ path }) => path === "api/billing/subscribe").body.tier_id, "paid");

  const other = page();
  other.openPanel();
  other.calls[0].resolve({ available: true, tiers: [{ ...HOURS, id: "only", price_cents: 6900 }] });
  await settle();
  assert.equal(other.$("billing-offer-words").hidden, true);
  assert.equal(other.$("billing-consent-words").hidden, true);
  assert.equal(other.$("billing-offer-tier").textContent, "S/69 al mes · 600 minutos cada 30 días.");
  assert.equal(other.$("billing-consent-tier").textContent, "Autorizo la renovación automática de S/69 cada mes. Puedo cancelarla desde mi cuenta.");
  assert.doesNotMatch(other.$("billing-offer-tier").textContent + other.$("billing-consent-tier").textContent, /S\/59|3 sesiones/);

  const waiting = page();
  waiting.openPanel();
  waiting.calls[0].resolve({ available: true, waitlist: true, tiers: [PAID] });
  await settle();
  assert.equal(waiting.$("billing-state").textContent, "billing.waitlist");
  assert.equal(waiting.$("billing-offer").hidden, true);
});

test("a family on a plan the team gives at no cost, or with nothing on sale, is offered nothing to buy", async () => {
  const beta = page({ plan: "granted", tier: { id: "beta", name: "Beta cerrada", price_cents: 0 } });
  beta.openPanel();
  beta.calls[0].resolve({ available: true, tiers: [PAID] });
  await settle();
  assert.equal(beta.$("billing-offer").hidden, true);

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
