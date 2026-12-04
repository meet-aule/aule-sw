// The guardian's billing controls. Provider redirects never stand in for a receipt.
import { $, call } from "./students.js";
import { current, getAccount, onAccount } from "./screens.js";
import { language, locale, onLanguage, t } from "./i18n.js";
import { tierWords } from "./steps.js";

const panel = $("billing-panel");
let state = null;
let busy = false;
let refreshOnOpen = false;
// Reads supersede older reads. Account changes also invalidate actions and
// callbacks that have not started their next read yet.
let latestRead = 0;
let accountVersion = 0;
let refreshTimer;
function message(key) { $("billing-state").textContent = t(`billing.${key}`); }
// The plans on sale: the offer and the consent name the one bought, its own
// price and what it includes (the old plan reads as the page always said).
// With more than one the family picks one.
function tiers() { return Array.isArray(state?.tiers) ? state.tiers : []; }
function chosenTier() {
  const all = tiers();
  return all.length > 1 ? all.find((tier) => tier.id === $("billing-tier").value) ?? all[0] : all[0];
}
function drawOffer() {
  const tier = chosenTier();
  const words = tier ? tierWords(tier, language()) : null;
  $("billing-offer-words").hidden = Boolean(words);
  $("billing-consent-words").hidden = Boolean(words);
  $("billing-offer-tier").hidden = !words;
  $("billing-consent-tier").hidden = !words;
  $("billing-offer-tier").textContent = words?.offer ?? "";
  $("billing-consent-tier").textContent = words?.consent ?? "";
}
function drawTiers() {
  const all = tiers();
  const choose = all.length > 1;
  $("billing-tier-label").hidden = !choose;
  if (choose) {
    const picked = $("billing-tier").value;
    $("billing-tier").replaceChildren(...all.map((tier) => {
      const option = document.createElement("option");
      option.value = tier.id;
      option.textContent = tierWords(tier, language()).option;
      option.selected = tier.id === picked;
      return option;
    }));
  }
  drawOffer();
}
function draw() {
  if (!state) return;
  const status = state.subscription?.status ?? "none";
  // The closed beta comes first: a family that waits pays nothing yet.
  message(state.waitlist ? "waitlist" : state.free_access ? "free" : !state.available ? "unavailable" : status);
  // Nothing is offered when nothing is on sale, nor to a family the team
  // gives a plan at no cost (the closed beta's): it has nothing to buy.
  const plan = getAccount().plan;
  const freeGrant = plan?.plan === "granted" && plan.tier?.price_cents === 0;
  const nothingOnSale = Array.isArray(state.tiers) && state.tiers.length === 0;
  $("billing-offer").hidden = state.waitlist || !state.available || state.free_access || state.included_until || freeGrant || nothingOnSale || ["authorized", "paused", "creating"].includes(status);
  drawTiers();
  if (state.included_until && !state.free_access) message("included");
  $("billing-cancel").hidden = !state.available || !state.subscription || Boolean(state.subscription.cancelled_at);
  $("billing-history").replaceChildren(...(state.payments ?? []).map((payment) => {
    const line = document.createElement("li");
    const status = ["approved", "rejected", "refunded", "charged_back", "pending", "in_process", "cancelled"].includes(payment.status) ? payment.status : "unknown";
    const amount = new Intl.NumberFormat(locale(), { style: "currency", currency: payment.currency }).format(payment.amount_cents / 100);
    line.textContent = `${amount} · ${t(`billing.${status}`)}${payment.approved_at ? ` · ${new Date(payment.approved_at).toLocaleDateString(locale())}` : ""}`;
    return line;
  }));
  $("billing-devices").replaceChildren(...(state.devices ?? []).map((device) => {
    const line = document.createElement("li");
    if (device.activated_at) { line.textContent = t("billing.activated"); return line; }
    if (state.free_access) { line.textContent = t("billing.reserved", { months: device.included_months }); return line; }
    const button = document.createElement("button");
    button.type = "button"; button.className = "link";
    button.textContent = t("billing.redeem", { months: device.included_months });
    button.addEventListener("click", () => {
      if (window.confirm(t("billing.confirm_redeem"))) act("redeem", { order_id: device.id, cancel_renewal: true });
    });
    line.append(button); return line;
  }));
}
async function read(refresh = false) {
  if (current() !== "home" || getAccount().signed_in !== true) return;
  const request = ++latestRead;
  try {
    const result = await call(refresh ? "api/billing/refresh" : "api/billing", refresh ? {} : undefined);
    if (request !== latestRead || current() !== "home" || getAccount().signed_in !== true) return;
    state = result; draw();
  } catch { if (request === latestRead) message("error"); }
}
async function act(action, body = {}) {
  if (busy || getAccount().signed_in !== true) return;
  busy = true;
  const version = accountVersion;
  const buttons = [...panel.querySelectorAll("button")];
  buttons.forEach((b) => { b.disabled = true; });
  message("checking");
  try {
    const result = await call(`api/billing/${action}`, { ...body, language: language() });
    if (version !== accountVersion || getAccount().signed_in !== true) return;
    if (action === "subscribe" && typeof result.checkout_url === "string") {
      const url = new URL(result.checkout_url);
      if (url.protocol !== "https:" || !["www.mercadopago.com.pe", "sandbox.mercadopago.com.pe"].includes(url.hostname) || url.username || url.password) throw new Error("invalid checkout");
      window.location.assign(url.href); return;
    }
    await read();
  } catch { if (version === accountVersion) message("error"); }
  finally {
    if (version === accountVersion) {
      busy = false;
      buttons.forEach((button) => { button.disabled = false; });
    }
  }
}
panel.addEventListener("toggle", () => {
  if (panel.open) read(refreshOnOpen);
  refreshOnOpen = false;
});
$("billing-refresh").addEventListener("click", async () => {
  const version = accountVersion;
  clearTimeout(refreshTimer);
  await read(true);
  if (version !== accountVersion) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => read(), 2500);
});
$("billing-subscribe").addEventListener("click", () => {
  if (!$("billing-consent").checked) { message("accept"); return; }
  const tier = chosenTier();
  act("subscribe", tier ? { accept_recurring: true, tier_id: tier.id } : { accept_recurring: true });
});
// Agreeing to one price is not agreeing to another.
$("billing-tier").addEventListener("change", () => {
  $("billing-consent").checked = false;
  drawOffer();
});
$("billing-cancel").addEventListener("click", () => { if (window.confirm(t("billing.confirm_cancel"))) act("cancel"); });
export function showBilling(openMenu) {
  if (new URLSearchParams(location.search).get("billing") === "return") {
    // The router focuses the home title after showing the screen. Open and
    // focus billing together so that intermediate focus cannot dismiss it.
    const version = accountVersion;
    queueMicrotask(() => {
      if (version !== accountVersion || current() !== "home" || getAccount().signed_in !== true) return;
      openMenu();
      if (!panel.open) {
        // The toggle refreshes once; retain the result of that read.
        refreshOnOpen = true;
        panel.open = true;
      } else {
        read(true);
      }
      panel.querySelector("summary").focus();
    });
  } else if (panel.open) {
    read(true);
  }
}
onAccount((account) => {
  if (account.signed_in === true) return;
  accountVersion++;
  latestRead++;
  clearTimeout(refreshTimer);
  state = null;
  busy = false;
  refreshOnOpen = false;
  panel.open = false;
  $("billing-state").textContent = "";
  $("billing-offer").hidden = true;
  $("billing-cancel").hidden = true;
  $("billing-consent").checked = false;
  $("billing-history").replaceChildren();
  $("billing-devices").replaceChildren();
  for (const button of panel.querySelectorAll("button")) button.disabled = false;
});
onLanguage(draw);
