// The markers of a picture labelled from its choices (respond {mode: "label"},
// or "labels" for every name that fits, as Khan Academy's Perseus label-image
// widget with multipleAnswers). A marker is chosen on the picture or by its
// number under it; its choices then show as the page's answer buttons
// (.choice-option, at least 56 pixels high), and what it was given is written
// beside it on the picture. The names listed beside the picture take a tap as
// those buttons do, outlined while they are the marker's; one tapped before
// any marker goes to the next marker tapped. As in Perseus, the arrow keys go
// from a marker to the nearest one that way
// (LabelImage.navigateToMarkerIndex); Enter on a marker goes to its choices,
// and Enter on a choice sends.

import { GREY, INK, textWidth, TYPE } from "../board-svg.ts";
import { FINGER } from "../visuals/design.ts";
import { boardTop } from "../visuals/index.ts";
import { bankBoxes, labelGrid, MARKER_RADIUS } from "../visuals/label-image.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";
// A finger reaches a marker from half a finger's band (visuals/design.ts): a
// 44-pixel target round it on the smallest phone. Where two markers are nearer
// than that, a press goes to the nearer of them.
export const REACH = FINGER / 2;

type Direction = { x: number; y: number };

/**
 * The marker the arrow keys go to from marker `from`, ported from Perseus's
 * LabelImage.navigateToMarkerIndex: the markers ahead that way first, nearest
 * along it (rounded, so one level with it is not ahead), then those behind,
 * farthest first, so that going on wraps round; `from` when it is alone.
 */
export function nextMarker(direction: Direction, markers: readonly { x: number; y: number }[], from: number) {
  const here = markers[from];
  const others = markers.flatMap((m, index) => {
    if (index === from) return [];
    const x = m.x - here.x, y = m.y - here.y, dist = Math.hypot(x, y);
    return [{ index, dist, dir: { x: dist ? x / dist : 0, y: dist ? y / dist : 0 } }];
  });
  const along = (m: (typeof others)[number]) => Math.round(m.dist * (direction.x * m.dir.x + direction.y * m.dir.y));
  const ahead = (m: (typeof others)[number]) => along(m) !== 0 && (
    direction.x > 0 ? m.dir.x > 0 : direction.x < 0 ? m.dir.x < 0 : direction.y > 0 ? m.dir.y > 0 : m.dir.y < 0);
  others.sort((a, b) => (ahead(a) !== ahead(b) ? (ahead(a) ? -1 : 1) : along(a) - along(b)));
  return others.length ? others[0].index : from;
}

export function mountLabelImage(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"label_image">;
  const { svg } = host;
  if (!svg) throw new Error("label_image.label needs the drawing");
  const several = visual.respond?.mode === "labels";
  const grid = labelGrid(visual, boardTop(visual, host.language));
  const document = svg.ownerDocument;
  const labels: number[][] = visual.markers.map((_, i) => {
    const kept = Array.isArray(host.state?.labels) ? (host.state.labels as unknown[])[i] : undefined;
    return Array.isArray(kept) ? kept.filter((c): c is number => Number.isInteger(c) && c >= 0 && c < visual.choices.length) : [];
  });
  let active: number | null = null;
  // A name tapped beside the picture before any marker: the next marker chosen is given it.
  let held: number | null = null;
  let locked = false;

  const element = (name: string, attributes: Record<string, string | number>) => {
    const made = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };
  const at = visual.markers.map((m) => ({ x: grid.x(m.x), y: grid.y(m.y) }));
  const layer = element("g", { class: "board-answer-labels" });
  const targets = at.map((p, i) => {
    const target = element("g", { role: "button", tabindex: 0, "data-marker-target": i, style: "outline: none" });
    target.append(
      element("circle", { class: "board-hit", cx: p.x, cy: p.y, r: Math.max(REACH, MARKER_RADIUS + 4), fill: "transparent" }),
      element("circle", { class: "board-answer-ring", cx: p.x, cy: p.y, r: MARKER_RADIUS + 6, fill: "none", stroke: INK, "stroke-width": 3, "stroke-dasharray": "6 4", visibility: "hidden", "pointer-events": "none" }),
    );
    return target;
  });
  const names = element("g", { "pointer-events": "none" });
  // The names beside the picture, each a target over its box and the half of the gaps round it; for a
  // pointer only, as the buttons under the picture are the same names for a keyboard and a screen reader.
  const bank = visual.hideChoices ? null : bankBoxes(visual, grid);
  const pills = element("g", { class: "board-answer-names", "aria-hidden": "true" });
  const rings = element("g", { "pointer-events": "none" });
  if (bank) {
    for (const [c, box] of bank.boxes.entries()) {
      pills.append(element("rect", {
        class: "board-hit", "data-name": c, x: box.x - bank.gap / 2, y: box.y - bank.gap / 2,
        width: box.width + bank.gap, height: box.height + bank.gap, fill: "transparent",
      }));
    }
  }
  layer.append(names, rings, pills, ...targets);
  svg.append(layer);

  // Under the picture: what to do, the markers by number, and the active one's choices.
  const note = document.createElement("p");
  note.className = "choices-note";
  note.textContent = host.say(several ? "session.answer_labels" : "session.answer_label");
  const markerRow = document.createElement("div");
  markerRow.className = "choices-options board-answer-markers";
  markerRow.setAttribute("role", "group");
  const markerButtons = visual.markers.map((_, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "choice-option";
    button.textContent = String(i + 1);
    button.addEventListener("click", () => activate(i, true));
    return button;
  });
  markerRow.append(...markerButtons);
  const choiceRow = document.createElement("div");
  choiceRow.className = "choices-options board-answer-options";
  choiceRow.setAttribute("role", "group");
  const choiceButtons = visual.choices.map((choice, c) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "choice-option";
    button.textContent = choice;
    button.addEventListener("click", () => choose(c));
    button.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      host.submit();
    });
    return button;
  });
  choiceRow.append(...choiceButtons);
  host.panel.append(note, markerRow, choiceRow);

  const said = (i: number) => labels[i].length
    ? host.say("session.answer_marker_named", { number: i + 1, names: labels[i].map((c) => visual.choices[c]).join(", ") })
    : host.say("session.answer_marker", { number: i + 1 });

  function show() {
    names.replaceChildren();
    at.forEach((p, i) => {
      targets[i].setAttribute("aria-label", said(i));
      targets[i].setAttribute("aria-pressed", String(active === i));
      targets[i].querySelector(".board-answer-ring")?.setAttribute("visibility", active === i ? "visible" : "hidden");
      markerButtons[i].setAttribute("aria-label", said(i));
      markerButtons[i].setAttribute("aria-pressed", String(active === i));
      markerButtons[i].disabled = locked;
      if (!labels[i].length) return;
      // What a marker was given, on a white tag beside it, on the side with more room.
      const words = labels[i].map((c) => visual.choices[c]).join(", ");
      const size = TYPE.min, width = textWidth(words, size) + 20, height = Math.round(size * 1.35);
      const right = p.x + MARKER_RADIUS + 6 + width <= grid.left + grid.size + 4;
      const x = right ? p.x + MARKER_RADIUS + 6 : p.x - MARKER_RADIUS - 6 - width;
      names.append(
        element("rect", { x, y: p.y - height / 2, width, height, rx: 10, fill: "#fff", stroke: GREY, "stroke-width": 3 }),
        Object.assign(element("text", { x: x + width / 2, y: p.y + 0.35 * size, "font-size": size, "font-weight": 700, "text-anchor": "middle", fill: INK }), { textContent: words }),
      );
    });
    choiceRow.hidden = active === null;
    choiceRow.setAttribute("aria-label", active === null ? "" : host.say("session.answer_marker", { number: active + 1 }));
    choiceButtons.forEach((button, c) => {
      button.setAttribute("aria-pressed", String(active !== null && labels[active].includes(c)));
      button.disabled = locked;
    });
    // The names the marker in hand has, outlined beside the picture as a group's chosen option is; one
    // held for the next marker, dashed.
    rings.replaceChildren(...(bank?.boxes ?? []).flatMap((box, c) => {
      const chosen = active !== null && labels[active].includes(c);
      if (locked || (!chosen && held !== c)) return [];
      return [element("rect", {
        x: box.x, y: box.y, width: box.width, height: box.height, rx: 10, fill: "none", stroke: INK, "stroke-width": 6,
        ...(chosen ? {} : { "stroke-dasharray": "10 6" }),
      })];
    }));
  }

  function activate(i: number, toChoices: boolean) {
    if (locked) return;
    active = i;
    const name = held;
    held = null;
    if (name !== null && !labels[i].includes(name)) choose(name);
    // A name tapped first and now its marker: the pair is made, and the marker is put down. Left in
    // hand, it took the next name tapped, which was meant for the next marker.
    if (name !== null && !toChoices) active = null;
    show();
    if (toChoices) choiceButtons[0]?.focus();
  }

  // A name beside the picture: the marker in hand's, as its button under the picture is; with none, held.
  function tapName(c: number) {
    if (locked) return;
    if (active !== null) {
      choose(c);
      // One name to a marker: the pair is made and the marker is put down, as when the name came
      // first. A marker that takes several keeps the hand until another is taken.
      if (!several) {
        active = null;
        show();
      }
      return;
    }
    held = held === c ? null : c;
    show();
  }

  // A press goes to the marker nearest it: two markers nearer than a finger's band share it between them.
  function nearest(event: MouseEvent, pressed: number) {
    // A click the keyboard or a screen reader makes has no place of its own.
    if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) return pressed;
    const matrix = svg?.getScreenCTM?.();
    if (!matrix) return pressed;
    // The press in the drawing's units, through the SVG's own transform.
    const m = matrix.inverse();
    const p = { x: m.a * event.clientX + m.c * event.clientY + m.e, y: m.b * event.clientX + m.d * event.clientY + m.f };
    let best = pressed, distance = Math.hypot(at[pressed].x - p.x, at[pressed].y - p.y);
    at.forEach((q, i) => {
      const away = Math.hypot(q.x - p.x, q.y - p.y);
      if (away < distance) [best, distance] = [i, away];
    });
    return best;
  }

  function choose(c: number) {
    if (locked || active === null) return;
    const given = labels[active];
    if (several) {
      const kept = given.indexOf(c);
      if (kept >= 0) given.splice(kept, 1);
      else given.push(c);
      given.sort((a, b) => a - b);
    } else if (given[0] === c) {
      return;
    } else {
      given.splice(0, given.length, c);
    }
    show();
    host.changed();
  }

  const keys: Record<string, Direction> = { ArrowUp: { x: 0, y: -1 }, ArrowRight: { x: 1, y: 0 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 } };
  const listeners: [EventTarget, string, (event: Event) => void][] = [
    [pills, "click", (event: Event) => {
      const name = (event.target as Element | null)?.getAttribute?.("data-name");
      if (name !== null && name !== undefined) tapName(Number(name));
    }],
  ];
  listeners.push(...targets.flatMap((target, i) => [
    [target, "click", (event: Event) => activate(nearest(event as MouseEvent, i), false)],
    [target, "keydown", (event: Event) => {
      const key = (event as KeyboardEvent).key;
      if (key in keys) (targets[nextMarker(keys[key], visual.markers, i)] as SVGGElement).focus();
      else if (key === "Enter" || key === " ") activate(i, true);
      else return;
      // Space on the board must not also start push-to-talk; arrows must not scroll.
      event.preventDefault();
      event.stopPropagation();
    }],
  ] as [EventTarget, string, (event: Event) => void][]));
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener);
  show();

  return {
    state: () => (labels.some((given) => given.length) ? { labels: labels.map((given) => [...given]) } : null),
    lock(value) {
      locked = value;
      held = null;
      show();
    },
    destroy() {
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
      layer.remove();
      note.remove();
      markerRow.remove();
      choiceRow.remove();
    },
  };
}
