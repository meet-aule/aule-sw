import { language, onLanguage, t } from "./i18n.js";

const toggle = document.getElementById("docs-toggle");
const navigation = document.getElementById("docs-navigation");
const mobile = matchMedia("(max-width: 760px)");
const sections = [...navigation.querySelectorAll(".docs-contents a")].map((link) => ({
  link,
  heading: document.getElementById(link.hash.slice(1)),
}));

function showNavigation(open) {
  toggle.hidden = !mobile.matches;
  toggle.setAttribute("aria-expanded", String(open));
  navigation.hidden = mobile.matches && !open;
}

showNavigation(false);
mobile.addEventListener("change", () => showNavigation(false));
toggle.addEventListener("click", () => showNavigation(navigation.hidden));
navigation.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="#"]');
  if (link && mobile.matches) {
    showNavigation(false);
    document.getElementById(link.hash.slice(1))?.focus({ preventScroll: true });
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && mobile.matches && !navigation.hidden) {
    showNavigation(false);
    toggle.focus();
  }
});

// A copied link can carry a language even when the reader has a different browser preference.
function updateDestinations() {
  for (const link of document.querySelectorAll("[data-docs-link]")) {
    const target = new URL(link.href);
    target.searchParams.set("lang", language());
    link.href = target.href;
  }
  document.querySelector("[data-family-guide]").href = language() === "en" ? "guide" : "guia";
}
const copyStatus = document.getElementById("docs-copy-status");
onLanguage(() => {
  updateDestinations();
  copyStatus.textContent = "";
});
updateDestinations();

function markSection() {
  const top = document.querySelector(".docs-header").getBoundingClientRect().bottom + 30;
  const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
  const current = atEnd ? sections.at(-1) : sections.findLast(({ heading }) => heading.getBoundingClientRect().top <= top);
  for (const section of sections) {
    if (section === current) section.link.setAttribute("aria-current", "location");
    else section.link.removeAttribute("aria-current");
  }
}
window.addEventListener("scroll", markSection, { passive: true });
window.addEventListener("resize", markSection);
window.addEventListener("load", markSection);
markSection();

// Keep headings, lists, code and destinations intact when a reader pastes the article.
function articleMarkdown() {
  const parts = [];
  for (const node of document.querySelectorAll(".docs-article h1, .docs-article h2, .docs-article p, .docs-article li, .docs-article pre, .docs-article a")) {
    const text = node.textContent.trim();
    if (node.tagName === "H1") parts.push("# " + text);
    else if (node.tagName === "H2") parts.push("## " + text);
    else if (node.tagName === "LI") parts.push((Array.from(node.parentElement.children).indexOf(node) + 1) + ". " + text);
    else if (node.tagName === "PRE") parts.push("```json\n" + text + "\n```");
    else if (node.tagName === "A") parts.push("[" + text + "](" + node.href + ")");
    else parts.push(text);
  }
  return parts.join("\n\n");
}

document.getElementById("docs-copy-controls").hidden = false;
document.getElementById("docs-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(articleMarkdown());
    copyStatus.textContent = t("docs.copied");
  } catch {
    copyStatus.textContent = t("docs.copy_error");
  }
});
