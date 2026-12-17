// The family's sidebar (components/FamilySidebar) beside its students, its billing and its
// account. Each link has an address of its own (?page=billing), so it opens in a new tab as
// any link does; a plain click changes the screen in place.

import { planLine } from "./steps.ts";
import { language, onLanguage, t } from "./i18n.ts";
import { current, getAccount, go, onAccount, onHide, onShow, sessionAddress } from "./screens.ts";
import { $ } from "./students.ts";

const sidebar = $("family-sidebar");
const links = [...sidebar.querySelectorAll<HTMLAnchorElement>("a[data-family-page]")];
// A student's settings and summaries open from the family's students: the sidebar stays, at «Inicio».
const UNDER_HOME = ["editor", "summaries"];

// Reuse the translated footer and its live build ids wherever the family is.
const footer = document.querySelector<HTMLElement>(".site-footer")!;
const profile = sidebar.querySelector<HTMLDetailsElement>("#profile")!;
const trigger = profile.querySelector("summary")!;
const menu = $("profile-menu");
const plan = $("family-plan");
const wide = window.matchMedia("(min-width: 1024px)");
const phone = window.matchMedia("(max-width: 719px)");
const toggle = $("family-toggle");
const nav = $("family-links");
const expanded = () => toggle.getAttribute("aria-expanded") === "true";
const collapse = () => toggle.setAttribute("aria-expanded", "false");

toggle.addEventListener("click", () => {
  profile.open = false;
  toggle.setAttribute("aria-expanded", String(!expanded()));
});
// WebKit can notify us after the user opens a menu at the new width.
// The profile works in both layouts. Only the phone navigation needs to reset on exit.
phone.addEventListener("change", () => {
  if (!phone.matches) collapse();
  else if (!expanded() && nav.contains(document.activeElement)) toggle.focus();
});

function placePlan() {
  if (wide.matches) profile.before(plan);
  else menu.prepend(plan);
}
placePlan();
wide.addEventListener("change", placePlan);

function drawProfile() {
  const account = getAccount();
  const allowance = account.signed_in ? account.plan : null;
  const { text, open } = planLine(allowance, language());
  const name = account.signed_in && account.name?.trim();
  $("profile-name").textContent = name || (account.signed_in ? t("nav.profile") : "");
  $("profile-name").setAttribute("aria-hidden", String(!name));
  plan.hidden = !text;
  $("plan-line").textContent = text;
  const paid = allowance?.plan === "paid" || allowance?.plan === "granted";
  $("plan-period").textContent = paid && open && allowance.allowed != null ? t("nav.week") : "";
  const left = allowance?.left;
  const cap = allowance?.allowed;
  const quota = cap != null && cap > 0 && left != null && (open || left === 0);
  const meter = $("plan-meter");
  meter.hidden = !quota;
  (meter.firstElementChild as HTMLElement).style.width = quota ? `${Math.min(100, Math.max(0, left / cap * 100))}%` : "";
  $("plan-count").textContent = quota ? `${left}/${cap}` : text ? t("nav.plan") : "";
  if (!account.signed_in) profile.open = false;
}

function closeOutside(event: Event) {
  const target = event.target as Node;
  if (!profile.contains(target)) profile.open = false;
  if (expanded() && !nav.contains(target) && !toggle.contains(target)) collapse();
}
document.addEventListener("pointerdown", closeOutside);
document.addEventListener("focusin", closeOutside);

// The full name stays on each control. Show one copy beside the rail so even
// the last link in a scrolling nav can have a label wider than the sidebar.
const hint = $("family-hint");
let hovered: HTMLElement | null = null;
let focused: HTMLElement | null = null;

function label() {
  const item = hovered ?? focused;
  hint.hidden = !item || item.hidden || profile.open || wide.matches || phone.matches;
  if (!item || hint.hidden) return;
  const box = item.getBoundingClientRect();
  hint.style.left = `${box.right}px`;
  hint.style.top = `${box.top + box.height / 2}px`;
  hint.firstElementChild!.textContent = item.querySelector("[data-i18n]")!.textContent;
}

function dismiss() {
  hovered = focused = null;
  label();
}

for (const item of sidebar.querySelectorAll<HTMLElement>("nav a, summary")) {
  item.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    hovered = item;
    label();
  });
  item.addEventListener("pointerleave", (event) => {
    if (event.relatedTarget instanceof Node && hint.contains(event.relatedTarget)) return;
    hovered = null;
    label();
  });
  item.addEventListener("focus", () => {
    if (CSS.supports("selector(:focus-visible)") && !item.matches(":focus-visible")) return;
    // Tab can move to another control while the mouse stays on the last icon.
    hovered = null;
    focused = item;
    label();
  });
  item.addEventListener("blur", () => {
    focused = null;
    label();
  });
}
hint.addEventListener("pointerleave", () => {
  hovered = null;
  label();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (profile.open) {
    profile.open = false;
    trigger.focus();
  } else if (expanded()) {
    collapse();
    toggle.focus();
  }
  dismiss();
});
nav.addEventListener("scroll", label);
document.defaultView?.addEventListener("resize", dismiss);

function draw() {
  const showing = current();
  for (const link of links) {
    const page = link.dataset.familyPage!;
    link.href = sessionAddress(null, page);
    if (page === showing) link.setAttribute("aria-current", "page");
    else if (page === "home" && showing !== null && UNDER_HOME.includes(showing)) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  // The guides' index opens in the language the page shows.
  $("home-docs").setAttribute("href", `docs?lang=${language()}`);
  $("team-panel").hidden = getAccount().team !== true;
  drawProfile();
  label();
}

for (const screen of [...links.map((link) => link.dataset.familyPage!), ...UNDER_HOME]) {
  onShow(screen, () => {
    sidebar.hidden = false;
    $("sign-out").before(footer);
    // The page's columns make room for it (Account.module.css).
    document.documentElement.setAttribute("data-family", "");
    draw();
  });
  onHide(screen, () => {
    dismiss();
    collapse();
    profile.open = false;
    $("cookies").after(footer);
    sidebar.hidden = true;
    document.documentElement.removeAttribute("data-family");
  });
}

sidebar.addEventListener("click", (event) => {
  dismiss();
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[data-family-page]");
  // A new tab or a new window is the browser's to open, at the link's own address.
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  const page = link.dataset.familyPage!;
  if (page !== current()) go(page);
  else if (expanded()) {
    collapse();
    toggle.focus();
  }
});

onLanguage(draw);
onAccount(draw);
