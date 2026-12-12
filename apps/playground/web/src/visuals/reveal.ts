// What a drawing keeps behind a tap: a word's meaning (definition), the
// «¿Por qué?» of a claim (explanation) and a group's hint (graded_group), as
// Khan Academy's Perseus definition and explanation widgets open theirs on a
// click. The drawing has both parts, so printed notes, the device's panel and
// a step of the board's history show everything; on the live board
// `mountReveals` closes each until the student taps what opens it, and asks
// Aule the question the tap stands for («¿Qué significa «vértice»?»), so that
// Aule reads it aloud to a child who does not read yet.
import type { Visual } from "../board-types.ts";
import { escape, H, inlineMath, runWidth, runs, W } from "./design.ts";

/** `toggle` opens `content`; `ask` is what the tap asks Aule, as the student's own words. */
export function revealable(name: string, ask: string, toggle: string, content: string) {
  return `<g data-reveal-toggle="${escape(name)}" data-ask="${escape(ask)}">${toggle}</g>` +
    `<g data-reveal="${escape(name)}">${content}</g>`;
}

/**
 * Lines of text with stacked fractions, centred between `top` and `bottom`,
 * all at one size: the largest up to `base` at which the widest line fits
 * the board and all of them fit that room, as an exercise's lines are.
 */
export function block(lines: readonly string[], top: number, bottom = H - 20, base = 34) {
  const widest = Math.max(...lines.map((raw) => runs(raw).reduce((sum, run) => sum + runWidth(run, base), 0)), 1);
  const size = Math.round(Math.min(base, (base * (W - 60)) / widest, (bottom - top) / (1.6 * lines.length)) * 10) / 10;
  const gap = size * 1.6;
  const first = top + (bottom - top - gap * (lines.length - 1)) / 2 + size * 0.35;
  return lines.map((raw, i) => inlineMath(W / 2, first + i * gap, raw, size)).join("");
}

/** A caret that points at what a tap opens; the page turns it down once it is open. */
export const caret = (x: number, y: number, size: number) =>
  `<path class="board-caret" d="M ${x} ${y - size / 2} l ${size * 0.8} ${size / 2} l ${-size * 0.8} ${size / 2} z" style="transform-box: fill-box; transform-origin: center"/>`;

const SVG_ROLE_LABEL = "aria-label";

/**
 * Closes what a drawing keeps behind a tap and opens it again on a tap, Enter
 * or Space: each opener becomes a button that says whether it is open
 * (aria-expanded) and what it opens (aria-controls). The first opening of
 * each asks `ask` its question. Returns what takes it all off again.
 */
export function mountReveals(svg: SVGSVGElement, visual: Visual, ask: (question: string) => void = () => {}) {
  const toggles = [...svg.querySelectorAll<SVGGElement>("[data-reveal-toggle]")];
  if (!toggles.length) return () => {};
  const asked = new Set<string>();
  const undo: (() => void)[] = [];
  // A drawing that is an image to a screen reader hides its buttons; one with buttons is a group.
  const role = svg.getAttribute("role"), label = svg.getAttribute(SVG_ROLE_LABEL);
  svg.setAttribute("role", "group");
  // Its name says only what shows: what the taps open is read once it is open.
  svg.setAttribute(SVG_ROLE_LABEL, visual.title ?? toggles.map((toggle) => toggle.textContent?.trim() ?? "").join(". "));
  undo.push(() => {
    if (role) svg.setAttribute("role", role);
    if (label) svg.setAttribute(SVG_ROLE_LABEL, label);
  });
  for (const [index, toggle] of toggles.entries()) {
    const name = toggle.dataset.revealToggle ?? "";
    const content = [...svg.querySelectorAll<SVGGElement>("[data-reveal]")].find((part) => part.dataset.reveal === name);
    if (!content) continue;
    content.id ||= `board-reveal-${index}-${name}`;
    const set = (open: boolean) => {
      content.dataset.collapsed = String(!open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.setAttribute("role", "button");
    toggle.setAttribute("tabindex", "0");
    toggle.setAttribute("aria-controls", content.id);
    toggle.setAttribute(SVG_ROLE_LABEL, toggle.textContent?.trim() ?? name);
    set(false);
    const flip = (event: Event) => {
      if (event.type === "keydown") {
        const key = (event as KeyboardEvent).key;
        if (key !== "Enter" && key !== " ") return;
        // Space on the board must not also start push-to-talk.
        event.stopPropagation();
      }
      event.preventDefault();
      const open = toggle.getAttribute("aria-expanded") !== "true";
      set(open);
      const question = toggle.dataset.ask;
      if (open && question && !asked.has(name)) {
        asked.add(name);
        ask(question);
      }
    };
    toggle.addEventListener("click", flip);
    toggle.addEventListener("keydown", flip);
    undo.push(() => {
      toggle.removeEventListener("click", flip);
      toggle.removeEventListener("keydown", flip);
      for (const attribute of ["role", "tabindex", "aria-controls", "aria-expanded", SVG_ROLE_LABEL]) toggle.removeAttribute(attribute);
      delete content.dataset.collapsed;
    });
  }
  return () => {
    for (const step of undo.splice(0)) step();
  };
}
