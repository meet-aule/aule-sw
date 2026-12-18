// The family's sidebar (components/FamilySidebar) beside its students, its billing and its
// account. Each link has an address of its own (?page=billing), so it opens in a new tab as
// any link does; a plain click changes the screen in place.

import { language, onLanguage } from "./i18n.ts";
import { current, getAccount, go, onAccount, onHide, onShow, sessionAddress } from "./screens.ts";
import { $ } from "./students.ts";

const sidebar = $("family-sidebar");
const links = [...sidebar.querySelectorAll<HTMLAnchorElement>("a[data-family-page]")];
// A student's settings and summaries open from the family's students: the sidebar stays, at «Inicio».
const UNDER_HOME = ["editor", "summaries"];

const phone = window.matchMedia("(max-width: 719px)");
const toggle = $("family-toggle");
const nav = $("family-links");
const expanded = () => toggle.getAttribute("aria-expanded") === "true";
const collapse = () => toggle.setAttribute("aria-expanded", "false");

toggle.addEventListener("click", () => {
  toggle.setAttribute("aria-expanded", String(!expanded()));
  // On short phones the last action can scroll the first link out of view.
  if (expanded()) nav.scrollTop = 0;
});
// A menu opened on the phone becomes the rail itself on wider screens.
phone.addEventListener("change", () => {
  if (!phone.matches) collapse();
  else if (!expanded() && nav.contains(document.activeElement)) toggle.focus();
});

function closeOutside(event: Event) {
  const target = event.target as Node;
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
  hint.hidden = !item || item.hidden || phone.matches;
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

for (const item of nav.querySelectorAll<HTMLElement>("a, button")) {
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
    // Firefox may leave a partly visible link clipped above the cookie notice.
    if (phone.matches && nav.scrollHeight > nav.clientHeight) item.scrollIntoView({ block: "nearest" });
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
  if (expanded()) {
    collapse();
    toggle.focus();
  }
  dismiss();
});
nav.addEventListener("scroll", dismiss, true);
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
  label();
}

for (const screen of [...links.map((link) => link.dataset.familyPage!), ...UNDER_HOME]) {
  onShow(screen, () => {
    sidebar.hidden = false;
    // The page's columns make room for it (Account.module.css).
    document.documentElement.setAttribute("data-family", "");
    draw();
  });
  onHide(screen, () => {
    dismiss();
    collapse();
    sidebar.hidden = true;
    document.documentElement.removeAttribute("data-family");
  });
}

sidebar.addEventListener("click", dismiss);
// The home balance is also a link to billing.
document.addEventListener("click", (event) => {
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
