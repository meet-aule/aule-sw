import styles from "./pages/Documentation.module.css";
import { language, onLanguage, t } from "./i18n.ts";

const toggle = document.getElementById("docs-toggle")!;
const navigation = document.getElementById("docs-navigation")!;
const mobile = matchMedia("(max-width: 760px)");
const sections = [...navigation.querySelectorAll<HTMLAnchorElement>(`.${styles.contents} a`)].map((link) => ({
  link,
  heading: document.getElementById(link.hash.slice(1))!,
}));

function showNavigation(open: boolean) {
  toggle.hidden = !mobile.matches;
  toggle.setAttribute("aria-expanded", String(open));
  navigation.hidden = mobile.matches && !open;
}

showNavigation(false);
mobile.addEventListener("change", () => showNavigation(false));
toggle.addEventListener("click", () => showNavigation(Boolean(navigation.hidden)));
navigation.addEventListener("click", (event) => {
  const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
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
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-docs-link]")) {
    const target = new URL(link.href);
    target.searchParams.set("lang", language());
    link.href = target.href;
  }
  document.querySelector<HTMLAnchorElement>("[data-family-guide]")!.href = language() === "en" ? "guide" : "guia";
}
const copyStatus = document.getElementById("docs-copy-status")!;
onLanguage(() => {
  updateDestinations();
  copyStatus.textContent = "";
});
updateDestinations();

function markSection() {
  const top = document.querySelector(".docs-header")!.getBoundingClientRect().bottom + 30;
  const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
  // The last heading above the line; not findLast or at(), which Safari has only from 15.4.
  const current = atEnd
    ? sections[sections.length - 1]
    : sections.filter(({ heading }) => heading.getBoundingClientRect().top <= top).pop();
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
    const text = (node.textContent ?? "").trim();
    if (node.tagName === "H1") parts.push("# " + text);
    else if (node.tagName === "H2") parts.push("## " + text);
    else if (node.tagName === "LI") parts.push((Array.from(node.parentElement!.children).indexOf(node) + 1) + ". " + text);
    else if (node.tagName === "PRE") parts.push("```json\n" + text + "\n```");
    else if (node.tagName === "A") parts.push("[" + text + "](" + (node as HTMLAnchorElement).href + ")");
    else parts.push(text);
  }
  return parts.join("\n\n");
}

document.getElementById("docs-copy-controls")!.hidden = false;
document.getElementById("docs-copy")!.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(articleMarkdown());
    copyStatus.textContent = t("docs.copied");
  } catch {
    copyStatus.textContent = t("docs.copy_error");
  }
});

// Build results from the translated navigation and article currently on screen.
// Queries stay in the document, and links keep the language chosen by the reader.
const searchDialog = document.getElementById("docs-search") as HTMLDialogElement;
const searchButton = document.getElementById("docs-search-trigger")!;
const searchInput = document.getElementById("docs-query") as HTMLInputElement;
const results = document.getElementById("docs-results")!;

function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function showSearchResults() {
  const terms = normalizeSearch(searchInput.value).trim().split(/\s+/).filter(Boolean);
  results.replaceChildren();
  for (const link of document.querySelectorAll<HTMLAnchorElement>(".docs-navigation nav a")) {
    const section = link.hash ? document.getElementById(link.hash.slice(1))?.closest("section") : null;
    const searchable = normalizeSearch(link.textContent + " " + (section?.textContent ?? ""));
    if (!terms.every((term) => searchable.includes(term))) continue;
    const row = document.createElement("li");
    const hit = document.createElement("a");
    hit.href = link.href;
    hit.textContent = link.textContent;
    row.append(hit);
    results.append(row);
  }
  document.getElementById("docs-search-empty")!.hidden = results.childElementCount > 0;
}

function openSearch() {
  if (searchDialog.open || typeof searchDialog.showModal !== "function") return;
  searchInput.value = "";
  showSearchResults();
  searchDialog.showModal();
}

// The search is a modal <dialog>, Safari 15.4 and later; before it the contents are the way around.
searchButton.hidden = typeof searchDialog.showModal !== "function";
document.getElementById("docs-shortcut")!.textContent = /Mac|iPhone|iPad/i.test(navigator.platform) ? "⌘ K" : "Ctrl K";
searchButton.addEventListener("click", openSearch);
searchInput.addEventListener("input", showSearchResults);
document.getElementById("docs-search-form")!.addEventListener("submit", (event) => {
  event.preventDefault();
  results.querySelector("a")?.click();
});
searchDialog.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  // Search fields can consume Escape to clear their text before the dialog sees it.
  event.preventDefault();
  event.stopPropagation();
  searchDialog.close();
});
results.addEventListener("click", (event) => {
  const hit = (event.target as Element | null)?.closest("a");
  if (!hit || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  searchDialog.close();
  if (hit.hash && hit.pathname === location.pathname) {
    requestAnimationFrame(() => document.getElementById(hit.hash.slice(1))?.focus({ preventScroll: true }));
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  event.preventDefault();
  openSearch();
});
if (!("closedBy" in (searchDialog as HTMLElement))) {
  let backdropPointer: number | null = null;
  function onBackdrop(event: PointerEvent) {
    const bounds = searchDialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
  }
  // A selection drag that starts inside the dialog can end on its backdrop.
  searchDialog.addEventListener("pointerdown", (event) => {
    if (event.isPrimary) backdropPointer = event.button === 0 && onBackdrop(event) ? event.pointerId : null;
  });
  searchDialog.addEventListener("pointerup", (event) => {
    if (event.pointerId !== backdropPointer) return;
    backdropPointer = null;
    if (onBackdrop(event)) searchDialog.close();
  });
}
