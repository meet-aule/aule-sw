// A group's questions answered together, one option each (respond {mode:
// "choice"} on a graded_group), as Khan Academy's Perseus graded-group checks
// the widgets inside it as one. Each question's options are the page's answer
// buttons (.choice-option, at least 56 pixels high), lettered as on the
// picture, where the chosen option is outlined too, and where a tap on an
// option chooses it as its button does. The arrow keys move within a
// question, Tab from one to the next; Space marks and Enter sends. «Listo»
// sends whatever is marked: a question left out makes it no answer yet, and
// the tutor asks for the rest.

import { INK } from "../board-svg.ts";
import { GAP, LETTERS } from "../visuals/graded-group.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";

export function mountGradedGroup(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"graded_group">;
  const document = host.panel.ownerDocument;
  const kept = Array.isArray(host.state?.picks) ? (host.state.picks as unknown[]) : [];
  const picks: (number | null)[] = visual.questions.map((q, k) => {
    const pick = kept[k];
    return Number.isInteger(pick) && (pick as number) >= 0 && (pick as number) < q.options.length ? (pick as number) : null;
  });
  let locked = false;

  const note = document.createElement("p");
  note.className = "choices-note";
  note.textContent = host.say("session.answer_group");
  const groups = visual.questions.map((q, k) => {
    const group = document.createElement("div");
    group.className = "choices-options board-answer-options";
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", `${k + 1}. ${q.text}`);
    const buttons = q.options.map((option, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "choice-option";
      button.setAttribute("role", "radio");
      button.textContent = `${LETTERS[i]}. ${option}`;
      button.addEventListener("click", () => pick(k, i));
      button.addEventListener("keydown", (event) => keyed(event, k, i));
      return button;
    });
    group.append(...buttons);
    return { group, buttons };
  });
  host.panel.append(note, ...groups.map(({ group }) => group));

  // The chosen option outlined on the picture, over the box the renderer drew.
  const layer = host.svg?.ownerDocument.createElementNS(SVG, "g");
  if (host.svg && layer) {
    layer.setAttribute("pointer-events", "none");
    host.svg.append(layer);
  }
  // Each option drawn on the picture takes a tap, over its box and half the gap round it: for a
  // pointer only, as the buttons are the same options for a keyboard and a screen reader.
  const targets = host.svg?.ownerDocument.createElementNS(SVG, "g");
  const tapped = (event: Event) => {
    const option = (event.target as Element | null)?.closest?.("[data-pick]");
    const [k, i] = (option?.getAttribute("data-pick") ?? "").split(" ").map(Number);
    if (option && Number.isInteger(k) && Number.isInteger(i)) pick(k, i);
  };
  if (host.svg && targets) {
    targets.setAttribute("class", "board-answer-picks");
    targets.setAttribute("aria-hidden", "true");
    for (const box of host.svg.querySelectorAll<SVGRectElement>("[data-question][data-option] > rect")) {
      const drawn = box.parentElement!;
      const hit = host.svg.ownerDocument.createElementNS(SVG, "rect");
      const [x, y, width, height] = ["x", "y", "width", "height"].map((name) => Number(box.getAttribute(name)));
      for (const [name, value] of Object.entries({ x: x - GAP / 2, y: y - GAP / 2, width: width + GAP, height: height + GAP })) hit.setAttribute(name, String(value));
      hit.setAttribute("class", "board-hit");
      hit.setAttribute("fill", "transparent");
      hit.setAttribute("data-pick", `${drawn.getAttribute("data-question")} ${drawn.getAttribute("data-option")}`);
      targets.append(hit);
    }
    targets.addEventListener("click", tapped);
    host.svg.append(targets);
  }

  function show() {
    groups.forEach(({ buttons }, k) => buttons.forEach((button, i) => {
      button.setAttribute("aria-checked", String(picks[k] === i));
      button.setAttribute("aria-pressed", String(picks[k] === i));
      // One stop of the tab order for each question, at its chosen option or its first.
      button.tabIndex = (picks[k] ?? 0) === i ? 0 : -1;
      button.disabled = locked;
    }));
    if (!layer || !host.svg) return;
    layer.replaceChildren();
    picks.forEach((i, k) => {
      const box = i === null ? null : host.svg?.querySelector(`[data-question="${k}"][data-option="${i}"] rect`);
      if (!box) return;
      const ring = host.svg!.ownerDocument.createElementNS(SVG, "rect");
      for (const name of ["x", "y", "width", "height"]) ring.setAttribute(name, box.getAttribute(name) ?? "0");
      ring.setAttribute("rx", "10");
      ring.setAttribute("fill", "none");
      ring.setAttribute("stroke", INK);
      ring.setAttribute("stroke-width", "6");
      layer.append(ring);
    });
  }

  function pick(k: number, i: number) {
    if (locked || picks[k] === i) return;
    picks[k] = i;
    show();
    host.changed();
  }

  function keyed(event: KeyboardEvent, k: number, i: number) {
    const buttons = groups[k].buttons;
    const moves: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (event.key in moves) {
      const next = (i + moves[event.key] + buttons.length) % buttons.length;
      buttons[next].focus();
      pick(k, next);
    } else if (event.key === "Enter") {
      host.submit();
    } else if (event.key === " ") {
      pick(k, i);
    } else {
      return;
    }
    // Space on the board must not also start push-to-talk; arrows must not scroll.
    event.preventDefault();
    event.stopPropagation();
  }

  show();
  return {
    state: () => (picks.some((p) => p !== null) ? { picks: [...picks] } : null),
    lock(value) {
      locked = value;
      show();
    },
    destroy() {
      note.remove();
      for (const { group } of groups) group.remove();
      layer?.remove();
      targets?.removeEventListener("click", tapped);
      targets?.remove();
    },
  };
}
