// The markers of a picture labelled from its choices (respond {mode: "label"},
// or "labels" for every name that fits, as Khan Academy's Perseus label-image
// widget with multipleAnswers). A marker is chosen on the picture or by its
// number under it; its choices then show as the page's answer buttons
// (.choice-option, at least 56 pixels high), and what it was given is written
// beside it on the picture. As in Perseus, the arrow keys go from a marker to
// the nearest one that way (LabelImage.navigateToMarkerIndex); Enter on a
// marker goes to its choices, and Enter on a choice sends.

import { GREY, INK, textWidth, TYPE } from "../board-svg.ts";
import { boardTop } from "../visuals/index.ts";
import { labelGrid, MARKER_RADIUS } from "../visuals/label-image.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";
// A finger's band on a 360-pixel phone, 44 CSS pixels, unless the next marker is nearer.
const REACH = 49;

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
  let locked = false;

  const element = (name: string, attributes: Record<string, string | number>) => {
    const made = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };
  const at = visual.markers.map((m) => ({ x: grid.x(m.x), y: grid.y(m.y) }));
  const layer = element("g", { class: "board-answer-labels" });
  const targets = at.map((p, i) => {
    const room = Math.min(REACH, ...at.filter((_, j) => j !== i).map((q) => Math.hypot(q.x - p.x, q.y - p.y) / 2));
    const target = element("g", { role: "button", tabindex: 0, "data-marker-target": i, style: "outline: none" });
    target.append(
      element("circle", { class: "board-hit", cx: p.x, cy: p.y, r: Math.max(room, MARKER_RADIUS + 4), fill: "transparent" }),
      element("circle", { class: "board-answer-ring", cx: p.x, cy: p.y, r: MARKER_RADIUS + 6, fill: "none", stroke: INK, "stroke-width": 3, "stroke-dasharray": "6 4", visibility: "hidden", "pointer-events": "none" }),
    );
    return target;
  });
  const names = element("g", { "pointer-events": "none" });
  layer.append(names, ...targets);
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
  }

  function activate(i: number, toChoices: boolean) {
    if (locked) return;
    active = i;
    show();
    if (toChoices) choiceButtons[0]?.focus();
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
  const listeners: [EventTarget, string, (event: Event) => void][] = targets.flatMap((target, i) => [
    [target, "click", () => activate(i, false)],
    [target, "keydown", (event: Event) => {
      const key = (event as KeyboardEvent).key;
      if (key in keys) (targets[nextMarker(keys[key], visual.markers, i)] as SVGGElement).focus();
      else if (key === "Enter" || key === " ") activate(i, true);
      else return;
      // Space on the board must not also start push-to-talk; arrows must not scroll.
      event.preventDefault();
      event.stopPropagation();
    }],
  ] as [EventTarget, string, (event: Event) => void][]);
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener);
  show();

  return {
    state: () => (labels.some((given) => given.length) ? { labels: labels.map((given) => [...given]) } : null),
    lock(value) {
      locked = value;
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
