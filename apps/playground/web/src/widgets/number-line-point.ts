// A point placed on a number line (respond {mode: "point"}). The point stops
// at the ticks and at `snapDivisions` equal places between two (2 when left
// out), as Khan Academy's Perseus number line snaps it (snapNumLinePosition),
// and at `to`, where the line always has a tick. The agent finds the same
// places (apps/agent/src/aule_agent/board_answers/number_line.py) and scores
// the place, not the float.
//
// It is dragged, or tapped where it should go, anywhere in a band around the
// line at least 44 CSS pixels high on a phone; the arrow keys move it a place,
// Page Up and Page Down a tick, Home and End to the ends, and Enter sends it.
// Nothing tells the student its number while it moves: the line's labels are
// what they read, as in Perseus without tooltips.

import { GREY, H, INK, W } from "../board-svg.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";
export const SNAP_DIVISIONS = 2;
// The band a finger can grab, in drawing units: 104 of 800 is 47 CSS pixels on a 360-pixel phone.
export const BAND = 104;

/**
 * Where visuals.ts draws a number line (numberLine): from 50 to 750 across,
 * at 62% of the room under the title. test/board-answer.test.mjs draws lines
 * with renderVisual and checks every tick against this.
 */
export function lineGeometry(visual: Pick<Visual<"number_line">, "from" | "to" | "title">) {
  const top = visual.title ? 58 : 20;
  const left = 50, right = W - 50;
  const y = top + (H - top) * 0.62;
  return { left, right, y, x: (n: number) => left + ((n - visual.from) / (visual.to - visual.from)) * (right - left) };
}

/** The places the point stops at, left to right: place k is from + k × step / snapDivisions, and the last is `to`. */
export function snapPlaces(visual: Visual<"number_line">) {
  const divisions = visual.respond?.snapDivisions ?? SNAP_DIVISIONS;
  const unit = visual.step / divisions;
  const last = Math.floor((visual.to - visual.from) / unit + 1e-9);
  // Ten decimals keep a place within the tolerance the tutor matches it with
  // (1e-9) and drop a float's noise: 0.1 × 3 is sent as 0.3.
  const places = Array.from({ length: last + 1 }, (_, k) => Number((visual.from + k * unit).toFixed(10)));
  if (visual.to - places[places.length - 1] > unit * 1e-9) places.push(visual.to);
  return { places, divisions };
}

/** The place nearest a number, as the point snaps to it. */
export function nearestPlace(places: readonly number[], value: number) {
  let best = 0;
  for (let k = 1; k < places.length; k++) if (Math.abs(places[k] - value) < Math.abs(places[best] - value)) best = k;
  return best;
}

export function mountNumberLinePoint(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"number_line">;
  const { svg } = host;
  if (!svg) throw new Error("number_line.point needs the drawing");
  const { left, right, y, x } = lineGeometry(visual);
  const { places, divisions } = snapPlaces(visual);
  const document = svg.ownerDocument;
  const element = (name: string, attributes: Record<string, string | number>) => {
    const made = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };
  const start = host.state && typeof host.state.value === "number" ? nearestPlace(places, host.state.value) : null;
  let place: number | null = start;
  let locked = false;
  let dragging: number | null = null;

  const layer = element("g", {
    class: "board-answer-line", role: "slider", tabindex: 0,
    "aria-orientation": "horizontal", "aria-valuemin": visual.from, "aria-valuemax": visual.to,
    "aria-label": host.say("session.answer_point"),
    // As Modern Web Guidance's drag guide has a handle: no scrolling and no text selected while dragging.
    style: "touch-action: none; -webkit-user-select: none; user-select: none; outline: none",
  });
  // Transparent, so the ink below still reads; .board-hit takes the pointer anywhere in it.
  const band = element("rect", { class: "board-hit", x: left - 24, y: y - BAND / 2, width: right - left + 48, height: BAND, fill: "transparent" });
  // The keyboard's outline hugs the line and the point, above the tick labels.
  const focus = element("rect", {
    x: left - 24, y: y - 28, width: right - left + 48, height: 46, rx: 10,
    fill: "none", stroke: INK, "stroke-width": 3, "stroke-dasharray": "8 6", visibility: "hidden", "pointer-events": "none",
  });
  // A ring with a dot, unlike the solid dots of `marks`; grey on its rim so it reads over a tick.
  const point = element("g", { "pointer-events": "none", visibility: "hidden" });
  point.append(
    element("circle", { r: 15, fill: "#fff", stroke: INK, "stroke-width": 5 }),
    element("circle", { r: 5, fill: INK }),
    element("circle", { r: 19, fill: "none", stroke: GREY, "stroke-width": 2 }),
  );
  layer.append(band, focus, point);
  svg.append(layer);

  function describe(k: number) {
    // As visuals.ts says a mark's place: by its tick from the left, never its number.
    const tick = Math.floor(k / divisions) + 1;
    const part = k % divisions;
    if (part === 0 || k === places.length - 1) {
      return host.say("session.board_at_tick", { tick: k === places.length - 1 && part !== 0 ? tick + 1 : tick });
    }
    return host.say("session.answer_between", { tick, next: tick + 1, part, parts: divisions });
  }

  function show() {
    point.setAttribute("visibility", place === null ? "hidden" : "visible");
    if (place !== null) {
      point.setAttribute("transform", `translate(${x(places[place])} ${y})`);
      layer.setAttribute("aria-valuenow", String(places[place]));
      layer.setAttribute("aria-valuetext", describe(place));
    } else {
      layer.removeAttribute("aria-valuenow");
      layer.setAttribute("aria-valuetext", host.say("session.answer_point_empty"));
    }
    layer.setAttribute("aria-disabled", String(locked));
  }

  function move(to: number) {
    const k = Math.max(0, Math.min(places.length - 1, to));
    if (locked || k === place) return;
    place = k;
    show();
    host.changed();
  }

  // The pointer's place on the line: its x in the drawing's units, through the SVG's own transform.
  function placeAt(event: PointerEvent) {
    const screen = svg?.getScreenCTM();
    if (!screen) return null;
    const { a, c, e } = screen.inverse();
    const at = a * event.clientX + c * event.clientY + e;
    const value = visual.from + ((at - left) / (right - left)) * (visual.to - visual.from);
    return nearestPlace(places, value);
  }

  const listeners: [EventTarget, string, (event: Event) => void][] = [
    [layer, "pointerdown", (event) => {
      const pointer = event as PointerEvent;
      if (locked || (pointer.pointerType === "mouse" && pointer.button !== 0)) return;
      pointer.preventDefault();
      dragging = pointer.pointerId;
      try {
        // The drag goes on when the finger leaves the band.
        layer.setPointerCapture(pointer.pointerId);
      } catch {
        // A pointer the browser no longer has: the tap still places the point.
      }
      (layer as SVGGElement).focus?.({ preventScroll: true });
      const k = placeAt(pointer);
      if (k !== null) move(k);
    }],
    [layer, "pointermove", (event) => {
      const pointer = event as PointerEvent;
      if (dragging !== pointer.pointerId) return;
      const k = placeAt(pointer);
      if (k !== null) move(k);
    }],
    [layer, "pointerup", () => { dragging = null; }],
    [layer, "pointercancel", () => { dragging = null; }],
    [layer, "lostpointercapture", () => { dragging = null; }],
    [layer, "keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      const steps: Record<string, number> = {
        ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: divisions, PageDown: -divisions,
      };
      if (key in steps) move(place === null ? (steps[key] > 0 ? 0 : places.length - 1) : place + steps[key]);
      else if (key === "Home") move(0);
      else if (key === "End") move(places.length - 1);
      else if (key === "Enter") host.submit();
      else if (key !== " ") return;
      // Space on the board must not also start push-to-talk; arrows must not scroll.
      event.preventDefault();
      event.stopPropagation();
    }],
    [layer, "focus", () => focus.setAttribute("visibility", "visible")],
    [layer, "blur", () => focus.setAttribute("visibility", "hidden")],
  ];
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener);
  show();

  return {
    state: () => (place === null ? null : { value: places[place] }),
    lock(value) {
      locked = value;
      dragging = null;
      show();
    },
    destroy() {
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
      layer.remove();
    },
  };
}
