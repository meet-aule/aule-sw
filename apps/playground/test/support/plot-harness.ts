// A page with one plot to answer on, for test/browser/plot-values.spec.ts: the
// board's drawing as renderVisual writes it, with the answer widget mounted on
// it as the board mounts it (board-answer.ts), and what it reports kept on
// window.plot for the spec to read.
import { wordsIn } from "../../web/src/i18n.ts";
import { renderVisual } from "../../web/src/visuals.ts";
import { mountPlotValues } from "../../web/src/widgets/plot-values.ts";

import type { Visual } from "../../web/src/board-types.ts";

export function mount(visual: Visual<"plot">, language = "es") {
  const holder = document.createElement("div");
  holder.innerHTML = renderVisual(visual, undefined, language);
  const panel = document.createElement("div");
  document.body.append(holder, panel);
  const svg = holder.querySelector("svg")!;
  svg.style.display = "block";
  svg.style.width = "100%";
  svg.style.height = "auto";
  const seen = { changes: 0, submits: 0 };
  const widget = mountPlotValues({
    visual, svg, panel, state: null, language,
    say: (key, values) => wordsIn(language, key, values),
    changed: () => seen.changes++,
    submit: () => seen.submits++,
  });
  // Where a point of the drawing (its 800 × 480 units) is on the page.
  const onPage = (x: number, y: number) => {
    const at = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
    return { x: at.x, y: at.y };
  };
  Object.assign(window, { plot: { widget, seen, onPage } });
}
