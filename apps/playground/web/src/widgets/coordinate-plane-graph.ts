// A graph drawn on a coordinate plane (respond {mode}: one of Perseus's graph
// types). The student taps the grid to put down the graph's points, in the
// order it takes them, and drags any of them on; each stops on the plane's
// snapStep, as Perseus's points snap, and never where the graph would stop
// being one (two points of a line on top of each other, a point on an
// asymptote). An exponential's or a logarithm's asymptote is dragged by its
// handle at the grid's edge. The keyboard does all of it: the arrows move a
// cursor on the grid, Space puts a point down or picks one up and puts it
// back, Delete takes one away, Page Up and Page Down move the asymptote, and
// Enter sends. The grid is a finger's band anywhere on it.
//
// Where a point is, is said as the drawing says it (by the axes' ticks), and
// as coordinates only when the plane writes them (plane.showTooltips): the
// student reads them off the axes, as in Perseus without tooltips.

import { GREY, H, holdTouch, INK, W } from "../board-svg.ts";
import { FINGER, rounded as r, SPACE } from "../visuals/design.ts";
import { clipOf, writing } from "../visuals/coordinate-plane.ts";
import { allowed, counts, drawGraph, graphRespond, MODES, snapped, snapStep } from "../visuals/plane-graph.ts";
import { geometry, SIZE, written } from "../visuals/plane.ts";

import type { AnswerHost, AnswerWidget, MountWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";
import type { GraphRespond } from "../visuals/plane-graph.ts";
import type { Coordinates, Geometry } from "../visuals/plane.ts";

const SVG = "http://www.w3.org/2000/svg";
// A finger reaches a point from this far, in drawing units: half a finger's
// band (visuals/design.ts), a 44-pixel target round it on the smallest phone.
export const REACH = FINGER / 2;

/**
 * Where renderVisual drew this plane in `svg`: under its title, which takes one
 * line or two, so the drawing says where it laid the plane out (data-top).
 */
export function planeGeometry(visual: Visual<"coordinate_plane">, svg: Element | null, language?: string): Geometry {
  const top = Number(svg?.querySelector(".plane-paper")?.getAttribute("data-top"));
  return geometry(visual.plane, Number.isFinite(top) && top > 0 ? top : SPACE.edge, language);
}

/** A board position (drawing units) as the place a point there would stop at. */
export function placeAt(visual: Visual<"coordinate_plane">, g: Geometry, [bx, by]: Coordinates): Coordinates {
  const [[x0], [y0]] = g.settings.range;
  const step = snapStep(visual.plane);
  return [
    snapped(x0 + (bx - g.plot.left) / g.sx, step[0], g.settings.range[0]),
    snapped(y0 + (g.plot.bottom - by) / g.sy, step[1], g.settings.range[1]),
  ];
}

function on(raw: unknown, visual: Visual<"coordinate_plane">, g: Geometry): Coordinates | null {
  if (!Array.isArray(raw) || raw.length !== 2 || !raw.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const step = snapStep(visual.plane);
  const p: Coordinates = [snapped(raw[0], step[0], g.settings.range[0]), snapped(raw[1], step[1], g.settings.range[1])];
  return Math.abs(p[0] - raw[0]) < 1e-9 && Math.abs(p[1] - raw[1]) < 1e-9 ? p : null;
}

export function mountPlaneGraph(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"coordinate_plane">;
  const respond = graphRespond(visual.respond) as GraphRespond;
  const { svg } = host;
  if (!svg || !respond) throw new Error("a coordinate plane's graph needs its drawing");
  const g = planeGeometry(visual, svg, host.language);
  const step = snapStep(visual.plane);
  const { least, most } = counts(respond);
  const { mode } = respond;
  const curved = mode === "exponential" || mode === "logarithm";
  // An exponential's asymptote is a y, a logarithm's an x: 0, or the middle of the plane when 0 is off it.
  const axis = mode === "exponential" ? 1 : 0;
  const range = g.settings.range[axis];
  const document = svg.ownerDocument;
  const element = (name: string, attributes: Record<string, string | number>) => {
    const made = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };

  let points: Coordinates[] = [];
  let asymptote: number | null = curved ? snapped(range[0] <= 0 && range[1] >= 0 ? 0 : (range[0] + range[1]) / 2, step[axis], range) : null;
  if (host.state && Array.isArray(host.state.coords)) {
    const kept = host.state.coords.map((p) => on(p, visual, g));
    const line = curved && typeof host.state.asymptote === "number" ? host.state.asymptote : asymptote;
    if (kept.length <= most && kept.every((p): p is Coordinates => p !== null) && allowed(mode, kept, line)) {
      points = kept;
      asymptote = line;
    }
  }
  let touched = points.length > 0;
  let cursor: Coordinates = points[0] ?? placeAt(visual, g, [(g.plot.left + g.plot.right) / 2, (g.plot.top + g.plot.bottom) / 2]);
  let grabbed: number | null = null;
  let dragging: { pointer: number; what: number | "asymptote" } | null = null;
  let locked = false;
  let focused = false;
  let moved: number | null = null;

  const { id: clip, def } = clipOf(g);
  const layer = element("g", {
    class: "board-answer-plane", role: "application", tabindex: 0,
    "aria-roledescription": host.say("session.answer_plane_role"),
    "aria-label": host.say("session.answer_plane"),
    style: "touch-action: none; outline: none",
  });
  // Transparent over the grid and a reach round it, so the ink below reads and any place on it takes a finger.
  const band = element("rect", {
    class: "board-hit", x: Math.max(0, g.plot.left - REACH / 2), y: Math.max(0, g.plot.top - REACH / 2),
    width: Math.min(W, g.plot.right + REACH / 2) - Math.max(0, g.plot.left - REACH / 2),
    height: Math.min(H, g.plot.bottom + REACH / 2) - Math.max(0, g.plot.top - REACH / 2), fill: "transparent",
  });
  const drawing = element("g", { "pointer-events": "none" });
  layer.append(band, drawing);
  svg.append(layer);

  // What to do next, for every student, in the caption under the board; where
  // the cursor is, for a screen reader only. The visible line never changes
  // with focus, so the buttons under it stay where a finger is about to tap.
  const status = document.createElement("p");
  status.className = "board-answer-status";
  status.setAttribute("aria-live", "polite");
  const position = document.createElement("p");
  position.className = "sr-only";
  // Hidden by itself too: wherever the widget is drawn, it never takes room.
  position.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
  position.setAttribute("aria-live", "polite");
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "ink-link board-answer-remove";
  remove.textContent = host.say("session.answer_plane_remove");
  host.panel.append(status, position, remove);

  const place = (n: number, which: 0 | 1) => {
    const ticks = g.ticks[which];
    const at = ticks.findIndex((t) => Math.abs(t - n) < g.settings.step[which] * 1e-9);
    if (at >= 0) return host.say("session.board_plane_at", { tick: at + 1 });
    const after = ticks.filter((t) => t < n).length;
    return host.say("session.board_plane_between", { before: after, after: after + 1 });
  };
  const [xName, yName] = g.settings.labels;
  const where = ([x, y]: Coordinates) => visual.plane?.showTooltips
    ? host.say("session.board_plane_coords", { x: written(x, host.language), y: written(y, host.language) })
    : host.say("session.board_plane_place", { x: xName || "x", y: yName || "y", xplace: place(x, 0), yplace: place(y, 1) });
  const at = (p: Coordinates) => points.findIndex((q) => q[0] === p[0] && q[1] === p[1]);

  function say() {
    status.textContent = points.length < least
      ? host.say("session.answer_plane_place", { n: points.length + 1, total: least })
      : host.say(points.length < most ? "session.answer_plane_more" : "session.answer_plane_move");
    const here = at(cursor);
    position.textContent = !focused ? "" : here >= 0
      ? host.say(grabbed === here ? "session.answer_plane_holding" : "session.answer_plane_on_point", { n: here + 1, place: where(cursor) })
      : where(cursor);
  }

  function show() {
    let out = def + drawGraph(g, respond, points, asymptote, clip, host.language);
    if (curved && asymptote !== null) {
      // The asymptote's handle, at the grid's edge, a finger's size.
      const [hx, hy] = mode === "exponential" ? [g.plot.right, g.y(asymptote)] : [g.x(asymptote), g.plot.top];
      out += `<rect x="${r(hx - 9)}" y="${r(hy - 9)}" width="18" height="18" transform="rotate(45 ${r(hx)} ${r(hy)})" fill="${GREY}" stroke="${INK}" stroke-width="2"/>`;
    }
    points.forEach(([x, y], i) => {
      const [cx, cy] = [g.x(x), g.y(y)];
      const active = grabbed === i || dragging?.what === i;
      // A ring with a dot, unlike the solid dots of the fixed figures; grey round it so it reads over a line.
      out += `<g transform="translate(${r(cx)} ${r(cy)})"><circle r="${active ? 17 : 14}" fill="#fff" stroke="${INK}" stroke-width="${active ? 6 : 5}"/><circle r="5" fill="${INK}"/><circle r="${active ? 21 : 18}" fill="none" stroke="${GREY}" stroke-width="2"/></g>`;
    });
    if (visual.plane?.showTooltips && moved !== null && points[moved]) {
      const [x, y] = points[moved];
      const text = host.language === "en" ? `(${written(x, "en")}, ${written(y, "en")})` : `(${written(x, host.language)}; ${written(y, host.language)})`;
      out += writing(g.x(x) + 22, g.y(y) - 22, text, SIZE.medium, { fill: INK });
    }
    if (focused) {
      out += `<rect x="${r(g.plot.left - 6)}" y="${r(g.plot.top - 6)}" width="${r(g.plot.right - g.plot.left + 12)}" height="${r(g.plot.bottom - g.plot.top + 12)}" rx="8" fill="none" stroke="${INK}" stroke-width="3" stroke-dasharray="8 6"/>`;
      out += `<rect x="${r(g.x(cursor[0]) - 22)}" y="${r(g.y(cursor[1]) - 22)}" width="44" height="44" rx="6" fill="none" stroke="${INK}" stroke-width="3" stroke-dasharray="6 4"/>`;
    }
    drawing.innerHTML = out;
    layer.setAttribute("aria-disabled", String(locked));
    remove.disabled = locked || points.length === 0;
    say();
  }

  function changed() {
    touched = true;
    show();
    host.changed();
  }

  /** Puts point `i` (or a new one, when `i` is the count) at `p`, if the graph stays one. */
  function put(i: number, p: Coordinates) {
    const next = points.slice();
    next[i] = p;
    if (locked || (points[i] && points[i][0] === p[0] && points[i][1] === p[1]) || !allowed(mode, next, asymptote)) return false;
    points = next;
    moved = i;
    changed();
    return true;
  }

  function moveAsymptote(value: number) {
    const line = snapped(value, step[axis], range);
    if (locked || line === asymptote || !allowed(mode, points, line)) return;
    asymptote = line;
    changed();
  }

  function take(i: number) {
    if (locked || i < 0 || i >= points.length) return;
    points = points.filter((_, k) => k !== i);
    grabbed = null;
    moved = null;
    changed();
  }

  // The pointer's place on the drawing, through the SVG's own transform.
  function boardAt(event: PointerEvent): Coordinates | null {
    const matrix = svg?.getScreenCTM();
    if (!matrix) return null;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [p.x, p.y];
  }

  function nearest([bx, by]: Coordinates) {
    let best = -1;
    let distance = REACH;
    points.forEach(([x, y], i) => {
      const d = Math.hypot(g.x(x) - bx, g.y(y) - by);
      if (d <= distance) [best, distance] = [i, d];
    });
    return best;
  }

  const listeners: [EventTarget, string, (event: Event) => void][] = [
    [layer, "pointerdown", (event) => {
      const pointer = event as PointerEvent;
      if (locked || (pointer.pointerType === "mouse" && pointer.button !== 0)) return;
      const board = boardAt(pointer);
      if (!board) return;
      pointer.preventDefault();
      layer.setPointerCapture?.(pointer.pointerId);
      (layer as SVGGElement).focus?.({ preventScroll: true });
      const p = placeAt(visual, g, board);
      const near = nearest(board);
      const handle: Coordinates | null = curved && asymptote !== null
        ? mode === "exponential" ? [g.plot.right, g.y(asymptote)] : [g.x(asymptote), g.plot.top]
        : null;
      // While the graph still takes points, a tap puts one down unless it is
      // on a point already; once all are down, a finger near one takes it.
      const exactly = at(p);
      if (near < 0 && handle && Math.hypot(handle[0] - board[0], handle[1] - board[1]) <= REACH) {
        dragging = { pointer: pointer.pointerId, what: "asymptote" };
      } else if (exactly >= 0 || (near >= 0 && points.length >= most)) {
        dragging = { pointer: pointer.pointerId, what: exactly >= 0 ? exactly : near };
      } else if (points.length < most) {
        if (put(points.length, p)) dragging = { pointer: pointer.pointerId, what: points.length - 1 };
      } else if (most === 1) {
        if (put(0, p)) dragging = { pointer: pointer.pointerId, what: 0 };
      }
      if (!dragging) return;
      cursor = typeof dragging.what === "number" ? points[dragging.what] : cursor;
      show();
    }],
    [layer, "pointermove", (event) => {
      const pointer = event as PointerEvent;
      if (!dragging || dragging.pointer !== pointer.pointerId) return;
      const board = boardAt(pointer);
      if (!board) return;
      if (dragging.what === "asymptote") {
        const [[x0], [y0]] = g.settings.range;
        moveAsymptote(mode === "exponential" ? y0 + (g.plot.bottom - board[1]) / g.sy : x0 + (board[0] - g.plot.left) / g.sx);
        return;
      }
      if (put(dragging.what, placeAt(visual, g, board))) cursor = points[dragging.what];
    }],
    [layer, "pointerup", () => { dragging = null; show(); }],
    [layer, "pointercancel", () => { dragging = null; show(); }],
    [layer, "keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      const arrows: Record<string, Coordinates> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
      if (key in arrows) {
        const [dx, dy] = arrows[key];
        const next: Coordinates = [snapped(cursor[0] + dx * step[0], step[0], g.settings.range[0]), snapped(cursor[1] + dy * step[1], step[1], g.settings.range[1])];
        // A point held moves with the cursor, where the graph lets it.
        if (grabbed === null || put(grabbed, next)) cursor = next;
        show();
      } else if (key === " ") {
        const here = at(cursor);
        if (grabbed !== null) grabbed = null;
        else if (here >= 0) grabbed = here;
        else if (points.length < most) put(points.length, cursor);
        else if (most === 1) put(0, cursor);
        show();
      } else if (key === "Delete" || key === "Backspace") {
        take(at(cursor) >= 0 ? at(cursor) : points.length - 1);
      } else if ((key === "PageUp" || key === "PageDown") && curved && asymptote !== null) {
        moveAsymptote(asymptote + (key === "PageUp" ? 1 : -1) * step[axis]);
      } else if (key === "Escape" && grabbed !== null) {
        grabbed = null;
        show();
      } else if (key === "Enter") host.submit();
      else return;
      // Space on the board must not also start push-to-talk; arrows must not scroll.
      event.preventDefault();
      event.stopPropagation();
    }],
    [layer, "focus", () => { focused = true; show(); }],
    [layer, "blur", () => { focused = false; grabbed = null; show(); }],
    [remove, "click", () => take(points.length - 1)],
  ];
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener);
  // A finger on the grid puts a point down and drags it; the style's touch-action does not reach an SVG's children.
  const release = holdTouch(svg, ".board-answer-plane", () => locked);
  show();

  return {
    state: () => {
      if (!touched || points.length === 0) return null;
      return curved ? { coords: points.map((p) => [...p]), asymptote } : { coords: points.map((p) => [...p]) };
    },
    lock(value) {
      locked = value;
      dragging = null;
      grabbed = null;
      show();
    },
    destroy() {
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
      release();
      layer.remove();
      status.remove();
      position.remove();
      remove.remove();
    },
  };
}

/** Every graph of the plane, for widgets/index.ts: «coordinate_plane.linear» and the rest. */
export const PLANE_WIDGETS: Readonly<Record<string, MountWidget>> = Object.fromEntries(
  MODES.map((mode) => [`coordinate_plane.${mode}`, mountPlaneGraph]),
);
