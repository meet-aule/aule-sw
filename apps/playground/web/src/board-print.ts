import { wordsIn } from "./i18n.ts";
import { renderVisual } from "./visuals.ts";
import { H, W } from "./visuals/design.ts";
import { printedHeight } from "./visuals/exercise.ts";

import type { HistoryStep } from "./board-types.ts";

let closePrint: (() => void) | undefined;

export function clearBoardPrint() {
  closePrint?.();
}

function line(parent: HTMLElement, tag: keyof HTMLElementTagNameMap, text: string) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

// Build from the lesson that is already in this tab. Printing leaves its playhead in place.
export function printBoardSteps(steps: HistoryStep[], language: string) {
  if (!steps.length) return;
  clearBoardPrint();
  const label = (key: string, values?: Record<string, number>) => wordsIn(language, `session.${key}`, values);
  const notes = document.createElement("section");
  notes.className = "board-notes";
  notes.lang = language;
  for (const [index, step] of steps.entries()) {
    const page = document.createElement("article");
    notes.append(page);
    if (index === 0) line(page, "header", `Aule · ${label("board_notes")}`);
    const position = label("board_position", { step: index + 1, total: steps.length });
    line(page, "h2", position);
    const picture = document.createElement("div");
    picture.className = "board board-note-picture";
    page.append(picture);
    // The same renderer escapes visual text and draws the same objects as the session.
    picture.innerHTML = renderVisual(step.visual, { ...step.options, language });
    if (step.visual.kind === "exercise") {
      const height = printedHeight(step.visual);
      const svg = picture.querySelector("svg");
      if (svg && height < H) {
        svg.setAttribute("viewBox", `0 ${(H - height) / 2} ${W} ${height}`);
        svg.style.setProperty("--printed-fraction", String(height / H));
      }
    }
    // SVG fragment links share the document namespace with the live board.
    const arrow = picture.querySelector("marker#arrow");
    if (arrow) {
      arrow.id = `board-note-arrow-${index}`;
      for (const path of picture.querySelectorAll('[marker-end="url(#arrow)"]')) {
        path.setAttribute("marker-end", `url(#${arrow.id})`);
      }
    }
    for (const target of picture.querySelectorAll("[tabindex]")) target.removeAttribute("tabindex");
    if (step.narration) line(page, "p", step.narration);
  }
  document.body.append(notes);
  document.documentElement.dataset.boardPrint = "";
  closePrint = () => {
    notes.remove();
    delete document.documentElement.dataset.boardPrint;
    window.removeEventListener("afterprint", clearBoardPrint);
    window.removeEventListener("pagehide", clearBoardPrint);
    closePrint = undefined;
  };
  window.addEventListener("afterprint", clearBoardPrint);
  window.addEventListener("pagehide", clearBoardPrint);
  try {
    window.print();
  } catch (error) {
    clearBoardPrint();
    throw error;
  }
}
