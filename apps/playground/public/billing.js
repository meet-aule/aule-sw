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
const consent = $("billing-consent");
let selectedTier = null;

function saleTiers() {
  if (Array.isArray(state.tiers)) return state.tiers;
  // A pre-catalog platform returned its one monthly price and included three
  // sessions per seven days. A missing price cannot be authorized.
  if (state.tiers === undefined && Number.isSafeInteger(state.price_cents) && state.price_cents > 0) {
    return [{ name: t("billing.monthly_plan"), price_cents: state.price_cents, sessions_per_week: 3 }];
  }
  return [];
}

function drawCheckout() {
  $("billing-consent-words").textContent = selectedTier ? tierWords(selectedTier, language()).consent : "";
  $("billing-renewal").hidden = !selectedTier;
  $("billing-plans").disabled = busy;
  consent.disabled = busy || !selectedTier;
  $("billing-subscribe").disabled = busy || !selectedTier || !consent.checked;
  // One month paid once asks for no renewal consent, only a plan.
  $("billing-month").disabled = busy || !selectedTier;
}

function planCard(tier) {
  const card = $("billing-card").content.firstElementChild.cloneNode(true);
  const radio = card.querySelector("input");
  radio.value = tier.id ?? "";
  radio.checked = tier === selectedTier;
  const { price, includes } = tierWords(tier, language());
  card.querySelector(".billing-name").textContent = tier.name;
  card.querySelector("b").textContent = `S/${price}`;
  card.querySelector("small").textContent = t("billing.per_month");
  card.querySelector(".billing-includes").textContent = includes;
  radio.addEventListener("change", () => {
    selectedTier = tier;
    consent.checked = false;
    drawCheckout();
  });
  return card;
}

function drawTiers(tiers) {
  const next = tiers.find((tier) => selectedTier && tier.id === selectedTier.id)
    ?? (tiers.length === 1 ? tiers[0] : null);
  // A refresh can keep the tier id while changing the price or the allowance.
  if (!next || !selectedTier || ["id", "price_cents", "sessions_per_week", "minutes_per_month", "currency"]
    .some((key) => next[key] !== selectedTier[key])) consent.checked = false;
  selectedTier = next;
  $("billing-options").replaceChildren(...tiers.map(planCard));
  drawCheckout();
}

function draw() {
  if (!state) return;
  const status = state.subscription?.status ?? "none";
  const plan = getAccount().plan;
  const freeGrant = plan?.plan === "granted" && plan.tier?.price_cents === 0;
  const included = Boolean(state.included_until);
  if (state.waitlist) message("waitlist");
  else if (state.free_access) message("free");
  else if (included) message("included");
  else if (freeGrant) $("billing-state").textContent = t("billing.free_plan", { name: plan.tier.name });
  else if (!state.available) message("unavailable");
  else if (status === "authorized" && Number.isSafeInteger(state.subscription.amount_cents)) {
    const price = new Intl.NumberFormat(locale()).format(state.subscription.amount_cents / 100);
    $("billing-state").textContent = t("billing.active_price", { price });
  } else if (status === "none" && state.month?.status === "pending") message("month_pending");
  else if (status === "none" && plan?.plan === "paid") message("month_paid");
  else message(status);

  const canOffer = state.available && !state.waitlist && !state.free_access && !included && !freeGrant
    && !["authorized", "paused", "creating"].includes(status);
  const tiers = canOffer ? saleTiers() : [];
  $("billing-offer").hidden = tiers.length === 0;
  drawTiers(tiers);
  $("billing-cancel").hidden = !state.available || !state.subscription || Boolean(state.subscription.cancelled_at) || status === "cancelled";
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
  drawCheckout();
  const version = accountVersion;
  const buttons = [...panel.querySelectorAll("button")];
  buttons.forEach((b) => { b.disabled = true; });
  message("checking");
  try {
    const result = await call(`api/billing/${action}`, { ...body, language: language() });
    if (version !== accountVersion || getAccount().signed_in !== true) return;
    if (["subscribe", "month"].includes(action) && typeof result.checkout_url === "string") {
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
      drawCheckout();
    }
  }
}
panel.addEventListener("toggle", () => {
  $("home-menu").classList.toggle("billing-open", panel.open);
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
  if (!selectedTier || !consent.checked) return;
  const body = { accept_recurring: true };
  if (selectedTier.id) body.tier_id = selectedTier.id;
  act("subscribe", body);
});
$("billing-month").addEventListener("click", () => {
  if (!selectedTier) return;
  act("month", selectedTier.id ? { tier_id: selectedTier.id } : {});
});
consent.addEventListener("change", drawCheckout);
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
  $("billing-history").replaceChildren();
  $("billing-devices").replaceChildren();
  for (const button of panel.querySelectorAll("button")) button.disabled = false;
  drawTiers([]);
});
onLanguage(draw);
