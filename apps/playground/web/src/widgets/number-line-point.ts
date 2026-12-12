// A point placed on a number line (respond {mode: "point"}), or an inequality
// drawn on one ({mode: "inequality"}): the point is then a dot, open or
// filled, with a thick ray to one side, as Khan Academy's Perseus number line
// draws it. The point stops at the ticks and at `snapDivisions` equal places
// between two (2 when left out), as Perseus snaps it (snapNumLinePosition),
// and at `to`, where the line always has a tick. The agent finds the same
// places (apps/agent/src/aule_agent/board_answers/number_line.py) and scores
// the place, not the float.
//
// It is dragged, or tapped where it should go, anywhere in a band around the
// line at least 44 CSS pixels high on a phone; the arrow keys move it a place,
// Page Up and Page Down a tick, Home and End to the ends, and Enter sends it.
// An inequality has two buttons under the board, as Perseus's: one turns the
// ray to the other side, the other opens or fills the dot. With the tick
// controller (`divisionRange`) two more choose how many equal parts the line
// is cut into; its ticks are drawn again, and the point keeps to the nearest
// place of the new parts, as Perseus moves it. Nothing tells the student the
// point's number unless `showTooltips` asks for it: then it is written beside
// the point, and said, as the student moves it.

import { GREY, H, INK, W } from "../board-svg.ts";
import { inequality, scale } from "../visuals/number-line.ts";
import { numericLabel, places as decimals } from "../visuals/design.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";
export const SNAP_DIVISIONS = 2;
// The band a finger can grab, in drawing units: 104 of 800 is 47 CSS pixels on a 360-pixel phone.
export const BAND = 104;

export type Rel = "lt" | "le" | "ge" | "gt";
// Perseus's two buttons: one turns the ray to the other side, the other opens or fills the dot.
export const REVERSED: Readonly<Record<Rel, Rel>> = { lt: "gt", le: "ge", ge: "le", gt: "lt" };
export const TOGGLED: Readonly<Record<Rel, Rel>> = { lt: "le", le: "lt", ge: "gt", gt: "ge" };
// What an inequality is when first put down: a filled dot with its ray to the right, as Perseus's getStartUserInput.
export const START_REL: Rel = "ge";
const RELS: readonly string[] = Object.keys(REVERSED);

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
  // Measured from the last place before its rounding, which can move it by more
  // than this tolerance when the places are close: a line of 78 places from 9
  // to 9 + 7/3 has no 79th beside its end.
  if (visual.to - (visual.from + last * unit) > unit * 1e-9) places.push(visual.to);
  return { places, divisions };
}

/** The place nearest a number, as the point snaps to it. */
export function nearestPlace(places: readonly number[], value: number) {
  let best = 0;
  for (let k = 1; k < places.length; k++) if (Math.abs(places[k] - value) < Math.abs(places[best] - value)) best = k;
  return best;
}

/** How many parts a line with the tick controller starts cut into, as Perseus's numDivisions from its tickStep; null without one. */
export function startParts(visual: Visual<"number_line">) {
  return visual.respond?.divisionRange ? Math.round((visual.to - visual.from) / visual.step) : null;
}

/** The line cut into `parts` equal parts, or as it is drawn when `parts` is null. */
export function cut(visual: Visual<"number_line">, parts: number | null): Visual<"number_line"> {
  return parts === null ? visual : { ...visual, step: (visual.to - visual.from) / parts };
}

/**
 * Where the point lands when the line is cut into other parts, as Perseus's
 * snapNumLinePosition: kept on the line, then at the nearest of the new
 * places, a half rounded up as JavaScript's Math.round.
 */
export function resnap(places: readonly number[], value: number) {
  const unit = places[1] - places[0];
  const kept = Math.min(Math.max(value, places[0]), places[places.length - 1]);
  return Math.max(0, Math.min(places.length - 1, Math.round((kept - places[0]) / unit)));
}

/**
 * The point's number as the readout writes it: a short decimal in the
 * session's language, else the simplest fraction, as the tutor says it
 * (board_answers/number_line.py, `said`): a line in thirds reads 2/3.
 */
export function readout(value: number, language: string) {
  const short = Number(value.toFixed(4));
  if (Math.abs(short - value) < 1e-9) return numericLabel(short, language);
  for (let denominator = 2; denominator <= 1000; denominator++) {
    const numerator = Math.round(value * denominator);
    if (Math.abs(numerator / denominator - value) < 1e-9) return `${numerator}/${denominator}`;
  }
  return numericLabel(Number(value.toPrecision(6)), language);
}

export function mountNumberLinePoint(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"number_line">;
  const { svg } = host;
  if (!svg) throw new Error("number_line.point needs the drawing");
  const respond = visual.respond ?? { mode: "point" };
  const drawsInequality = respond.mode === "inequality";
  const range = respond.divisionRange ?? null;
  const { left, right, y, x } = lineGeometry(visual);
  const document = svg.ownerDocument;
  const element = (name: string, attributes: Record<string, string | number>) => {
    const made = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };
  const kept = host.state;
  let parts = startParts(visual);
  if (range && typeof kept?.divisions === "number" && kept.divisions >= range[0] && kept.divisions <= range[1]) parts = kept.divisions;
  let { places, divisions } = snapPlaces(cut(visual, parts));
  let rel: Rel = typeof kept?.rel === "string" && RELS.includes(kept.rel) ? kept.rel as Rel : START_REL;
  // Where the point starts: the student's own when the board is drawn again,
  // else respond.initialX, as Perseus starts it; else nowhere until they put it.
  const from = typeof kept?.value === "number" ? kept.value : respond.initialX;
  let place: number | null = typeof from === "number" ? nearestPlace(places, from) : null;
  let locked = false;
  let dragging: number | null = null;

  const layer = element("g", {
    class: "board-answer-line", role: "slider", tabindex: 0,
    "aria-orientation": "horizontal", "aria-valuemin": visual.from, "aria-valuemax": visual.to,
    "aria-label": host.say(drawsInequality ? "session.answer_inequality" : "session.answer_point"),
    style: "touch-action: none; outline: none",
  });
  // Transparent, so the ink below still reads; .board-hit takes the pointer anywhere in it.
  const band = element("rect", { class: "board-hit", x: left - 24, y: y - BAND / 2, width: right - left + 48, height: BAND, fill: "transparent" });
  const focus = element("rect", {
    x: left - 20, y: y - BAND / 2 + 4, width: right - left + 40, height: BAND - 8, rx: 10,
    fill: "none", stroke: INK, "stroke-width": 3, "stroke-dasharray": "8 6", visibility: "hidden", "pointer-events": "none",
  });
  // A ring with a dot, unlike the solid dots of `marks`; grey on its rim so it reads over a tick.
  // An inequality's dot and ray are the renderer's own (visuals/number-line.ts), drawn in `set`.
  const point = element("g", { "pointer-events": "none", visibility: "hidden" });
  if (!drawsInequality) {
    point.append(
      element("circle", { r: 15, fill: "#fff", stroke: INK, "stroke-width": 5 }),
      element("circle", { r: 5, fill: INK }),
      element("circle", { r: 19, fill: "none", stroke: GREY, "stroke-width": 2 }),
    );
  }
  const set = element("g", { "pointer-events": "none" });
  const number = element("text", { "font-size": 30, "font-weight": 700, "text-anchor": "middle", "pointer-events": "none" });
  layer.append(band, focus, set, point, number);
  svg.append(layer);

  // The ticks the line is drawn with, to put back when the widget goes.
  const ticks = svg.querySelector("[data-ticks]");
  const drawn = ticks?.innerHTML ?? "";

  const page = host.panel.ownerDocument;
  const button = (key: string, act: () => void, label?: string) => {
    const made = page.createElement("button");
    made.type = "button";
    made.className = "choice-option";
    made.textContent = label ?? host.say(key);
    if (label !== undefined) made.setAttribute("aria-label", host.say(key));
    made.addEventListener("click", () => {
      if (locked) return;
      act();
      show();
      host.changed();
    });
    return made;
  };
  const controls: HTMLElement[] = [];
  const reverse = drawsInequality ? button("session.answer_reverse", () => { rel = REVERSED[rel]; }) : null;
  const open = drawsInequality ? button("session.answer_open", () => { rel = TOGGLED[rel]; }) : null;
  if (reverse && open) controls.push(group("session.answer_inequality", reverse, open));
  const count = page.createElement("output");
  const fewer = range ? button("session.answer_fewer", () => recut(-1), "−") : null;
  const more = range ? button("session.answer_more", () => recut(1), "+") : null;
  if (fewer && more) controls.push(group("session.answer_parts_label", fewer, count, more));
  host.panel.append(...controls);

  function group(key: string, ...members: HTMLElement[]) {
    const made = page.createElement("div");
    made.className = "choices-options board-answer-options number-line-controls";
    made.setAttribute("role", "group");
    made.setAttribute("aria-label", host.say(key));
    made.append(...members);
    return made;
  }

  // The student cut the line into one part more or fewer: its ticks are drawn
  // again and the point moves to the nearest place of the new parts.
  function recut(change: number) {
    if (!range || parts === null) return;
    const next = Math.max(range[0], Math.min(range[1], parts + change));
    if (next === parts) return;
    const value = place === null ? null : places[place];
    parts = next;
    ({ places, divisions } = snapPlaces(cut(visual, parts)));
    if (value !== null) place = resnap(places, value);
    redraw();
  }

  function redraw() {
    if (!ticks || parts === null) return;
    const line = cut(visual, parts);
    // A step no short decimal writes, a third, labels only the two ends; every
    // tick still stands, and the readout and the tutor say its fraction.
    const labelled = decimals(line.step) <= 4 ? line : { ...line, labelTicks: false };
    ticks.innerHTML = scale(labelled, { top: visual.title ? 58 : 20, language: host.language }).body;
  }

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
    const placed = place !== null;
    point.setAttribute("visibility", placed && !drawsInequality ? "visible" : "hidden");
    set.innerHTML = "";
    number.textContent = "";
    if (place !== null) {
      const at = x(places[place]);
      point.setAttribute("transform", `translate(${at} ${y})`);
      layer.setAttribute("aria-valuenow", String(places[place]));
      let said = describe(place);
      if (respond.showTooltips) {
        // Beside the point, above the line, where the tick labels are not.
        const written = readout(places[place], host.language);
        number.textContent = written;
        number.setAttribute("x", String(Math.min(Math.max(at, 48), W - 48)));
        number.setAttribute("y", String(y - 36));
        said = `${written}, ${said}`;
      }
      if (drawsInequality) {
        const drawing = inequality({ rel }, at, y);
        set.innerHTML = drawing.body;
        said = host.say(drawing.said, { place: said });
      }
      layer.setAttribute("aria-valuetext", said);
    } else {
      layer.removeAttribute("aria-valuenow");
      layer.setAttribute("aria-valuetext", host.say("session.answer_point_empty"));
    }
    layer.setAttribute("aria-disabled", String(locked));
    open?.setAttribute("aria-pressed", String(rel === "lt" || rel === "gt"));
    count.textContent = parts === null ? "" : host.say("session.answer_parts", { parts });
    for (const control of [reverse, open, fewer, more]) if (control) control.disabled = locked;
    if (fewer && more && range && parts !== null) {
      fewer.disabled ||= parts <= range[0];
      more.disabled ||= parts >= range[1];
    }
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
  if (parts !== startParts(visual)) redraw();
  show();

  return {
    state: () => (place === null ? null : {
      value: places[place],
      ...(drawsInequality ? { rel } : {}),
      ...(parts === null ? {} : { divisions: parts }),
    }),
    lock(value) {
      locked = value;
      dragging = null;
      show();
    },
    destroy() {
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
      layer.remove();
      for (const control of controls) control.remove();
      if (ticks) ticks.innerHTML = drawn;
    },
  };
}
