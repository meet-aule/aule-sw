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
}

for (const screen of [...links.map((link) => link.dataset.familyPage!), ...UNDER_HOME]) {
  onShow(screen, () => {
    sidebar.hidden = false;
    // The page's columns make room for it (Account.module.css).
    document.documentElement.setAttribute("data-family", "");
    draw();
  });
  onHide(screen, () => {
    sidebar.hidden = true;
    document.documentElement.removeAttribute("data-family");
  });
}

sidebar.addEventListener("click", (event) => {
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[data-family-page]");
  // A new tab or a new window is the browser's to open, at the link's own address.
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  const page = link.dataset.familyPage!;
  if (page !== current()) go(page);
});

onLanguage(draw);
onAccount(draw);
