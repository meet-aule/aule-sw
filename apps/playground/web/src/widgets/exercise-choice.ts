// An exercise's options marked on the board: one (respond {mode: "choice"})
// or all that apply ({mode: "choices"}), as Khan Academy's Perseus radio
// widget, single or with multipleSelect. A tap marks an option (and, for one,
// unmarks the other); a second tap on a marked one unmarks it, as Perseus's
// radio lets a choice be taken back; nothing is sent until «Listo», so a slip
// of the finger is no answer. «None of the above» comes last when the exercise
// offers it (Perseus's moveNoneOfTheAboveToEnd), and marking it unmarks the
// others and the other way round, since Perseus would refuse the pair; with
// respond.choose the student is told how many to mark (countChoices). The
// options are the buttons the page already draws for answers to tap
// (choices.ts, .choice-option), at least 56 pixels high; the arrow keys move
// between them, Space marks and Enter sends (both kept from the page's own
// keys: Space also holds the talk button). Once the answer
// is right, the tutor's reply may bring why each option is or is not right
// (Perseus's rationales, in review), shown under the options.

import type { AnswerHost, AnswerReply, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

export function mountExerciseChoice(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"exercise">;
  const none = visual.noneOfTheAbove ? (visual.options ?? []).length : -1;
  const options = [...(visual.options ?? []), ...(none >= 0 ? [host.say("session.answer_none_above")] : [])];
  const several = visual.respond?.mode === "choices";
  const choose = several ? visual.respond?.choose : undefined;
  const document = host.panel.ownerDocument;
  const chosen = new Set<number>();
  if (Array.isArray(host.state?.chosen)) {
    for (const index of host.state.chosen) if (Number.isInteger(index) && index >= 0 && index < options.length) chosen.add(index);
  }
  let locked = false;

  const group = document.createElement("div");
  group.className = "choices-options board-answer-options";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", choose ? host.say("session.answer_choose_n", { n: choose })
    : host.say(several ? "session.answer_choose_all" : "session.answer_choose_single"));
  const buttons = options.map((option, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "choice-option";
    button.textContent = option;
    button.addEventListener("click", () => mark(i));
    button.addEventListener("keydown", (event) => keyed(event, i));
    return button;
  });
  group.append(...buttons);
  const note = document.createElement("p");
  note.className = "choices-note";
  note.textContent = choose ? host.say("session.answer_n", { n: choose })
    : host.say(several ? "session.answer_several" : "session.answer_single");
  const reasons = document.createElement("ul");
  reasons.className = "board-answer-rationales";
  reasons.hidden = true;
  host.panel.append(note, group, reasons);

  function show() {
    buttons.forEach((button, i) => {
      button.setAttribute("aria-pressed", String(chosen.has(i)));
      button.disabled = locked;
    });
  }

  function mark(i: number) {
    if (locked) return;
    if (several) {
      if (!chosen.delete(i)) {
        if (i === none) chosen.clear();
        else chosen.delete(none);
        chosen.add(i);
      }
    } else {
      const had = chosen.has(i);
      chosen.clear();
      if (!had) chosen.add(i);
    }
    show();
    host.changed();
  }

  function keyed(event: KeyboardEvent, i: number) {
    const moves: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (event.key in moves) {
      buttons[(i + moves[event.key] + buttons.length) % buttons.length].focus();
    } else if (event.key === " ") {
      // Marked here, so the page's Space for talking does not take it.
      mark(i);
    } else if (event.key === "Enter") {
      // Enter sends what is marked; Space, the button's own key, marks.
      host.submit();
    } else if (event.key === "Home" || event.key === "End") {
      buttons[event.key === "Home" ? 0 : buttons.length - 1].focus();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  show();
  return {
    state: () => (chosen.size ? { chosen: [...chosen].sort((a, b) => a - b) } : null),
    lock(value) {
      locked = value;
      show();
    },
    review(reply: AnswerReply) {
      const { rationales } = reply;
      // One short line for each option, as the contract has them; anything else is not shown.
      if (!Array.isArray(rationales) || rationales.length !== options.length ||
          !rationales.every((line) => typeof line === "string" && line.trim() !== "" && [...line].length <= 120)) return;
      reasons.replaceChildren(...rationales.map((line, i) => {
        const item = document.createElement("li");
        item.lang = host.language;
        item.textContent = `${options[i]}: ${line}`;
        return item;
      }));
      reasons.hidden = false;
    },
    destroy() {
      note.remove();
      group.remove();
      reasons.remove();
    },
  };
}
