// A number or an expression written in the answer box (respond {mode:
// "typed"} on a numeric_input or an expression), as Khan Academy's Perseus
// numeric input and expression widget take them. Under the drawing, a field
// and the board's keypad (keypad.ts): the keys a phone's keyboard lacks, large
// enough for a finger, and a computer's keyboard works in the field as well.
// What is written shows in the drawing's box too, where the board's picture
// of the session keeps it; a tap on the drawing takes the field, and under a
// finger the keys come into sight with it where the board is too short to
// show them under the drawing. Enter sends, as «Listo» does. Nothing here
// knows the answer: the tutor has the platform judge what was sent.

import { attachField, mountKeys, onTap, showKeys, shown, type KeypadOptions } from "../keypad.ts";
import { INK, textWidth, TYPE } from "../board-svg.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";

/** The options of the keypad a drawing asks for. */
export function padOf(visual: Visual<"numeric_input"> | Visual<"expression">, language: string): KeypadOptions {
  if (visual.kind === "numeric_input") return { pad: "number", language };
  return { pad: "expression", language, letters: visual.extraKeys, sets: visual.buttonSets, times: visual.times };
}

/** Writes `text` in a box of the drawing, as large as fits it, where the box says (data-align). */
export function written(layer: SVGGElement, box: SVGRectElement, text: string) {
  const document = layer.ownerDocument;
  const x = Number(box.getAttribute("x")), y = Number(box.getAttribute("y"));
  const width = Number(box.getAttribute("width")), height = Number(box.getAttribute("height"));
  const align = box.getAttribute("data-align") ?? "center";
  // As large as the box holds, a long answer down to the board's floor size.
  const size = Math.max(TYPE.floor, Math.min(height * 0.58, (height * 0.58 * (width - 20)) / Math.max(textWidth(text, height * 0.58), 1)));
  const label = document.createElementNS(SVG, "text");
  const at = align === "left" ? x + 10 : align === "right" ? x + width - 10 : x + width / 2;
  label.setAttribute("x", String(at));
  label.setAttribute("y", String(y + height / 2 + size * 0.36));
  label.setAttribute("font-size", String(Math.round(size * 10) / 10));
  label.setAttribute("font-weight", "600");
  label.setAttribute("fill", INK);
  label.setAttribute("text-anchor", align === "left" ? "start" : align === "right" ? "end" : "middle");
  label.textContent = text;
  layer.append(label);
}

export function mountTyped(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"numeric_input"> | Visual<"expression">;
  const options = padOf(visual, host.language);
  const coefficient = visual.kind === "numeric_input" && visual.coefficient === true;
  const document = host.panel.ownerDocument;
  const say = (key: string) => host.say(key);

  const hint = document.createElement("p");
  hint.className = "board-answer-hint";
  hint.textContent = host.say("session.answer_typed_hint");
  const field = attachField(document.createElement("input"), options, {
    name: visual.labelText ?? host.say("session.answer_typed"),
    text: typeof host.state?.text === "string" ? host.state.text : "",
    changed: () => {
      mirror();
      host.changed();
    },
    submit: () => host.submit(),
  });
  field.className = "keypad-field";
  // Perseus's textAlign: a column of numbers is written from the right.
  if (visual.kind === "numeric_input" && visual.textAlign) field.style.textAlign = visual.textAlign;
  host.panel.append(hint, field);
  const keys = mountKeys(host.panel, options, { say, target: () => field });

  // The drawing's box shows what is written, in its own layer. The drawing is what a child taps to
  // write, its box or the question over it: the field takes the keyboard's place, and under a
  // finger the keys come into sight with it. Not what a tap opens in a drawing (reveal.ts).
  const box = host.svg?.querySelector<SVGRectElement>('[data-input="box"]') ?? null;
  const reach = (finger: boolean, on: Element | null = null) => {
    if (field.disabled || on?.closest("[data-reveal-toggle]")) return;
    field.focus();
    if (finger) showKeys(keys, field);
  };
  const untap = host.svg ? onTap(host.svg, reach) : null;
  onTap(field, reach);
  const layer = host.svg ? document.createElementNS(SVG, "g") : null;
  if (layer && host.svg) {
    layer.setAttribute("class", "board-answer-layer");
    layer.setAttribute("aria-hidden", "true");
    host.svg.append(layer);
  }
  function mirror() {
    if (!layer || !box) return;
    layer.replaceChildren();
    if (field.value) written(layer, box, shown(field.value));
  }
  mirror();

  return {
    // A coefficient's empty box is an answer: 1 (Perseus coefficient).
    state: () => (field.value.trim() || coefficient ? { text: field.value } : null),
    lock(locked) {
      field.disabled = locked;
      keys.lock(locked);
    },
    destroy() {
      // The drawing stays while its widget is put up again: it is left as it was.
      untap?.();
      hint.remove();
      field.remove();
      keys.destroy();
      layer?.remove();
    },
  };
}
