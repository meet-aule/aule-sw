// The ruler and the protractor on the live board: the student drags them, turns
// them and swings the protractor's arm, by pointer and by keyboard, as Khan
// Academy's Perseus measurer lets them be dragged and turned (its Ruler turns
// about one end by a handle at the other; its Protractor by a handle on the
// rim). Perseus's measurer says it is not accessible; here each tool is a
// focusable group that says where it is, and the arm is a slider that says
// its angle, which is also written by the protractor's centre.
//
// Nothing here is an answer: what the student measures they say aloud or
// write in an answer of its own. The tools are drawn again at each new place
// (measurer.ts), so their marks stay exact and their numbers upright. On the
// device, in the team's ink preview and in printed notes they are not
// mounted: there they lie where the tutor put them.
import { holdTouch } from "../board-svg.ts";
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { FINGER, H, INK, W } from "./design.ts";
import { boardTop } from "./index.ts";
import { mountReveals } from "./reveal.ts";
import { armMarkup, protractorMarkup, protractorPlace, protractorPoint, RULER_HEIGHT, rulerMarkup, rulerPlace } from "./measurer.ts";
import type { ProtractorPlace, RulerPlace } from "./measurer.ts";

const SVG = "http://www.w3.org/2000/svg";
// A grip is a finger's band across (design.ts).
export const GRIP = FINGER;
const STEP = 4, LEAP = 20, TURN = Math.PI / 180;

type Say = (key: string, values?: Record<string, string | number>) => string;
type Grip = "move" | "turn" | "turn-back" | "arm";
type GripShape = { name: Grip; shape: string; attributes: Record<string, string | number> };

const degreesOf = (angle: number) => Math.round(((-angle / TURN) % 360 + 360) % 360);
const clampX = (x: number) => Math.max(0, Math.min(W, x));
const clampY = (y: number) => Math.max(0, Math.min(H, y));
type At = { x: number; y: number };
/** How far the pointer turned about `pivot` going from `from` to `to`, in radians. */
const turnAbout = (pivot: At, from: At, to: At) =>
  Math.atan2(to.y - pivot.y, to.x - pivot.x) - Math.atan2(from.y - pivot.y, from.x - pivot.x);

function element(document: Document, name: string, attributes: Record<string, string | number>) {
  const made = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  return made;
}

/** A point of the board under the pointer, through the drawing's own scale. */
function boardPoint(svg: SVGSVGElement, event: PointerEvent) {
  const matrix = svg.getScreenCTM?.();
  if (!matrix) return null;
  const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  return { x: at.x, y: at.y };
}

/** One tool on the board: its ink drawn again at each place, and its grips and keys. */
function mountTool(svg: SVGSVGElement, group: SVGGElement, options: {
  draw: () => string;
  grips: () => GripShape[];
  drag: (grip: Grip, from: { x: number; y: number }, to: { x: number; y: number }) => void;
  key: (event: KeyboardEvent) => boolean;
  label: () => string;
}) {
  const document = svg.ownerDocument;
  group.replaceChildren();
  const ink = element(document, "g", { "pointer-events": "none" });
  const grips = element(document, "g", {});
  group.append(ink, grips);
  group.setAttribute("tabindex", "0");
  group.setAttribute("role", "group");
  group.setAttribute("style", "touch-action: none; cursor: move");
  let dragging: { pointer: number; grip: Grip; at: { x: number; y: number } } | null = null;

  function show() {
    ink.innerHTML = options.draw();
    const made = options.grips();
    grips.replaceChildren(
      ...made.map(({ name, shape, attributes }) =>
        element(document, shape, { ...attributes, "data-grip": name, class: "board-hit", fill: "transparent" })),
      // A grip that turns the tool shows as a ring where a finger takes it.
      ...made.filter(({ name }) => name !== "move").map(({ attributes }) => element(document, "circle", {
        class: "board-grip", cx: attributes.cx, cy: attributes.cy, r: 10, fill: "#fff", stroke: INK, "stroke-width": 3, "pointer-events": "none",
      })),
    );
    group.setAttribute("aria-label", options.label());
  }

  const listeners: [string, (event: Event) => void][] = [
    ["pointerdown", (event) => {
      const pointer = event as PointerEvent;
      const grip = (pointer.target as Element | null)?.closest?.("[data-grip]")?.getAttribute("data-grip") as Grip | null;
      const at = boardPoint(svg, pointer);
      if (!grip || !at || (pointer.pointerType === "mouse" && pointer.button !== 0)) return;
      pointer.preventDefault();
      dragging = { pointer: pointer.pointerId, grip, at };
      group.setPointerCapture?.(pointer.pointerId);
      (group as SVGGElement).focus?.({ preventScroll: true });
    }],
    ["pointermove", (event) => {
      const pointer = event as PointerEvent;
      if (!dragging || dragging.pointer !== pointer.pointerId) return;
      const at = boardPoint(svg, pointer);
      if (!at) return;
      options.drag(dragging.grip, dragging.at, at);
      dragging.at = at;
      show();
    }],
    ["pointerup", () => { dragging = null; }],
    ["pointercancel", () => { dragging = null; }],
    ["keydown", (event) => {
      const keyed = event as KeyboardEvent;
      if (!options.key(keyed)) return;
      // Arrows must not scroll the page, nor Space start push-to-talk.
      keyed.preventDefault();
      keyed.stopPropagation();
      show();
    }],
  ];
  for (const [type, listener] of listeners) group.addEventListener(type, listener);
  show();
  return {
    show,
    destroy() {
      for (const [type, listener] of listeners) group.removeEventListener(type, listener);
    },
  };
}

/** Arrows move a place by STEP (LEAP with Shift); true when the key was one of them. */
function moved(event: KeyboardEvent, place: { x: number; y: number }) {
  const by = event.shiftKey ? LEAP : STEP;
  const moves: Record<string, [number, number]> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] };
  const move = moves[event.key];
  if (!move) return false;
  place.x = clampX(place.x + move[0]);
  place.y = clampY(place.y + move[1]);
  return true;
}

/** R turns a tool a degree anticlockwise, Shift+R clockwise, Page Up and Page Down fifteen. */
function turned(event: KeyboardEvent) {
  if (event.key === "r" || event.key === "R") return event.shiftKey ? TURN : -TURN;
  if (event.key === "PageUp") return -15 * TURN;
  if (event.key === "PageDown") return 15 * TURN;
  return 0;
}

function mountRuler(svg: SVGSVGElement, group: SVGGElement, visual: Visual, start: RulerPlace, say: Say) {
  const ruler = "ruler" in visual ? visual.ruler : undefined;
  if (!ruler) return null;
  const place = { ...start };
  const width = ruler.length * place.unit;
  const along = (distance: number, across = 0) => ({
    x: place.x + Math.cos(place.angle) * distance - Math.sin(place.angle) * place.side * across,
    y: place.y + Math.sin(place.angle) * distance + Math.cos(place.angle) * place.side * across,
  });
  return mountTool(svg, group, {
    draw: () => rulerMarkup(ruler, place),
    grips: (): GripShape[] => {
      // The body, widened to a finger's band; a grip at each end turns it about the other.
      const band = (GRIP - RULER_HEIGHT) / 2;
      const corners = [along(0, -band), along(width, -band), along(width, RULER_HEIGHT + band), along(0, RULER_HEIGHT + band)];
      // Just past each end, clear of the 0 and the last number.
      const end = along(width + 18, RULER_HEIGHT / 2), start = along(-18, RULER_HEIGHT / 2);
      return [
        { name: "move", shape: "path", attributes: { d: `M ${corners.map((p) => `${p.x} ${p.y}`).join(" L ")} Z` } },
        { name: "turn", shape: "circle", attributes: { cx: end.x, cy: end.y, r: GRIP / 2 } },
        { name: "turn-back", shape: "circle", attributes: { cx: start.x, cy: start.y, r: GRIP / 2 } },
      ];
    },
    drag(grip, from, to) {
      if (grip === "move") {
        place.x = clampX(place.x + to.x - from.x);
        place.y = clampY(place.y + to.y - from.y);
      } else if (grip === "turn") {
        place.angle += turnAbout(place, from, to);
      } else {
        // Turned about its far end, which stays where it is.
        const end = along(width);
        place.angle += turnAbout(end, from, to);
        place.x = end.x - Math.cos(place.angle) * width;
        place.y = end.y - Math.sin(place.angle) * width;
      }
    },
    key(event) {
      const turn = turned(event);
      if (turn) place.angle += turn;
      return Boolean(turn) || moved(event, place);
    },
    label: () => `${say("session.board_tool_ruler")}. ${say("session.board_tool_place", {
      x: Math.round(place.x), y: Math.round(place.y), degrees: degreesOf(place.angle),
    })}`,
  });
}

function mountProtractor(svg: SVGSVGElement, group: SVGGElement, visual: Visual, start: ProtractorPlace, say: Say) {
  const protractor = "protractor" in visual ? visual.protractor : undefined;
  if (!protractor) return null;
  const place = { ...start };
  let arm = protractor.arm ?? 0;
  const document = svg.ownerDocument;
  // The arm is a slider of its own, after the protractor in the tab order.
  const slider = element(document, "g", {
    class: "board-arm", role: "slider", tabindex: 0, "aria-valuemin": 0, "aria-valuemax": 180, "aria-orientation": "horizontal",
    "aria-label": say("session.board_tool_arm"), style: "touch-action: none; cursor: grab",
  });
  const tool = mountTool(svg, group, {
    draw: () => protractorMarkup(place),
    grips: (): GripShape[] => {
      const rim = (degrees: number) => protractorPoint(place, degrees, place.radius);
      const turn = protractorPoint(place, 170, place.radius - GRIP / 2);
      const sweep = place.side === 1 ? 1 : 0, r = place.radius;
      const half = `M ${rim(0).x} ${rim(0).y} A ${r} ${r} 0 0 ${sweep} ${rim(90).x} ${rim(90).y} A ${r} ${r} 0 0 ${sweep} ${rim(180).x} ${rim(180).y} Z`;
      return [
        { name: "move", shape: "path", attributes: { d: half } },
        { name: "turn", shape: "circle", attributes: { cx: turn.x, cy: turn.y, r: GRIP / 2 } },
      ];
    },
    drag(grip, from, to) {
      if (grip === "move") {
        place.x = clampX(place.x + to.x - from.x);
        place.y = clampY(place.y + to.y - from.y);
      } else {
        place.angle += turnAbout(place, from, to);
      }
      showArm();
    },
    key(event) {
      const turn = turned(event);
      if (turn) place.angle += turn;
      const done = Boolean(turn) || moved(event, place);
      if (done) showArm();
      return done;
    },
    label: () => `${say("session.board_tool_protractor")}. ${say("session.board_tool_place", {
      x: Math.round(place.x), y: Math.round(place.y), degrees: degreesOf(place.angle),
    })}`,
  });
  group.after(slider);

  function showArm() {
    const tip = protractorPoint(place, arm, place.radius + 16);
    slider.innerHTML = armMarkup(place, arm);
    slider.append(element(document, "circle", { cx: tip.x, cy: tip.y, r: GRIP / 2, class: "board-hit", fill: "transparent", "data-grip": "arm" }));
    slider.setAttribute("aria-valuenow", String(arm));
    slider.setAttribute("aria-valuetext", `${arm}°`);
  }

  // The arm's own angle from the protractor's 0, as the pointer turns it, within the half disc.
  function armAt(at: { x: number; y: number }) {
    const turn = (Math.atan2(at.y - place.y, at.x - place.x) - place.angle) * place.side;
    const degrees = Math.round((((turn / TURN) % 360) + 360) % 360);
    return degrees > 270 ? 0 : Math.min(180, degrees);
  }

  let dragging: number | null = null;
  const listeners: [string, (event: Event) => void][] = [
    ["pointerdown", (event) => {
      const pointer = event as PointerEvent;
      if (pointer.pointerType === "mouse" && pointer.button !== 0) return;
      pointer.preventDefault();
      pointer.stopPropagation();
      dragging = pointer.pointerId;
      slider.setPointerCapture?.(pointer.pointerId);
      (slider as SVGGElement).focus?.({ preventScroll: true });
    }],
    ["pointermove", (event) => {
      const pointer = event as PointerEvent;
      const at = dragging === pointer.pointerId ? boardPoint(svg, pointer) : null;
      if (!at) return;
      arm = armAt(at);
      showArm();
    }],
    ["pointerup", () => { dragging = null; }],
    ["pointercancel", () => { dragging = null; }],
    ["keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      const steps: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
      if (key in steps) arm = Math.max(0, Math.min(180, arm + steps[key]));
      else if (key === "Home" || key === "End") arm = key === "Home" ? 0 : 180;
      else if (key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      showArm();
    }],
  ];
  for (const [type, listener] of listeners) slider.addEventListener(type, listener);
  showArm();
  return {
    destroy() {
      tool.destroy();
      for (const [type, listener] of listeners) slider.removeEventListener(type, listener);
      slider.remove();
    },
  };
}

/**
 * Makes a drawing's ruler and protractor movable, when it has them. The
 * drawing must be the one renderVisual made of `visual`. Returns what takes
 * the controls off again; the tools stay drawn where they were left.
 */
export function mountMeasuring(svg: SVGSVGElement, visual: Visual, say: Say, language?: string) {
  // Where renderVisual started the drawing, under its title.
  const frame = { top: boardTop(visual, language), language };
  const mounted: { destroy(): void }[] = [];
  const ruler = svg.querySelector<SVGGElement>('[data-tool="ruler"]');
  const startRuler = ruler && rulerPlace(visual, frame);
  const movedRuler = ruler && startRuler && mountRuler(svg, ruler, visual, startRuler, say);
  if (movedRuler) mounted.push(movedRuler);
  const protractor = svg.querySelector<SVGGElement>('[data-tool="protractor"]');
  const startProtractor = protractor && protractorPlace(visual, frame);
  const movedProtractor = protractor && startProtractor && mountProtractor(svg, protractor, visual, startProtractor, say);
  if (movedProtractor) mounted.push(movedProtractor);
  // A drawing that is an image to a screen reader hides its controls; one with controls is a group.
  if (mounted.length) svg.setAttribute("role", "group");
  // A finger on a grip or on the arm drags it; the style's touch-action does not reach an SVG's children.
  if (mounted.length) mounted.push({ destroy: holdTouch(svg, "[data-tool] [data-grip], .board-arm") });
  return () => {
    for (const tool of mounted.splice(0)) tool.destroy();
  };
}

/**
 * What a drawing on the live board does on its own, apart from any answer:
 * what it keeps behind a tap opens (reveal.ts), asking Aule as the student
 * (`ask`), and its ruler and protractor move. Returns what takes it all off.
 */
export function mountControls(svg: SVGSVGElement, visual: Visual, { language, ask }: { language: string; ask: (question: string) => void }) {
  const say: Say = (key, values) => wordsIn(language, key, values);
  const undo = [mountReveals(svg, visual, ask), mountMeasuring(svg, visual, say, language)];
  return () => {
    for (const step of undo) step();
  };
}
