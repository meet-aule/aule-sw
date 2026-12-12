// The gaps of an exercise's statement filled on the board (respond {mode:
// "blanks"}), as Khan Academy's Perseus dropdown and fill-in-the-blank. Under
// the board, a row for each gap, numbered as the drawing numbers them: a
// drop-down's choices as buttons, a box to write in (what is written goes to
// the tutor's input gates before it is read), or the place of a tile; then the
// word bank, in the drawing's order. A tile is tapped into the gap marked as
// the next to fill (tap a gap to mark it; tap it again to take its tile out),
// or dragged onto a gap, here or on the drawing; a tile fills as many gaps as
// it has copies, and placing one where another was gives that one back, as
// Perseus's maxUses. The buttons are the page's answers to tap (.choice-option,
// at least 56 pixels high); arrows move along a row, Space and a tap choose,
// Enter sends. Over the drawing, a layer writes what each gap holds, so the
// sentence reads whole on the board.

import { bank, blankKind, layoutBlanks } from "../visuals/blanks.ts";
import { INK, numericLabel } from "../board-svg.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";
// What a gap holds: a choice or a tile, or what the student wrote (answer.v1, exercise.blanks).
export const MOST = 24;
// How far a finger moves a tile before it is a drag and not a tap, in CSS pixels.
const DRAG = 8;

/** The student's earlier state, kept only where the drawing could hold it: anything else is an empty gap. */
export function restored(visual: Visual<"exercise">, state: unknown) {
  const blanks = visual.blanks ?? [];
  const raw = state && typeof state === "object" && "filled" in state && Array.isArray(state.filled) ? state.filled : [];
  const copies = new Map(bank(visual.tiles ?? []).map((tile) => [tile.text, tile.copies]));
  return blanks.map((blank, i) => {
    const value: unknown = raw.length === blanks.length ? raw[i] : "";
    if (typeof value !== "string" || [...value].length > MOST) return "";
    const kind = blankKind(blank);
    if (kind === "choices") return blank.choices?.includes(value) ? value : "";
    if (kind !== "tile") return value;
    const left = copies.get(value) ?? 0;
    if (left < 1) return "";
    copies.set(value, left - 1);
    return value;
  });
}

export function mountExerciseBlanks(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"exercise">;
  const blanks = visual.blanks ?? [];
  const shown = bank(visual.tiles ?? [], host.language);
  const document = host.panel.ownerDocument;
  const filled = restored(visual, host.state);
  const takesTile = (i: number) => blanks[i] !== undefined && blankKind(blanks[i]) === "tile";
  const nextEmpty = (after = -1) => {
    const order = [...blanks.keys()].filter(takesTile);
    return order.find((i) => i > after && !filled[i]) ?? order.find((i) => !filled[i]) ?? order[0] ?? -1;
  };
  let target = nextEmpty();
  let locked = false;
  const name = (i: number) => blanks[i]?.label
    ? host.say("session.answer_gap_named", { n: i + 1, label: blanks[i].label ?? "" })
    : host.say("session.answer_gap", { n: i + 1 });
  // Numbers read with the session's decimal comma; the state keeps what the tutor wrote.
  const read = (value: string) => numericLabel(value, host.language);
  const left = (tile: string) =>
    (shown.find((t) => t.text === tile)?.copies ?? 0) - filled.filter((value, i) => takesTile(i) && value === tile).length;

  const note = document.createElement("p");
  note.className = "choices-note";
  note.textContent = host.say("session.answer_gaps_note");
  const rows = document.createElement("div");
  rows.className = "board-answer-gaps";
  rows.setAttribute("role", "group");
  rows.setAttribute("aria-label", host.say("session.answer_gaps"));

  type Row = { choices: HTMLButtonElement[]; input: HTMLInputElement | null; slot: HTMLButtonElement | null };
  const controls: Row[] = blanks.map((blank, i) => {
    const row = document.createElement("div");
    row.className = "board-answer-gap";
    row.dataset.gap = String(i);
    const number = document.createElement("span");
    number.className = "board-answer-gap-name";
    number.textContent = String(i + 1);
    number.setAttribute("aria-hidden", "true");
    row.append(number);
    const made: Row = { choices: [], input: null, slot: null };
    const kind = blankKind(blank);
    if (kind === "choices") {
      const group = document.createElement("div");
      group.className = "choices-options";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", name(i));
      made.choices = (blank.choices ?? []).map((choice, k) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "choice-option";
        button.textContent = read(choice);
        button.dataset.choice = choice;
        button.addEventListener("click", () => fill(i, filled[i] === choice ? "" : choice));
        button.addEventListener("keydown", (event) => keyed(event, made.choices, k));
        return button;
      });
      group.append(...made.choices);
      row.append(group);
    } else if (kind === "tile") {
      const slot = document.createElement("button");
      slot.type = "button";
      slot.className = "choice-option board-answer-slot";
      slot.addEventListener("click", () => {
        // A tap marks the gap a tile goes to; a second tap gives its tile back.
        if (target === i && filled[i]) fill(i, "");
        else {
          target = i;
          show();
        }
      });
      slot.addEventListener("keydown", (event) => keyed(event, [slot], 0));
      made.slot = slot;
      row.append(slot);
    } else {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "board-answer-input";
      input.maxLength = MOST;
      input.autocomplete = "off";
      input.spellcheck = false;
      input.setAttribute("autocapitalize", "off");
      // A number is written with the digits' keyboard, a decimal comma or point included.
      input.inputMode = kind === "number" ? "decimal" : "text";
      input.setAttribute("aria-label", name(i));
      input.value = filled[i];
      input.addEventListener("input", () => fill(i, input.value.slice(0, MOST), false));
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          host.submit();
        }
        // What is typed stays in the box: Space writes a space, and no key reaches push-to-talk.
        event.stopPropagation();
      });
      made.input = input;
      row.append(input);
    }
    rows.append(row);
    return made;
  });

  const tray = document.createElement("div");
  tray.className = "choices-options board-answer-tiles";
  tray.setAttribute("role", "group");
  tray.setAttribute("aria-label", host.say("session.answer_tiles"));
  const tiles = shown.map((tile, k) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "choice-option board-answer-tile";
    button.dataset.tile = tile.text;
    button.style.touchAction = "none";
    button.addEventListener("click", () => {
      if (!dragged) place(tile.text, target);
      dragged = false;
    });
    button.addEventListener("keydown", (event) => keyed(event, tiles, k));
    button.addEventListener("pointerdown", (event) => grab(event, tile.text));
    return button;
  });
  tray.append(...tiles);
  host.panel.append(note, rows, ...(shown.length ? [tray] : []));

  // Over the drawing: what each gap holds, and where a dragged tile may land.
  const layer = host.svg ? overlay(host.svg) : null;

  // A drag: the tile under the finger, from where it started; a tap is not one.
  let drag: { tile: string; id: number; x: number; y: number; moved: boolean } | null = null;
  let dragged = false;

  function grab(event: PointerEvent, tile: string) {
    if (locked || (event.pointerType === "mouse" && event.button !== 0)) return;
    dragged = false;
    drag = { tile, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  }

  const listeners: [EventTarget, string, (event: Event) => void][] = [
    [tray, "pointermove", (event) => {
      const pointer = event as PointerEvent;
      if (!drag || drag.id !== pointer.pointerId) return;
      if (Math.hypot(pointer.clientX - drag.x, pointer.clientY - drag.y) > DRAG) drag.moved = true;
    }],
    [tray, "pointerup", (event) => {
      const pointer = event as PointerEvent;
      if (!drag || drag.id !== pointer.pointerId) return;
      const { tile, moved } = drag;
      drag = null;
      if (!moved) return;
      // Dropped on a gap's row under the board or on its box in the drawing.
      dragged = true;
      const under = document.elementFromPoint(pointer.clientX, pointer.clientY)?.closest("[data-gap]");
      const gap = Number(under?.getAttribute("data-gap"));
      if (Number.isInteger(gap) && takesTile(gap)) place(tile, gap);
    }],
    [tray, "pointercancel", () => { drag = null; }],
  ];
  for (const [element, type, listener] of listeners) element.addEventListener(type, listener);

  function overlay(svg: SVGSVGElement) {
    const top = visual.title ? 58 : 20;
    const layout = layoutBlanks(visual, top, host.language);
    const make = (tag: string, attributes: Record<string, string | number>) => {
      const element = document.createElementNS(SVG, tag);
      for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
      return element;
    };
    const group = make("g", { class: "board-answer-blanks", "aria-hidden": "true" });
    svg.append(group);
    return { group, layout, make };
  }

  function draw() {
    if (!layer) return;
    const { group, layout, make } = layer;
    group.replaceChildren();
    for (const box of layout.gaps) {
      const value = filled[box.gap];
      if (box.kind === "choices") {
        const chosen = layout.choices.find((choice) => choice.gap === box.gap && choice.choice === value);
        if (chosen) {
          group.append(make("rect", {
            x: chosen.x - 5, y: chosen.y - 2, width: chosen.width + 10, height: chosen.height + 4,
            rx: 6, fill: "none", stroke: INK, "stroke-width": 4,
          }));
        }
        continue;
      }
      // A hit box a dragged tile can be dropped on, as wide as the gap and a line high.
      const hit = make("rect", { x: box.x, y: box.y - 6, width: box.width, height: box.height + 12, fill: "transparent", "data-gap": box.gap });
      group.append(hit);
      if (box.gap === target && box.kind === "tile" && !locked) {
        group.append(make("rect", {
          x: box.x, y: box.y - 3, width: box.width, height: box.height + 6, rx: 8,
          fill: "none", stroke: INK, "stroke-width": 4, "pointer-events": "none",
        }));
      }
      if (!value) continue;
      // White over the gap's grey number, then what it holds.
      group.append(make("rect", {
        x: box.x + 5, y: box.y + 2, width: box.width - 10, height: box.height - 4, fill: "#fff", "pointer-events": "none",
      }));
      const size = Math.min(box.size, ((box.width - 10) / Math.max(1, [...value].length)) / 0.58);
      const text = make("text", {
        x: box.x + box.width / 2, y: box.y + box.height * 0.76, "font-size": Math.round(size * 10) / 10,
        "font-weight": 600, "text-anchor": "middle", fill: INK, "pointer-events": "none",
      });
      text.textContent = box.kind === "tile" ? read(value) : value;
      group.append(text);
    }
  }

  function show() {
    controls.forEach((row, i) => {
      row.choices.forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.choice === filled[i]));
        button.disabled = locked;
      });
      if (row.slot) {
        const holds = filled[i] ? read(filled[i]) : host.say("session.answer_gap_empty");
        row.slot.textContent = holds;
        row.slot.setAttribute("aria-label", `${name(i)}: ${holds}`);
        row.slot.setAttribute("aria-pressed", String(target === i));
        row.slot.disabled = locked;
      }
      if (row.input) {
        if (row.input.value !== filled[i]) row.input.value = filled[i];
        row.input.disabled = locked;
      }
    });
    tiles.forEach((button, k) => {
      const tile = shown[k];
      const remaining = left(tile.text);
      button.textContent = tile.copies > 1 ? `${read(tile.text)} ×${remaining}` : read(tile.text);
      button.setAttribute("aria-label", tile.copies > 1 ? host.say("session.answer_tile_left", { tile: read(tile.text), left: remaining }) : read(tile.text));
      // A tile with no copy left stays in its place, as a dashed button that cannot be pressed.
      button.disabled = locked || remaining < 1 || target < 0;
    });
    draw();
  }

  function fill(i: number, value: string, redraw = true) {
    if (locked || filled[i] === value) return;
    filled[i] = value;
    if (redraw) show();
    else draw();
    host.changed();
  }

  /** A tile into a gap: the tile it held goes back to the bank, and the next empty gap is marked. */
  function place(tile: string, gap: number) {
    if (locked || !takesTile(gap) || (left(tile) < 1 && filled[gap] !== tile)) return;
    filled[gap] = tile;
    target = nextEmpty(gap);
    show();
    host.changed();
  }

  function keyed(event: KeyboardEvent, row: HTMLButtonElement[], k: number) {
    const moves: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (event.key in moves) {
      const next = row.filter((button) => !button.disabled);
      const at = next.indexOf(row[k]);
      next[(at + moves[event.key] + next.length) % next.length]?.focus();
    } else if (event.key === "Enter") {
      // Enter sends what is filled; Space, the button's own key, chooses.
      host.submit();
    } else {
      // Space chooses, as the button's own key, and must not also start push-to-talk.
      if (event.key === " ") event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  show();
  return {
    state: () => (filled.some((value) => value !== "") ? { filled: [...filled] } : null),
    lock(value) {
      locked = value;
      drag = null;
      show();
    },
    destroy() {
      for (const [element, type, listener] of listeners) element.removeEventListener(type, listener);
      note.remove();
      rows.remove();
      tray.remove();
      layer?.group.remove();
    },
  };
}
