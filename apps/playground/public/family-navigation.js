// The same links serve native navigation, opening in a new tab and switching screens in place.
import { $ } from "./students.js";
import { current, getAccount, go, onAccount, onHide, onShow, sessionAddress } from "./screens.js";
import { language, onLanguage } from "./i18n.js";

const sidebar = $("family-sidebar");
const links = [...sidebar.querySelectorAll("[data-family-page]")];

function draw() {
  for (const link of links) {
    const page = link.dataset.familyPage;
    link.href = sessionAddress(null, page);
    if (page === current()) link.setAttribute("aria-current", "page");
    else if (page === "home" && ["editor", "summaries"].includes(current())) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  $("home-docs").href = `docs?lang=${language()}`;
  $("team-panel").hidden = getAccount().team !== true;
}

for (const page of [...links.map((link) => link.dataset.familyPage), "editor", "summaries"]) {
  onShow(page, () => {
    sidebar.hidden = false;
    document.documentElement.setAttribute("data-family", "");
    draw();
  });
  onHide(page, () => {
    sidebar.hidden = true;
    document.documentElement.removeAttribute("data-family");
  });
}

sidebar.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-family-page]");
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  if (link.dataset.familyPage !== current()) go(link.dataset.familyPage);
});
onLanguage(draw);
onAccount(draw);
