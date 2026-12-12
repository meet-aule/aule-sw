// What a drawing keeps behind a tap: a word's meaning (definition), the
// «¿Por qué?» of a claim (explanation) and a group's hint (graded_group), as
// Khan Academy's Perseus definition and explanation widgets open theirs on a
// click. The drawing has both parts, so printed notes, the device's panel and
// a step of the board's history show everything; on the live board
// `mountReveals` closes each until the student taps what opens it, and asks
// Aule the question the tap stands for («¿Qué significa «vértice»?»), so that
// Aule reads it aloud to a child who does not read yet.
import type { Visual } from "../board-types.ts";
import { escape, H, SPACE } from "./design.ts";
import { stack, statement } from "./exercise.ts";

/** `toggle` opens `content`; `ask` is what the tap asks Aule, as the student's own words. */
export function revealable(name: string, ask: string, toggle: string, content: string) {
  return `<g data-reveal-toggle="${escape(name)}" data-ask="${escape(ask)}">${toggle}</g>` +
    `<g data-reveal="${escape(name)}">${content}</g>`;
}

// A finger's band: 98 of 800 drawing units is 44 CSS pixels on a 360-pixel phone.
export const REACH = 98;

/**
 * A transparent area round what a tap opens, at least a finger's band each
 * way, so that a word or a button smaller than that is still easy to tap.
 */
export function reach(box: { x: number; y: number; width: number; height: number }, above = -Infinity) {
  const width = Math.max(box.width, REACH), height = Math.max(box.height, REACH);
  const y = Math.max(above, box.y + box.height / 2 - height / 2);
  return `<rect class="board-hit" x="${box.x + box.width / 2 - width / 2}" y="${y}" width="${width}" height="${height}" fill="transparent"/>`;
}

/**
 * Lines of text with stacked fractions from `top` down, all at one size: the
 * largest at which they fit the room left, wrapped at their spaces, as an
 * exercise's statement is (exercise.ts). Under what opens them, not centred
 * in the board, so they read as its answer.
 */
export function block(lines: readonly string[], top: number, bottom = H - SPACE.edge) {
  const { size, rows } = statement([...lines], bottom - top);
  return stack(rows, size, top).body;
}

/** A caret that points at what a tap opens; the page turns it down once it is open. */
export const caret = (x: number, y: number, size: number) =>
  `<path class="board-caret" d="M ${x} ${y - size / 2} l ${size * 0.8} ${size / 2} l ${-size * 0.8} ${size / 2} z" style="transform-box: fill-box; transform-origin: center"/>`;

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
  const role = svg.getAttribute("role"), label = svg.getAttribute("aria-label");
  svg.setAttribute("role", "group");
  // Its name says only what shows: what the taps open is read once it is open.
  svg.setAttribute("aria-label", visual.title ?? toggles.map((toggle) => toggle.textContent?.trim() ?? "").join(". "));
  undo.push(() => {
    if (role) svg.setAttribute("role", role);
    if (label) svg.setAttribute("aria-label", label);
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
    toggle.setAttribute("aria-label", toggle.textContent?.trim() ?? name);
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
      for (const attribute of ["role", "tabindex", "aria-controls", "aria-expanded", "aria-label"]) toggle.removeAttribute(attribute);
      delete content.dataset.collapsed;
    });
  }
  return () => {
    for (const step of undo.splice(0)) step();
  };
}
