// Cards arranged on the board (respond {mode: "arrange"}): a sorter's cards
// put in order, an orderer's row built from its bank, a categorizer's cards
// put in boxes, a matcher's bottom row put under its partners. As in Khan
// Academy's Perseus, by dragging a card; and, for a finger or a switch that
// cannot drag, by tapping a card to pick it up and then the place it goes.
// The keyboard does the same: the arrow keys go from place to place, Space
// picks up and puts down, Delete takes a card out of a row or a box, Escape
// puts it back where it was, and Enter sends.
//
// The drawing is visuals/arrange.ts's, drawn again from the student's
// arrangement on every change in a layer of its own over the first one, which
// it hides; every card, place and box is a target at least 44 CSS pixels
// across on a 360-pixel phone. Nothing is sent until «Listo», and nothing is
// an answer before the student moves something, as Perseus's sorter waits
// for a change. The state holds the cards' own words; the tutor scores it
// (apps/agent/src/aule_agent/board_answers/arrange.py).

import { GREY, holdTouch, INK } from "../board-svg.ts";
import {
  ARRANGED, bankOrder, binHolds, categorizerScene, firstOrder, HIT, matcherScene, MOST, MOST_UPRIGHT, ordererScene, sorterScene,
} from "../visuals/arrange.ts";

import type { AnswerHost, AnswerState, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";
import type { Scene, Spot } from "../visuals/arrange.ts";

const SVG = "http://www.w3.org/2000/svg";
// A press that moves less than this, in drawing units, is a tap, not a drag.
const DRAG = 10;

/** One kind's arrangement: what it draws, what a tap does, and what it sends. */
interface Arrangement {
  scene(picked: string | null): Scene;
  /** Whether a card can be picked up from this spot. */
  holds(id: string): boolean;
  /** Puts the picked card at `to`; false when it cannot go there. */
  put(from: string, to: string): boolean;
  /** Takes the card at a spot out of its row or box; false when there is nowhere to take it. */
  remove(id: string): boolean;
  state(): AnswerState | null;
  note: string;
}

const at = (id: string) => Number(id.slice(1));

// The cards a state names, as indexes of `cards`: each text to the first card
// with it not yet taken, so two equal cards are told apart. Null when a text
// is not one of them.
function indexes(cards: readonly string[], texts: unknown, taken = new Set<number>()) {
  if (!Array.isArray(texts)) return null;
  const found: number[] = [];
  for (const text of texts) {
    const i = cards.findIndex((card, k) => card === text && !taken.has(k));
    if (i < 0) return null;
    taken.add(i);
    found.push(i);
  }
  return found;
}

function sorter(v: Visual<"sorter">, top: number, host: AnswerHost): Arrangement {
  const kept = indexes(v.cards, host.state?.cards);
  const order = kept && kept.length === v.cards.length ? kept : firstOrder(v.cards.length);
  let moved = Boolean(kept);
  return {
    scene: (picked) => sorterScene(v, { top, language: host.language }, order, picked),
    holds: () => true,
    put(from, to) {
      if (from === to) return false;
      // Into its place, the others closing up behind it, as Perseus's sortable list moves a card.
      order.splice(at(to), 0, ...order.splice(at(from), 1));
      moved = true;
      return true;
    },
    remove: () => false,
    state: () => (moved ? { cards: order.map((i) => v.cards[i]) } : null),
    note: "session.arrange_order",
  };
}

function orderer(v: Visual<"orderer">, top: number, host: AnswerHost): Arrangement {
  const most = v.layout === "vertical" ? MOST_UPRIGHT : MOST;
  // The bank has each card once, so a text names it; a row may use it again.
  const row = Array.isArray(host.state?.cards)
    ? host.state.cards.map((text) => v.cards.indexOf(String(text))).filter((i) => i >= 0).slice(0, most)
    : [];
  return {
    scene: (picked) => ordererScene(v, { top, language: host.language }, row, picked),
    holds: (id) => id[0] === "b" || (id[0] === "r" && at(id) < row.length),
    put(from, to) {
      if (to[0] === "b") return from[0] === "r" && this.remove(from);
      if (to[0] !== "r") return false;
      const place = Math.min(at(to), row.length);
      if (from[0] === "b") {
        if (row.length >= most) return false;
        row.splice(place, 0, at(from));
        return true;
      }
      if (at(from) === place) return false;
      row.splice(Math.min(place, row.length - 1), 0, ...row.splice(at(from), 1));
      return true;
    },
    remove(id) {
      if (id[0] !== "r" || at(id) >= row.length) return false;
      row.splice(at(id), 1);
      return true;
    },
    state: () => (row.length ? { cards: row.map((i) => v.cards[i]) } : null),
    note: "session.arrange_build",
  };
}

function categorizer(v: Visual<"categorizer">, top: number, host: AnswerHost): Arrangement {
  const bin: (number | null)[] = v.cards.map(() => null);
  const boxes = host.state?.bins;
  if (Array.isArray(boxes) && boxes.length === v.bins.length) {
    const taken = new Set<number>();
    boxes.forEach((box, b) => {
      for (const i of indexes(v.cards, box, taken) ?? []) bin[i] = b;
    });
  }
  const holds = binHolds(v.bins.length);
  const order = bankOrder(v);
  let touched = bin.some((b) => b !== null);
  return {
    scene: (picked) => categorizerScene(v, { top, language: host.language }, bin, picked),
    holds: (id) => id[0] === "c",
    put(from, to) {
      const card = at(from);
      // Dropped on a card in a box, it goes in that box.
      const box = to[0] === "x" ? at(to) : to[0] === "c" ? bin[at(to)] : to === "bank" ? null : undefined;
      if (box === undefined || box === bin[card]) return false;
      if (box !== null && bin.filter((b) => b === box).length >= holds) {
        host.panel.querySelector(".board-arrange-note")?.replaceChildren(host.say("session.arrange_full"));
        return false;
      }
      bin[card] = box;
      touched = true;
      return true;
    },
    remove(id) {
      if (id[0] !== "c" || bin[at(id)] === null) return false;
      bin[at(id)] = null;
      return true;
    },
    state: () => (touched
      ? { bins: v.bins.map((_, b) => order.filter((i) => bin[i] === b).map((i) => v.cards[i])) }
      : null),
    note: "session.arrange_sort",
  };
}

function matcher(v: Visual<"matcher">, top: number, host: AnswerHost): Arrangement {
  const lowerKept = indexes(v.right, host.state?.right);
  const upperKept = v.orderMatters ? indexes(v.left, host.state?.left) : null;
  const lower = lowerKept && lowerKept.length === v.right.length ? lowerKept : firstOrder(v.right.length);
  const upper = upperKept && upperKept.length === v.left.length ? upperKept : firstOrder(v.left.length);
  let moved = Boolean(lowerKept);
  return {
    scene: (picked) => matcherScene(v, { top, language: host.language }, upper, lower, picked),
    holds: () => true,
    put(from, to) {
      // Two cards of a row change places: a pair is made by swapping, not by pushing the row along.
      if (from === to || from[0] !== to[0]) return false;
      const row = from[0] === "t" ? upper : lower;
      [row[at(from)], row[at(to)]] = [row[at(to)], row[at(from)]];
      moved = true;
      return true;
    },
    remove: () => false,
    state: () => (moved
      ? { right: lower.map((i) => v.right[i]), ...(v.orderMatters ? { left: upper.map((i) => v.left[i]) } : {}) }
      : null),
    note: "session.arrange_match",
  };
}

function arrangement(host: AnswerHost, top: number): Arrangement {
  const v = host.visual;
  if (v.kind === "sorter") return sorter(v, top, host);
  if (v.kind === "orderer") return orderer(v, top, host);
  if (v.kind === "categorizer") return categorizer(v, top, host);
  if (v.kind === "matcher") return matcher(v, top, host);
  throw new Error(`${v.kind} takes no arrange answer`);
}

export function mountArrange(host: AnswerHost): AnswerWidget {
  const { svg } = host;
  if (!svg) throw new Error("arrange needs the drawing");
  // Where renderVisual starts a drawing: under the title when there is one.
  const cards = arrangement(host, host.visual.title ? 58 : 20);
  const document = svg.ownerDocument;
  const first = svg.querySelector<SVGGElement>(`.${ARRANGED}`);
  first?.setAttribute("visibility", "hidden");
  const layer = document.createElementNS(SVG, "g");
  layer.setAttribute("class", "board-answer-arrange");
  layer.setAttribute("role", "group");
  layer.setAttribute("aria-label", host.say("session.arrange_group"));
  layer.setAttribute("aria-description", host.say("session.arrange_keys"));
  svg.append(layer);
  const note = document.createElement("p");
  note.className = "choices-note board-arrange-note";
  note.setAttribute("role", "status");
  note.textContent = host.say(cards.note);
  host.panel.append(note);

  let picked: string | null = null;
  let locked = false;
  let focused: string | null = null;
  let spots: Spot[] = [];
  let press: { id: string; pointer: number; x: number; y: number; dragging: boolean } | null = null;

  function draw() {
    const scene = cards.scene(picked);
    spots = scene.spots;
    // Drawn again, the targets are new elements: the focus goes back to the one it was on.
    const within = layer.contains(document.activeElement);
    // Boxes and the bank under the cards, so a card in a box is what a tap there finds.
    const under = (spot: Spot) => spot.id === "bank" || spot.id[0] === "x";
    const ordered = [...spots.filter(under), ...spots.filter((spot) => !under(spot))];
    layer.innerHTML = scene.body + ordered.map((spot) => {
      const ring = `x="${spot.x - HIT}" y="${spot.y - HIT}" width="${spot.w + 2 * HIT}" height="${spot.h + 2 * HIT}"`;
      return `<g role="button" tabindex="0" data-spot="${spot.id}" aria-pressed="${picked === spot.id}" aria-disabled="${locked}" style="touch-action: none; outline: none">` +
        `<rect class="board-hit" ${ring} fill="transparent"/>` +
        `<rect class="board-arrange-focus" ${ring} rx="14" fill="none" stroke="${INK}" stroke-width="3" stroke-dasharray="8 6" visibility="hidden" pointer-events="none"/>` +
        "</g>";
    }).join("");
    for (const element of layer.querySelectorAll<SVGGElement>("[data-spot]")) {
      const spot = spots.find((s) => s.id === element.dataset.spot);
      if (spot) element.setAttribute("aria-label", spot.label);
    }
    if (within && focused) {
      const again = layer.querySelector<SVGGElement>(`[data-spot="${focused}"]`) ??
        layer.querySelector<SVGGElement>("[data-spot]");
      again?.focus({ preventScroll: true });
    }
  }

  function changed() {
    picked = null;
    note.textContent = host.say(cards.note);
    draw();
    host.changed();
  }

  // A tap, Space, or a drop without a drag: pick up, put down, or let go.
  function tap(id: string) {
    if (locked) return;
    if (picked === null) {
      if (cards.holds(id)) {
        picked = id;
        draw();
      }
      return;
    }
    if (picked === id) {
      picked = null;
      draw();
    } else if (cards.put(picked, id)) {
      changed();
    } else if (cards.holds(id)) {
      picked = id;
      draw();
    }
  }

  // Drawing units under a pointer, through the SVG's own transform.
  function point(event: PointerEvent) {
    const matrix = svg?.getScreenCTM();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : null;
  }

  // Where a dragged card is let go: the spot under it, else the nearest within a card's width.
  function dropAt(x: number, y: number, from: string) {
    const inside = spots.filter((s) => s.id !== from && x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h);
    const card = inside.find((s) => s.id[0] !== "x" && s.id !== "bank") ?? inside[0];
    if (card) return card.id;
    let best: Spot | null = null;
    let distance = 120;
    for (const s of spots) {
      if (s.id === from) continue;
      const d = Math.hypot(x - (s.x + s.w / 2), y - (s.y + s.h / 2));
      if (d < distance) [best, distance] = [s, d];
    }
    return best?.id ?? null;
  }

  // The dragged card follows the pointer as a copy of itself with the picked look.
  function follow(id: string, x: number, y: number) {
    const spot = spots.find((s) => s.id === id);
    let ghost = layer.querySelector<SVGGElement>(".board-arrange-ghost");
    if (!spot) return;
    if (!ghost) {
      ghost = document.createElementNS(SVG, "g");
      ghost.setAttribute("class", "board-arrange-ghost");
      ghost.setAttribute("pointer-events", "none");
      ghost.innerHTML = `<rect x="${spot.x}" y="${spot.y}" width="${spot.w}" height="${spot.h}" rx="12" fill="#fff" fill-opacity="0.9" stroke="${GREY}" stroke-width="4" stroke-dasharray="10 6"/>`;
      layer.append(ghost);
    }
    ghost.setAttribute("transform", `translate(${x - press!.x} ${y - press!.y})`);
  }

  const target = (event: Event) => (event.target as Element | null)?.closest?.<SVGGElement>("[data-spot]")?.dataset.spot ?? null;

  const listeners: [EventTarget, string, (event: Event) => void][] = [
    [layer, "pointerdown", (event) => {
      const pointer = event as PointerEvent;
      const id = target(event);
      if (locked || !id || (pointer.pointerType === "mouse" && pointer.button !== 0)) return;
      const at = point(pointer);
      if (!at) return;
      pointer.preventDefault();
      press = { id, pointer: pointer.pointerId, x: at.x, y: at.y, dragging: false };
      layer.setPointerCapture?.(pointer.pointerId);
    }],
    [layer, "pointermove", (event) => {
      const pointer = event as PointerEvent;
      if (!press || press.pointer !== pointer.pointerId) return;
      const at = point(pointer);
      if (!at) return;
      if (!press.dragging && Math.hypot(at.x - press.x, at.y - press.y) > DRAG && cards.holds(press.id)) {
        press.dragging = true;
        picked = press.id;
        draw();
      }
      if (press.dragging) follow(press.id, at.x, at.y);
    }],
    [layer, "pointerup", (event) => {
      const pointer = event as PointerEvent;
      if (!press || press.pointer !== pointer.pointerId) return;
      const { id, dragging } = press;
      press = null;
      if (!dragging) {
        focused = id;
        tap(id);
        return;
      }
      const at = point(pointer);
      const to = at && dropAt(at.x, at.y, id);
      if (to && cards.put(id, to)) {
        focused = to;
        changed();
      } else {
        picked = null;
        draw();
      }
    }],
    [layer, "pointercancel", () => {
      if (press?.dragging) {
        picked = null;
        draw();
      }
      press = null;
    }],
    [layer, "keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      const id = target(event);
      if (!id) return;
      const all = [...layer.querySelectorAll<SVGGElement>("[data-spot]")];
      const here = all.findIndex((element) => element.dataset.spot === id);
      const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (key in steps) {
        all[(here + steps[key] + all.length) % all.length]?.focus({ preventScroll: true });
      } else if (key === "Home" || key === "End") {
        all[key === "Home" ? 0 : all.length - 1]?.focus({ preventScroll: true });
      } else if (key === " ") {
        tap(id);
      } else if (key === "Escape" && picked !== null) {
        picked = null;
        draw();
      } else if ((key === "Delete" || key === "Backspace") && !locked) {
        if (cards.remove(picked ?? id)) changed();
      } else if (key === "Enter") {
        host.submit();
      } else {
        return;
      }
      // Space on the board must not also start push-to-talk; arrows must not scroll.
      event.preventDefault();
      event.stopPropagation();
    }],
    [layer, "focusin", (event) => {
      focused = target(event);
      (event.target as Element).querySelector?.(".board-arrange-focus")?.setAttribute("visibility", "visible");
    }],
    [layer, "focusout", (event) => {
      (event.target as Element).querySelector?.(".board-arrange-focus")?.setAttribute("visibility", "hidden");
    }],
  ];
  for (const [element, type, listener] of listeners) element.addEventListener(type, listener);
  // A finger on a card, a place or a box drags; the style's touch-action does not reach an SVG's children.
  const release = holdTouch(svg, ".board-answer-arrange [data-spot]", () => locked);
  draw();

  return {
    state: () => cards.state(),
    lock(value) {
      locked = value;
      press = null;
      picked = null;
      draw();
    },
    destroy() {
      for (const [element, type, listener] of listeners) element.removeEventListener(type, listener);
      release();
      layer.remove();
      note.remove();
      first?.removeAttribute("visibility");
    },
  };
}
