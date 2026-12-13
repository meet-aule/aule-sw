// The gaps of an exercise's statement filled on the board (respond {mode:
// "blanks"}), as Khan Academy's Perseus dropdown and fill-in-the-blank. The
// live board shows the exercise as the page's card (BoardAnswers.shown), its
// lines written with statementOf (visuals/blanks.ts), which leaves each gap a
// placeholder; here each becomes a control in the sentence: a drop-down's
// choices as buttons between its brackets, a box to write a number or a word
// in (what is written goes to the tutor's input gates before it is read), or
// the place of a tile. The word bank follows, in the drawing's order. A tile
// is tapped into the gap marked as the next to fill (tap a gap to mark it; tap
// it again to take its tile out), or dragged onto a gap; it fills as many gaps
// as it has copies, and placing one where another was gives that one back, as
// Perseus's maxUses. Every control is at least 44 pixels each way; the arrows
// move along a drop-down's choices and along the bank, Space chooses (kept
// from the page's Space for talking) and Enter sends.

import { numericLabel } from "../board-svg.ts";
import { bank, blankKind, statementOf } from "../visuals/blanks.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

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

type Control = { gap: number; element: HTMLElement; placeholder: HTMLElement; choices: HTMLButtonElement[]; input: HTMLInputElement | null; slot: HTMLButtonElement | null };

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
  const button = (className: string, text: string) => {
    const made = document.createElement("button");
    made.type = "button";
    made.className = className;
    made.textContent = text;
    return made;
  };

  // The sentence's gaps, as the card wrote them; a card without them gets its statement here.
  const own: HTMLElement[] = [];
  let placeholders = [...host.panel.querySelectorAll<HTMLElement>(".board-answer-blank[data-gap]")];
  if (!placeholders.length) {
    for (const line of visual.lines) {
      const prompt = document.createElement("p");
      prompt.append(...statementOf(document, line, visual, host.language));
      own.push(prompt);
    }
    host.panel.append(...own);
    placeholders = [...host.panel.querySelectorAll<HTMLElement>(".board-answer-blank[data-gap]")];
  }

  const controls: Control[] = placeholders.map((placeholder) => {
    const gap = Number(placeholder.dataset.gap);
    const blank = blanks[gap];
    const control: Control = { gap, element: placeholder, placeholder, choices: [], input: null, slot: null };
    if (!blank) return control;
    const kind = blankKind(blank);
    if (kind === "choices") {
      const group = document.createElement("span");
      group.className = "board-answer-pick";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", name(gap));
      control.choices = (blank.choices ?? []).map((choice, k) => {
        const made = button("choice-option board-answer-choice", read(choice));
        made.dataset.choice = choice;
        made.addEventListener("click", () => fill(gap, filled[gap] === choice ? "" : choice));
        made.addEventListener("keydown", (event) => keyed(event, control.choices, k, () => made.click()));
        return made;
      });
      group.append("( ");
      control.choices.forEach((made, k) => group.append(...(k ? [" / ", made] : [made])));
      group.append(" )");
      control.element = group;
    } else if (kind === "tile") {
      const slot = button("choice-option board-answer-slot", "");
      slot.dataset.gap = String(gap);
      slot.style.minWidth = placeholder.style.minWidth;
      slot.addEventListener("click", () => {
        // A tap marks the gap a tile goes to; a second tap gives its tile back.
        if (target === gap && filled[gap]) fill(gap, "");
        else {
          target = gap;
          show();
        }
      });
      slot.addEventListener("keydown", (event) => keyed(event, [slot], 0, () => slot.click()));
      control.slot = control.element = slot;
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
      input.setAttribute("aria-label", name(gap));
      input.style.width = placeholder.style.minWidth;
      input.value = filled[gap];
      input.addEventListener("input", () => fill(gap, input.value.slice(0, MOST)));
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          host.submit();
        }
        // What is typed stays in the box: Space writes a space, and no key reaches push-to-talk.
        event.stopPropagation();
      });
      control.input = control.element = input;
    }
    if (blank.script) control.element.dataset.script = blank.script;
    placeholder.replaceWith(control.element);
    return control;
  });

  const note = document.createElement("p");
  note.className = "choices-note";
  note.textContent = host.say("session.answer_gaps_note");
  const tray = document.createElement("div");
  tray.className = "choices-options board-answer-tiles";
  tray.setAttribute("role", "group");
  tray.setAttribute("aria-label", host.say("session.answer_tiles"));
  const tiles = shown.map((tile, k) => {
    const made = button("choice-option board-answer-tile", "");
    made.dataset.tile = tile.text;
    made.addEventListener("click", () => {
      if (!dragged) place(tile.text, target);
      dragged = false;
    });
    made.addEventListener("keydown", (event) => keyed(event, tiles, k, () => place(tile.text, target)));
    made.addEventListener("pointerdown", (event) => grab(event, tile.text));
    return made;
  });
  tray.append(...tiles);
  host.panel.append(note, ...(shown.length ? [tray] : []));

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
      // Dropped on a gap's place in the sentence.
      dragged = true;
      const under = document.elementFromPoint(pointer.clientX, pointer.clientY)?.closest(".board-answer-slot[data-gap]");
      const gap = Number(under?.getAttribute("data-gap"));
      if (Number.isInteger(gap) && takesTile(gap)) place(tile, gap);
    }],
    [tray, "pointercancel", () => { drag = null; }],
  ];
  for (const [element, type, listener] of listeners) element.addEventListener(type, listener);

  function show() {
    for (const { gap, choices, input, slot } of controls) {
      for (const made of choices) {
        made.setAttribute("aria-pressed", String(made.dataset.choice === filled[gap]));
        made.disabled = locked;
      }
      if (slot) {
        // Empty, it shows nothing: its number is beside it, and a number in it would read as an answer.
        const holds = filled[gap] ? read(filled[gap]) : "\u2003";
        slot.textContent = holds;
        slot.setAttribute("aria-label", `${name(gap)}: ${filled[gap] ? holds : host.say("session.answer_gap_empty")}`);
        slot.setAttribute("aria-pressed", String(target === gap));
        slot.classList.toggle("filled", Boolean(filled[gap]));
        slot.disabled = locked;
      }
      if (input) {
        if (input.value !== filled[gap]) input.value = filled[gap];
        input.disabled = locked;
      }
    }
    tiles.forEach((made, k) => {
      const tile = shown[k];
      const remaining = left(tile.text);
      made.textContent = tile.copies > 1 ? `${read(tile.text)} ×${remaining}` : read(tile.text);
      made.setAttribute("aria-label", tile.copies > 1 ? host.say("session.answer_tile_left", { tile: read(tile.text), left: remaining }) : read(tile.text));
      // A tile with no copy left stays in its place, as a dashed button that cannot be pressed.
      made.disabled = locked || remaining < 1 || target < 0;
    });
  }

  function fill(gap: number, value: string) {
    if (locked || filled[gap] === value) return;
    filled[gap] = value;
    show();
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

  function keyed(event: KeyboardEvent, row: HTMLButtonElement[], k: number, choose: () => void) {
    const moves: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (event.key in moves) {
      const open = row.filter((made) => !made.disabled);
      const at = open.indexOf(row[k]);
      open[(at + moves[event.key] + open.length) % open.length]?.focus();
    } else if (event.key === " ") {
      // Chosen here, so the page's Space for talking does not take it.
      choose();
    } else if (event.key === "Enter") {
      // Enter sends what is filled; Space chooses.
      host.submit();
    } else {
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
      // The card reads as it was written: each control gives its place back to the gap.
      for (const { element, placeholder } of controls) if (element !== placeholder) element.replaceWith(placeholder);
      for (const prompt of own) prompt.remove();
      note.remove();
      tray.remove();
    },
  };
}
