// The board's math keypad: the keys a child needs to write a number or an
// expression on a phone, where the phone's own keyboard has neither a
// fraction bar nor ×, and the same keys from a computer's keyboard.
//
// The answer is written in a real text field, so the caret, the selection, a
// screen reader and a physical keyboard work as in any field; the field asks
// the phone for no keyboard of its own (inputmode="none") and the keypad's
// keys write where the caret is. Keys are buttons at least 48 CSS pixels
// square, in a grid the arrow keys move through. What is written keeps only
// what the keypad could write, with the session's decimal mark: a comma in
// Spanish, a point in English, whichever the child types (Perseus reads the
// decimal separator of the learner's locale the same way).

/** What the box takes: a number (Perseus numeric input) or an expression. */
export type Pad = "number" | "expression";

export type KeypadOptions = {
  pad: Pad;
  language: string;
  /** expression: the letters on the keypad (Perseus extraKeys). */
  letters?: readonly string[];
  /** expression: Perseus's key sets: basic+div, prealgebra, basic relations, advanced relations. */
  sets?: readonly string[];
  /** expression: × for multiplication instead of · (Perseus times). */
  times?: boolean;
};

/** One key: what it writes (or does), what it shows and what a screen reader says. */
export type Key = { id: string; label: string; name: string; writes?: string; does?: "back" | "left" | "right" };

const DEFAULT_SETS = ["basic+div", "prealgebra"];

/** The decimal mark of the session's language. */
export const markOf = (language: string) => (language === "en" ? "." : ",");

/** The keys of a keypad, row by row: digits as on a phone, then the signs. */
export function keysOf(options: KeypadOptions, say: (key: string) => string): Key[][] {
  const mark = markOf(options.language);
  const key = (id: string, label: string, writes: string, name = label): Key => ({ id, label, name, writes });
  const digit = (n: string) => key(n, n, n);
  const edit: Key[] = [
    { id: "left", label: "◀", name: say("session.keypad_left"), does: "left" },
    { id: "right", label: "▶", name: say("session.keypad_right"), does: "right" },
    { id: "back", label: "⌫", name: say("session.keypad_back"), does: "back" },
  ];
  const rows: Key[][] = [
    ["7", "8", "9"].map(digit),
    ["4", "5", "6"].map(digit),
    ["1", "2", "3"].map(digit),
    [digit("0"), key("mark", mark, mark, say("session.keypad_mark"))],
  ];
  if (options.pad === "number") {
    rows[3].push(key("minus", "−", "-", say("session.keypad_minus")));
    rows.push([
      key("over", "⁄", "/", say("session.keypad_fraction")),
      key("space", "␣", " ", say("session.keypad_space")),
      key("percent", "%", "%", say("session.keypad_percent")),
    ]);
    rows.push(edit);
    return rows;
  }
  const sets = options.sets ?? DEFAULT_SETS;
  rows[3].push(key("plus", "+", "+", say("session.keypad_plus")));
  const signs: Key[] = [
    key("minus", "−", "-", say("session.keypad_minus")),
    options.times ? key("times", "×", "×", say("session.keypad_times")) : key("times", "·", "·", say("session.keypad_times")),
  ];
  if (sets.includes("basic+div")) {
    signs.push(key("divide", "÷", "÷", say("session.keypad_divide")), key("over", "⁄", "/", say("session.keypad_fraction")));
  }
  rows.push(signs);
  const more: Key[] = [key("open", "(", "(", say("session.keypad_open")), key("close", ")", ")", say("session.keypad_close"))];
  if (sets.includes("prealgebra")) more.push(key("power", "xⁿ", "^", say("session.keypad_power")));
  rows.push(more);
  const letters = (options.letters?.length ? options.letters : ["x"]).map((letter) => key(`letter-${letter}`, letter, letter));
  const relations: Key[] = [];
  if (sets.includes("basic relations")) {
    relations.push(key("equals", "=", "=", say("session.keypad_equals")), key("less", "<", "<", say("session.keypad_less")), key("greater", ">", ">", say("session.keypad_greater")));
  }
  if (sets.includes("advanced relations")) {
    relations.push(key("at-most", "≤", "≤", say("session.keypad_at_most")), key("at-least", "≥", "≥", say("session.keypad_at_least")), key("not-equal", "≠", "≠", say("session.keypad_not_equal")));
  }
  rows.push([...letters, ...relations]);
  rows.push(edit);
  return rows;
}

// The longest text each box takes (answer.v1: a number 40, an expression 200).
const LONGEST: Record<Pad, number> = { number: 40, expression: 200 };

/**
 * What was written, kept to what the keypad could write: digits, the
 * session's decimal mark for either mark typed, and the pad's signs. A sign
 * a keyboard writes another way is written as the keypad writes it: * is ×
 * (or ·), : is ÷, the typographic minus is -, x² is x^2.
 */
export function cleaned(raw: string, options: KeypadOptions) {
  const mark = markOf(options.language);
  const letters = new Set((options.letters?.length ? options.letters : ["x"]).map((letter) => letter.toLowerCase()));
  let out = "";
  for (const c of raw.normalize("NFKC")) {
    if (/\d/.test(c)) out += c;
    else if (c === "." || c === ",") out += mark;
    else if (c === "-" || c === "−" || c === "–") out += "-";
    else if (c === "/" || c === "⁄") out += "/";
    else if (c === " ") out += " ";
    else if (options.pad === "number") out += c === "%" ? "%" : "";
    else if (c === "*" || c === "×" || c === "·") out += options.times ? "×" : "·";
    else if (c === ":" || c === "÷") out += "÷";
    else if ("+()^=<>≤≥≠".includes(c)) out += c;
    else if (letters.has(c.toLowerCase())) out += c;
  }
  return out.slice(0, LONGEST[options.pad]);
}

const RAISED: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻" };

/** How the drawing's box shows what was written: a minus as a minus sign, and a
 * whole power raised, as on paper: x^2 is x². */
export const shown = (text: string) =>
  text.replace(/\^(-?\d+)/g, (_, power: string) => [...power].map((c) => RAISED[c]).join("")).replaceAll("-", "−");

/** Makes `field` take only what the keypad could write; `changed` after every change, `submit` on Enter. */
export function attachField(field: HTMLInputElement, options: KeypadOptions, { name, text = "", changed, submit }: {
  name: string;
  text?: string;
  changed: (text: string) => void;
  submit: () => void;
}) {
  field.type = "text";
  field.inputMode = "none";
  field.autocomplete = "off";
  field.spellcheck = false;
  field.lang = options.language;
  field.setAttribute("autocapitalize", "off");
  field.setAttribute("aria-label", name);
  field.maxLength = LONGEST[options.pad];
  field.value = cleaned(text, options);
  // What a keyboard or a paste writes is cleaned as the keypad's keys are.
  field.addEventListener("input", () => {
    const at = field.selectionStart ?? field.value.length;
    const before = cleaned(field.value.slice(0, at), options);
    const next = cleaned(field.value, options);
    if (next !== field.value) {
      field.value = next;
      field.setSelectionRange(before.length, before.length);
    }
    changed(next);
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
    // A space typed in the box is part of a number (1 1/2), never push-to-talk.
    if (event.key === " ") event.stopPropagation();
  });
  return field;
}

/** Writes `inserted` over the field's selection, cleaned, with the caret after it. */
function write(field: HTMLInputElement, options: KeypadOptions, inserted: string, from: number, to: number) {
  const before = field.value.slice(0, from);
  const next = cleaned(before + inserted + field.value.slice(to), options);
  field.value = next;
  const at = Math.min(next.length, cleaned(before + inserted, options).length);
  field.setSelectionRange(at, at);
  // As if typed: the field's own listener tells whoever watches it. The
  // event of the field's own window, which a frame's or a test's page has.
  const view = field.ownerDocument.defaultView;
  field.dispatchEvent(new (view ? view.Event : Event)("input", { bubbles: true }));
}

export type Keys = { element: HTMLElement; lock(locked: boolean): void; destroy(): void };

/**
 * Brings the keys into sight under their field, in the board's box (#board-drawing, which scrolls
 * while a widget is up: Notebook.module.css). Where the board is too short to show them all under
 * its drawing, the lower ones, the fraction's bar among them, are out of sight until the child
 * scrolls, and a finger on the field or on the drawing says it is time for them. The box moves as
 * `scrollIntoView({ block: "nearest" })` would move it, and it alone: a keypad that fits under the
 * field's room comes whole with the least scroll, so the question stays in sight as far as it
 * can, and one that does not (a small phone) comes from its first row. Nothing moves when the
 * whole keypad shows already, and `field` is never the one left out.
 */
export function showKeys(keys: Keys, field: HTMLElement) {
  const box = keys.element.closest<HTMLElement>("#board-drawing");
  if (!box) return;
  const frame = box.getBoundingClientRect();
  const pad = keys.element.getBoundingClientRect();
  if (pad.top >= frame.top && pad.bottom <= frame.bottom + 0.5) return;
  // The room the style sheet keeps for the field at the box's top.
  const room = Number.parseFloat(box.ownerDocument.defaultView?.getComputedStyle(box).scrollPaddingTop ?? "") || 0;
  const below = pad.bottom - frame.bottom;
  const fits = pad.bottom - pad.top <= frame.bottom - frame.top - room;
  box.scrollTop += fits && below > 0 ? below : pad.top - frame.top - room;
  const over = frame.top - field.getBoundingClientRect().top;
  if (over > 0) box.scrollTop -= over;
}

/**
 * Calls `tapped` for each press of `target`, saying whether a finger or a pen made it: a mouse has
 * a keyboard beside it. The press's own pointer says which, since Safari's `click` is a mouse's
 * event, with no pointer's type. Returns what takes it off.
 */
export function onTap(target: Element, tapped: (finger: boolean, on: Element | null) => void) {
  let finger = false;
  const down = (event: Event) => {
    finger = "pointerType" in event && event.pointerType !== "mouse";
  };
  const click = (event: Event) => {
    tapped(finger, event.target instanceof target.ownerDocument.defaultView!.Element ? event.target : null);
    finger = false;
  };
  target.addEventListener("pointerdown", down);
  target.addEventListener("click", click);
  return () => {
    target.removeEventListener("pointerdown", down);
    target.removeEventListener("click", click);
  };
}

/**
 * The keypad's keys in `panel`, writing in the field `target` gives: the one
 * the child was last in. A tap keeps the caret in that field; a key reached
 * with Tab keeps its own focus, and the arrow keys move through the grid as
 * one tab stop.
 */
export function mountKeys(panel: HTMLElement, options: KeypadOptions, { say, target }: {
  say: (key: string) => string;
  target: () => HTMLInputElement | null;
}): Keys {
  const document = panel.ownerDocument;
  const element = document.createElement("div");
  element.className = `keypad keypad-${options.pad}`;
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", say("session.keypad"));
  const buttons: HTMLButtonElement[][] = keysOf(options, say).map((row) => {
    const line = document.createElement("div");
    line.className = "keypad-row";
    element.append(line);
    return row.map((key) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "keypad-key";
      button.dataset.key = key.id;
      button.textContent = key.label;
      if (key.name !== key.label) button.setAttribute("aria-label", key.name);
      button.tabIndex = -1;
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", () => press(key));
      line.append(button);
      return button;
    });
  });
  buttons[0][0].tabIndex = 0;

  function press(key: Key) {
    const field = target();
    if (!field || field.disabled) return;
    const at = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? at;
    if (key.writes !== undefined) write(field, options, key.writes, at, end);
    else if (key.does === "back") {
      if (end > at) write(field, options, "", at, end);
      else if (at > 0) write(field, options, "", at - 1, at);
    } else {
      const to = key.does === "left" ? Math.max(0, at - 1) : Math.min(field.value.length, end + 1);
      field.setSelectionRange(to, to);
    }
  }

  element.addEventListener("keydown", (event) => {
    const r = buttons.findIndex((row) => row.includes(event.target as HTMLButtonElement));
    if (r < 0) return;
    if (event.key === " ") {
      // Space presses the key and is never push-to-talk.
      event.stopPropagation();
      return;
    }
    const c = buttons[r].indexOf(event.target as HTMLButtonElement);
    const moves: Record<string, [number, number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    let next: HTMLButtonElement;
    if (event.key in moves) {
      const [dr, dc] = moves[event.key];
      const row = buttons[(r + dr + buttons.length) % buttons.length];
      next = dr ? row[Math.min(c, row.length - 1)] : row[(c + dc + row.length) % row.length];
    } else if (event.key === "Home" || event.key === "End") {
      next = buttons[r][event.key === "Home" ? 0 : buttons[r].length - 1];
    } else {
      return;
    }
    event.preventDefault();
    for (const row of buttons) for (const button of row) button.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });

  panel.append(element);
  return {
    element,
    lock(locked) {
      for (const row of buttons) for (const button of row) button.disabled = locked;
    },
    destroy() {
      element.remove();
    },
  };
}
