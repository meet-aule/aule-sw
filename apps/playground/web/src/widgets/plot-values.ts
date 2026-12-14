// Values set on a plot (respond {mode: "values"}), as on Khan Academy's
// Perseus plotter. A bar or a point is dragged to its height and stops at
// `snapsPerLine` equal places between two lines of the scale (2 when left
// out); a column of pictures or dots is tapped at the height it should reach,
// a picture or a dot at a time, and under the axis to empty it. The agent
// finds the same places (apps/agent/src/aule_agent/board_answers/plot.py) and
// scores them exactly.
//
// The whole plot is one band to touch, far over 44 CSS pixels each way on a
// phone: a tap or a drag sets the nearest category, as Perseus's mobile plot.
// Each category is a slider for the keyboard: ← and → go from one to the
// next, ↑ and ↓ move a place, Page Up and Page Down a line, Home and End to 0
// and the top, and Enter sends. Under the board, «◀ − name + ▶» buttons (the
// page's 56-pixel answer buttons) do the same for a finger the plot is too
// small for. The scale is the drawing's own, so it stays put while values change.

import { GREY, holdTouch, INK, numericLabel } from "../board-svg.ts";
import { plotDrawing, plotLayout, scaleOf, TILED } from "../visuals/plot.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";
export const SNAPS_PER_LINE = 2;

/** Where a value stops: place k is k × unit, from 0 up to the top of the scale. */
export function plotPlaces(visual: Visual<"plot">) {
  const { step, lines } = scaleOf(visual);
  const per = TILED.includes(visual.chart) ? 1 : visual.respond?.snapsPerLine ?? SNAPS_PER_LINE;
  const unit = step / per;
  const last = lines * per;
  return {
    unit, last,
    // Ten decimals keep a value within the tutor's tolerance (1e-9) and drop
    // a float's noise: 0.1 × 3 is sent as 0.3.
    value: (k: number) => Number((k * unit).toFixed(10)),
    nearest: (value: number) => Math.max(0, Math.min(last, Math.round(value / unit))),
  };
}

export function mountPlotValues(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"plot">;
  const { svg } = host;
  const drawing = svg?.querySelector<SVGGElement>("g.plot");
  if (!svg || !drawing) throw new Error("plot.values needs the drawing");
  const frame = { top: Number(drawing.getAttribute("data-top")), language: host.language };
  const layout = plotLayout(visual, frame);
  const { left, right, slot, at, base, plotTop, tile, y, highest } = layout;
  const places = plotPlaces(visual);
  const histogram = visual.chart === "histogram";
  const tiled = TILED.includes(visual.chart);
  const columns = visual.values.length;
  // A histogram's bar stands between two edges; every other mark over its category.
  const middle = (i: number) => (histogram ? at(i) + slot / 2 : at(i));
  const name = (i: number) => numericLabel(histogram ? `${visual.categories[i]}–${visual.categories[i + 1]}` : visual.categories[i], host.language);

  const restored = Array.isArray(host.state?.values) && host.state.values.length === columns
    && host.state.values.every((value) => typeof value === "number") ? host.state.values as number[] : null;
  const ks = (restored ?? visual.values).map(places.nearest);
  let touched = restored !== null;
  let active = 0;
  let locked = false;
  let dragging: { pointer: number; column: number } | null = null;

  const document = svg.ownerDocument;
  const element = (tag: string, attributes: Record<string, string | number>) => {
    const made = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };

  const layer = element("g", { class: "board-answer-plot", role: "group", "aria-label": host.say("session.answer_plot"), style: "touch-action: none" });
  // Transparent, so the ink below still reads; .board-hit takes the pointer anywhere
  // over the plot, and just under its axis, where a column empties.
  const band = element("rect", {
    class: "board-hit", x: left, y: plotTop - 16, width: right - left, height: base - plotTop + 40, fill: "transparent",
  });
  layer.append(band);
  const sliders = Array.from({ length: columns }, (_, i) => {
    const slider = element("g", {
      role: "slider", tabindex: i === 0 ? 0 : -1, "aria-orientation": "vertical",
      "aria-valuemin": 0, "aria-valuemax": highest, "pointer-events": "none", style: "outline: none",
    });
    const width = histogram ? slot : Math.min(slot * 0.7, 64);
    const focus = element("rect", {
      x: middle(i) - slot / 2 + 3, y: plotTop - 12, width: slot - 6, height: base - plotTop + 18, rx: 8,
      fill: "none", stroke: INK, "stroke-width": 3, "stroke-dasharray": "8 6", visibility: "hidden",
    });
    // A grip on the bar's top, a ring round the point, or grey dots where pictures or dots can go.
    const grip = tiled ? element("g", {}) : visual.chart === "line"
      ? element("circle", { r: 13, fill: "none", stroke: INK, "stroke-width": 3 })
      : element("rect", { x: -Math.min(width, 64) / 2, y: -7, width: Math.min(width, 64), height: 14, rx: 7, fill: "#fff", stroke: INK, "stroke-width": 3 });
    slider.append(focus, grip);
    layer.append(slider);
    return { slider, focus, grip };
  });
  svg.append(layer);

  const values = () => ks.map(places.value);

  function show() {
    drawing!.innerHTML = plotDrawing(visual, values(), frame).inner;
    sliders.forEach(({ slider, focus, grip }, i) => {
      const value = places.value(ks[i]);
      slider.setAttribute("aria-valuenow", String(value));
      slider.setAttribute("aria-valuetext", `${name(i)}: ${numericLabel(value, host.language)}`);
      slider.setAttribute("aria-disabled", String(locked));
      slider.setAttribute("tabindex", i === active ? "0" : "-1");
      focus.setAttribute("visibility", i === active && layer.contains(document.activeElement) ? "visible" : "hidden");
      if (tiled) {
        grip.replaceChildren(...Array.from({ length: places.last - ks[i] }, (_, j) => element("circle", {
          cx: middle(i), cy: base - (ks[i] + j + 0.5) * tile, r: 3, fill: GREY,
        })));
      } else {
        grip.setAttribute("transform", `translate(${middle(i)} ${y(value)})`);
        grip.setAttribute("visibility", locked ? "hidden" : "visible");
      }
    });
    label.textContent = `${name(active)}: ${numericLabel(places.value(ks[active]), host.language)}`;
    for (const button of buttons) button.disabled = locked;
  }

  function set(column: number, k: number) {
    const place = Math.max(0, Math.min(places.last, k));
    active = column;
    if (locked || place === ks[column]) return show();
    ks[column] = place;
    touched = true;
    show();
    host.changed();
  }

  function choose(column: number, focus = true) {
    active = (column + columns) % columns;
    show();
    if (focus) (sliders[active].slider as SVGGElement).focus?.({ preventScroll: true });
  }

  // The pointer's place on the plot, in the drawing's units, through the SVG's own transform.
  function pointed(event: PointerEvent) {
    const screen = svg?.getScreenCTM();
    if (!screen) return null;
    const { a, b, c, d, e, f } = screen.inverse();
    const x = a * event.clientX + c * event.clientY + e;
    const y = b * event.clientX + d * event.clientY + f;
    const column = Math.max(0, Math.min(columns - 1, Math.floor((x - left - (histogram ? slot / 2 : 0)) / slot)));
    // A tile sets its column's height to it, as Perseus's tiles; under the axis, none.
    const k = tiled ? (y >= base ? 0 : Math.floor((base - y) / tile) + 1)
      : Math.round(((base - y) / (base - plotTop)) * places.last);
    return { column, k };
  }

  // The panel: ◀ − name + ▶, as the page's answer buttons.
  const panel = document.createElement("div");
  panel.className = "choices-options board-answer-plot";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", host.say("session.answer_plot"));
  const button = (text: string, key: string, act: () => void) => {
    const made = document.createElement("button");
    made.type = "button";
    made.className = "choice-option";
    made.style.minWidth = "56px";
    made.textContent = text;
    made.setAttribute("aria-label", host.say(key));
    made.addEventListener("click", act);
    return made;
  };
  const buttons = [
    button("◀", "session.answer_plot_previous", () => choose(active - 1, false)),
    button("−", "session.answer_plot_less", () => set(active, ks[active] - 1)),
    button("+", "session.answer_plot_more", () => set(active, ks[active] + 1)),
    button("▶", "session.answer_plot_next", () => choose(active + 1, false)),
  ];
  const label = document.createElement("output");
  label.className = "choices-note";
  label.setAttribute("aria-live", "polite");
  panel.append(buttons[0], buttons[1], label, buttons[2], buttons[3]);
  host.panel.append(panel);

  const per = tiled ? 1 : visual.respond?.snapsPerLine ?? SNAPS_PER_LINE;
  const listeners: [EventTarget, string, (event: Event) => void][] = [
    [layer, "pointerdown", (event) => {
      const pointer = event as PointerEvent;
      if (locked || (pointer.pointerType === "mouse" && pointer.button !== 0)) return;
      const hit = pointed(pointer);
      if (!hit) return;
      pointer.preventDefault();
      // Perseus keeps a drag on the bar it started on.
      dragging = { pointer: pointer.pointerId, column: hit.column };
      try {
        // The drag goes on when the finger leaves the band.
        layer.setPointerCapture(pointer.pointerId);
      } catch {
        // A pointer the browser no longer has: the tap still sets the value.
      }
      (sliders[hit.column].slider as SVGGElement).focus?.({ preventScroll: true });
      set(hit.column, hit.k);
    }],
    [layer, "pointermove", (event) => {
      const pointer = event as PointerEvent;
      if (dragging?.pointer !== pointer.pointerId) return;
      const hit = pointed(pointer);
      if (hit) set(dragging.column, hit.k);
    }],
    [layer, "pointerup", () => { dragging = null; }],
    [layer, "pointercancel", () => { dragging = null; }],
    [layer, "keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      const moves: Record<string, number> = { ArrowUp: 1, ArrowDown: -1, PageUp: per, PageDown: -per };
      if (key in moves) set(active, ks[active] + moves[key]);
      else if (key === "Home") set(active, 0);
      else if (key === "End") set(active, places.last);
      else if (key === "ArrowLeft" || key === "ArrowRight") choose(active + (key === "ArrowRight" ? 1 : -1));
      else if (key === "Enter") host.submit();
      else if (key !== " ") return;
      // Space on the board must not also start push-to-talk; arrows must not scroll.
      event.preventDefault();
      event.stopPropagation();
    }],
    [layer, "focusin", () => show()],
    [layer, "focusout", () => queueMicrotask(show)],
  ];
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener);
  // A finger on the plot sets a bar and drags it; the style's touch-action does not reach an SVG's children.
  const release = holdTouch(svg, "g.board-answer-plot", () => locked);
  show();

  return {
    state: () => (touched ? { values: values() } : null),
    lock(value) {
      locked = value;
      dragging = null;
      show();
    },
    destroy() {
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
      release();
      layer.remove();
      panel.remove();
    },
  };
}
