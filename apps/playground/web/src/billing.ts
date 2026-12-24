// The guardian's billing controls. Provider redirects never stand in for a receipt.
import type { Billing, SaleTier } from "./api.ts";
import { $, call } from "./students.ts";
import { current, getAccount, onAccount, onHide, onShow, setAccount } from "./screens.ts";
import { language, locale, onLanguage, t } from "./i18n.ts";
import { planLine, planName, tierWords } from "./steps.ts";
import { openedFromApp } from "./in-app.ts";

const panel = $("billing-panel");
let state: Billing | null = null;
let busy = false;
// Reads supersede older reads. Leaving the page or the account also invalidates
// actions and callbacks that have not started their next read yet.
let latestRead = 0;
let accountVersion = 0;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function message(key: string) {
  const words = t(`billing.${key}`);
  // The page asks by itself: what has not changed is not read aloud again.
  if ($("billing-state").textContent !== words) $("billing-state").textContent = words;
}
const consent = $("billing-consent");
let selectedTier: SaleTier | null = null;
let drawnTiers = "";
// How the chosen tier is paid: a card subscription that renews by itself, or
// one month at once (Checkout Pro: Yape, a card or cash, no account).
let way = "card";
// Back from the provider: how many more times the page looks for the payment, and that it said so.
let following = 0;
let returned = false;

function saleTiers(state: Billing): SaleTier[] {
  if (Array.isArray(state.tiers)) return state.tiers;
  // A pre-catalog platform returned its one monthly price and included three
  // sessions per seven days. A missing price cannot be authorized.
  if (state.tiers === undefined && typeof state.price_cents === "number" && Number.isSafeInteger(state.price_cents) && state.price_cents > 0) {
    return [{ name: t("billing.monthly_plan"), price_cents: state.price_cents, sessions_per_week: 3 }];
  }
  return [];
}

function drawCheckout() {
  const words = selectedTier ? tierWords(selectedTier, language()) : null;
  // Only a renewal is authorized apart: a single month is paid once, and the total says so.
  const renews = way === "card";
  $("billing-consent-words").textContent = words && renews ? words.consent : "";
  $("billing-renewal").hidden = !words || !renews;
  if (!words || !renews || consent.checked) $("billing-consent-error").textContent = "";
  $("billing-total").hidden = !words;
  $("billing-total-price").textContent = words ? t(renews ? "billing.total_card" : "billing.total_month", { price: words.price }) : "";
  $("billing-plans").disabled = busy;
  $("billing-ways").disabled = busy;
  consent.disabled = busy || !selectedTier;
  $("billing-subscribe").disabled = busy || !selectedTier;
}

function planCard(tier: SaleTier) {
  const card = $("billing-card").content.firstElementChild!.cloneNode(true) as HTMLElement;
  const radio = card.querySelector("input")!;
  radio.value = tier.id ?? "";
  radio.checked = tier === selectedTier;
  const { price, includes } = tierWords(tier, language());
  card.querySelector(".billing-name")!.textContent = planName(tier.name, language());
  card.querySelector("b")!.textContent = `S/${price}`;
  card.querySelector("small")!.textContent = t("billing.per_month");
  card.querySelector(".billing-includes")!.textContent = includes;
  radio.addEventListener("change", () => {
    selectedTier = tier;
    consent.checked = false;
    drawCheckout();
  });
  return card;
}

function drawTiers(tiers: SaleTier[]) {
  const next = tiers.find((tier) => selectedTier && tier.id === selectedTier.id)
    ?? (tiers.length === 1 ? tiers[0] : null);
  // A refresh can keep the tier id while changing the price or the allowance.
  const previous = selectedTier;
  const consentFields = ["id", "price_cents", "sessions_per_week", "minutes_per_month", "currency"] as const;
  if (!next || !previous || consentFields.some((key) => next[key] !== previous[key])) consent.checked = false;
  selectedTier = next;
  // The page asks by itself, so the cards stay while they say the same: a new one would drop the focus.
  const offered = JSON.stringify([language(), tiers]);
  if (offered !== drawnTiers) $("billing-options").replaceChildren(...tiers.map(planCard));
  drawnTiers = offered;
  drawCheckout();
}

function draw() {
  if (!state) return;
  const { free_access, subscription } = state;
  const inApp = Boolean(openedFromApp());
  const status = state.subscription?.status ?? "none";
  const plan = getAccount().plan;
  const freeTier = plan?.plan === "granted" && plan.tier?.price_cents === 0 ? plan.tier : null;
  const included = Boolean(state.included_until);
  if (state.waitlist) message("waitlist");
  else if (state.free_access) message("free");
  else if (included) message("included");
  else if (freeTier) {
    $("billing-state").textContent = plan?.allowed != null || plan?.minutes_allowed != null
      ? planLine(plan, language()).text
      : t("billing.free_plan", { name: freeTier.name });
  } else if (state.paid_until && !["authorized", "paused"].includes(status)) {
    const date = new Date(state.paid_until).toLocaleDateString(locale());
    $("billing-state").textContent = t("billing.paid_until", { date });
  } else if (!state.available) message("unavailable");
  else if (status === "authorized" && typeof subscription?.amount_cents === "number" && Number.isSafeInteger(subscription.amount_cents)) {
    const price = new Intl.NumberFormat(locale()).format(subscription.amount_cents / 100);
    $("billing-state").textContent = t("billing.active_price", { price });
  } else if (status === "pending" && inApp) message("pending_app");
  else message(status);

  // Inside the family app nothing here is bought on the web (in-app.js): no
  // plans and no checkout.
  const canOffer = state.available && !state.waitlist && !state.free_access && !included && !freeTier
    && !inApp && !["authorized", "paused", "creating"].includes(status);
  const tiers = canOffer ? saleTiers(state) : [];
  $("billing-offer").hidden = tiers.length === 0;
  // The offer already says there is no subscription.
  if (tiers.length && status === "none" && !state.paid_until) {
    if (returned) message(following ? "confirming" : "not_yet"); else $("billing-state").textContent = "";
  }
  drawTiers(tiers);
  $("billing-cancel").hidden = !state.available || !state.subscription || Boolean(state.subscription.cancelled_at) || status === "cancelled";
  $("billing-history-title").hidden = !state.payments?.length;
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
    if (free_access) { line.textContent = t("billing.reserved", { months: device.included_months }); return line; }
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
  if (current() !== "billing" || getAccount().signed_in !== true) return;
  const request = ++latestRead;
  const mine = () => request === latestRead && current() === "billing" && getAccount().signed_in === true;
  try {
    // What the platform knows is shown even when the payment provider cannot be asked.
    const result = refresh
      ? await call("api/billing/refresh", {}).catch(() => mine() ? call("api/billing") : null)
      : await call("api/billing");
    if (!result || !mine()) return;
    const arrived = state !== null && approved(result) > approved(state);
    state = result; draw();
    if (arrived) updatePlan();
  } catch { if (request === latestRead) message("error"); }
}
const approved = (billing: Billing) => (billing.payments ?? []).filter((payment) => payment.status === "approved").length;
// A payment that arrives while the page shows changes what the family can use.
async function updatePlan() {
  const version = accountVersion;
  const account = await call("api/account").catch(() => null);
  if (version === accountVersion && current() === "billing" && account?.signed_in) setAccount(account);
}
// Nobody has to say that they paid. The platform asks the provider in the background, so its answer
// is read a moment later; a family back from paying is followed for two minutes.
const ANSWER_MS = 2500;
const AGAIN_MS = 10_000;
const TRIES = 12;
const settled = () => Boolean(state && (!state.available || state.waitlist || state.free_access || state.included_until
  || state.paid_until || state.subscription?.status === "authorized"));
async function check() {
  clearTimeout(refreshTimer);
  const version = accountVersion;
  await read(true);
  if (version !== accountVersion || current() !== "billing") return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    await read();
    if (version !== accountVersion || !following) return;
    following = settled() ? 0 : following - 1;
    draw();
    if (following) refreshTimer = setTimeout(check, AGAIN_MS - ANSWER_MS);
  }, ANSWER_MS);
}
async function act(action: "redeem" | "cancel" | "subscribe" | "month", body: Record<string, unknown> = {}) {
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
    if ((action === "subscribe" || action === "month") && typeof result.checkout_url === "string") {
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
// The page asks as it shows and as the family comes back to its tab, from Yape or its bank. From the
// provider, or from the link of a plan's notice, the address says ?billing=return.
onShow("billing", () => {
  returned = new URLSearchParams(location.search).get("billing") === "return";
  following = returned ? TRIES : 0;
  return check();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && current() === "billing" && !busy) return check();
});
$("billing-subscribe").addEventListener("click", () => {
  if (!selectedTier) return;
  if (way === "card" && !consent.checked) {
    $("billing-consent-error").textContent = t("billing.accept");
    consent.focus();
    return;
  }
  const body: Record<string, unknown> = way === "month" ? { accept_month: true } : { accept_recurring: true };
  if (selectedTier.id) body.tier_id = selectedTier.id;
  act(way === "month" ? "month" : "subscribe", body);
});
for (const id of ["billing-way-card", "billing-way-month"]) {
  $(id).addEventListener("change", () => {
    way = $("billing-way-month").checked ? "month" : "card";
    // Each way asks for its own consent: a renewal is not a single month.
    consent.checked = false;
    drawCheckout();
  });
}
consent.addEventListener("change", drawCheckout);
$("billing-cancel").addEventListener("click", () => { if (window.confirm(t("billing.confirm_cancel"))) act("cancel"); });
// Leaving the page, or the account, forgets what was read and what was still being asked.
function clearBilling() {
  accountVersion++;
  latestRead++;
  clearTimeout(refreshTimer);
  state = null;
  busy = false;
  following = 0;
  returned = false;
  $("billing-state").textContent = "";
  $("billing-offer").hidden = true;
  $("billing-cancel").hidden = true;
  $("billing-history-title").hidden = true;
  $("billing-history").replaceChildren();
  $("billing-devices").replaceChildren();
  for (const button of panel.querySelectorAll("button")) button.disabled = false;
  // The next visit starts from the subscription, as the page loads.
  way = "card";
  $("billing-way-card").checked = true;
  $("billing-way-month").checked = false;
  drawTiers([]);
}
onHide("billing", clearBilling);
onAccount((account) => { if (account.signed_in !== true) clearBilling(); });
onLanguage(draw);
