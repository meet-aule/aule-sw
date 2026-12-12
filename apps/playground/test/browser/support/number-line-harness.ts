// A page with one number line to answer on and nothing else, for
// number-line-answer.spec.ts: it draws the line as the board does and mounts
// the widget with a host that keeps what it is told, as board-answer.ts would.
import { wordsIn } from "../../../web/src/i18n.ts";
import { renderVisual } from "../../../web/src/visuals.ts";
import { mountNumberLinePoint } from "../../../web/src/widgets/number-line-point.ts";

import type { AnswerWidget } from "../../../web/src/board-answer.ts";
import type { Visual } from "../../../web/src/board-types.ts";

declare global {
  interface Window {
    mountLine(visual: Visual<"number_line">, language: string): void;
    line: { widget: AnswerWidget; told: { changed: number; submitted: number } };
  }
}

window.mountLine = (visual, language) => {
  const stage = document.querySelector("#stage") as HTMLElement;
  const panel = document.querySelector("#panel") as HTMLElement;
  stage.innerHTML = renderVisual(visual, undefined, language);
  const told = { changed: 0, submitted: 0 };
  const widget = mountNumberLinePoint({
    visual, svg: stage.querySelector("svg"), panel, state: null, language,
    say: (key, values) => wordsIn(language, key, values),
    changed: () => told.changed++,
    submit: () => told.submitted++,
  });
  window.line = { widget, told };
};
