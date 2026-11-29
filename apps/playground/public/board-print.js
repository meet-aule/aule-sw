import { renderGardenSnapshot } from "./garden.js";
import { wordsIn } from "./i18n.js";
import { renderVisual } from "./visuals.js";

let closePrint;

export function clearBoardPrint() {
  closePrint?.();
}

function line(parent, tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

// Build from the lesson that is already in this tab. Printing leaves its playhead in place.
export function printBoardSteps(steps, language) {
  if (!steps.length) return;
  clearBoardPrint();
  const label = (key, values) => wordsIn(language, `session.${key}`, values);
  const notes = document.createElement("section");
  notes.className = "board-notes";
  notes.lang = language;
  for (const [index, step] of steps.entries()) {
    const page = document.createElement("article");
    notes.append(page);
    line(page, "header", `Aule · ${label("board_notes")}`);
    const position = label("board_position", { step: index + 1, total: steps.length });
    line(page, "h2", position);
    const picture = document.createElement("div");
    picture.className = "board board-note-picture";
    page.append(picture);
    if (step.garden) {
      const { fence, width, height, prediction } = step.garden;
      line(picture, "h3", step.visual.title || label("garden_title"));
      picture.append(renderGardenSnapshot(step.garden, language));
      line(page, "p", label("board_garden_comparison", { fence, base: fence / 2 - 2, width, height }));
      if (prediction) line(page, "p", label(`board_prediction_${prediction}`));
    } else {
      // The same renderer escapes visual text and draws the same objects as the session.
      picture.innerHTML = renderVisual(step.visual, step.options);
      // SVG fragment links share the document namespace with the live board.
      const arrow = picture.querySelector("marker#arrow");
      if (arrow) {
        arrow.id = `board-note-arrow-${index}`;
        for (const path of picture.querySelectorAll('[marker-end="url(#arrow)"]')) {
          path.setAttribute("marker-end", `url(#${arrow.id})`);
        }
      }
      for (const target of picture.querySelectorAll("[tabindex]")) target.removeAttribute("tabindex");
    }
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
