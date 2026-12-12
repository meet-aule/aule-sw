// A picture to label: Aule's own drawing, numbered markers on it and the names
// to label them with, as Khan Academy's Perseus label-image widget puts
// markers on an image (packages/perseus/src/widgets/label-image). The picture
// is drawn here from shapes, never fetched: no image leaves or enters the page.
// Each marker carries its number, so a child can answer by voice («el 2 es el
// tallo») where Perseus has only a dot to click.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, H, INK, inlineMath, runWidth, runs, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

// The list of choices beside the picture, and the air between them.
const BANK = 300;
const GAP = 28;
export const MARKER_RADIUS = 17;

/**
 * Where the picture's square grid is on the board: x and y from 0 to 100, y
 * down, the same size both ways so that its angles and lengths are true (a
 * protractor or a ruler over it reads what the grid says). Beside it, when
 * the choices are shown, their list.
 */
export function labelGrid(v: Pick<Visual<"label_image">, "hideChoices" | "title">, top = v.title ? 58 : 20) {
  const size = Math.min(H - top - 24, v.hideChoices ? W - 48 : W - 48 - BANK - GAP);
  const left = v.hideChoices ? (W - size) / 2 : 24;
  const y0 = top + (H - top - size) / 2;
  const x = (gx: number) => left + (gx * size) / 100;
  const y = (gy: number) => y0 + (gy * size) / 100;
  return { left, top: y0, size, x, y, bank: { left: left + size + GAP, right: W - 24 } };
}

function shapes(v: Visual<"label_image">, grid: ReturnType<typeof labelGrid>) {
  return v.shapes.map(({ shape, points, label }) => {
    const at = points.map(([gx, gy]) => [grid.x(gx), grid.y(gy)]);
    if (shape === "text") {
      if (at.length !== 1 || !label) throw new Error("label_image: a text takes one point and a label");
      const [x, y] = at[0];
      const size = fitted(label, 24, grid.size);
      const width = runs(label).reduce((sum, run) => sum + runWidth(run, size), 0);
      // Kept inside the picture, as a diagram keeps its texts inside the board;
      // a stacked fraction reaches a little further above and below.
      const centre = Math.max(grid.left + width / 2, Math.min(grid.left + grid.size - width / 2, x));
      const baseline = Math.max(grid.top + size * 0.9, Math.min(grid.top + grid.size - size * 0.6, y + size * 0.35));
      return inlineMath(centre, baseline, label, size);
    }
    const stroke = `fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"`;
    if (shape === "stroke") {
      if (at.length < 2) throw new Error("label_image: a stroke takes two points or more");
      return `<polyline points="${at.map((p) => p.join(",")).join(" ")}" ${stroke}/>`;
    }
    if (at.length !== 2) throw new Error(`label_image: a ${shape} takes two points`);
    const [[x1, y1], [x2, y2]] = at;
    if (shape === "ellipse") return `<ellipse cx="${(x1 + x2) / 2}" cy="${(y1 + y2) / 2}" rx="${Math.abs(x2 - x1) / 2}" ry="${Math.abs(y2 - y1) / 2}" ${stroke}/>`;
    if (shape === "box") return `<rect x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}" ${stroke}/>`;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${stroke}${shape === "arrow" ? ' marker-end="url(#arrow)"' : ""}/>`;
  }).join("");
}

/** A numbered marker: white inside, so it reads over any line of the picture. */
export function marker(x: number, y: number, number: number) {
  return `<circle cx="${x}" cy="${y}" r="${MARKER_RADIUS}" fill="#fff" stroke="${INK}" stroke-width="3"/>` +
    `<text x="${x}" y="${y + 7}" font-size="20" font-weight="700" text-anchor="middle">${number}</text>`;
}

/** The choices' list, one under another, each as large as their room lets it be. */
function bank(v: Visual<"label_image">, grid: ReturnType<typeof labelGrid>) {
  const { left, right } = grid.bank;
  const room = right - left;
  const height = Math.min(48, (grid.size - 8 * (v.choices.length - 1)) / v.choices.length);
  const first = grid.top + (grid.size - v.choices.length * (height + 8) + 8) / 2;
  const size = Math.min(...v.choices.map((choice) => fitted(choice, Math.min(26, height * 0.6), room - 24)));
  return v.choices.map((choice, i) => {
    const y = first + i * (height + 8);
    return `<rect x="${left}" y="${y}" width="${room}" height="${height}" rx="10" fill="#fff" stroke="${INK}" stroke-width="2"/>` +
      text(left + room / 2, y + height / 2 + size * 0.35, choice, { size, weight: 600, room: room - 24 });
  }).join("");
}

export function labelImage(v: Visual<"label_image">, { top, language }: Frame) {
  if (!v.markers.length || v.choices.length < 2) throw new Error("label_image: markers and two choices or more");
  const grid = labelGrid(v, top);
  let out = shapes(v, grid);
  v.markers.forEach((m, i) => {
    out += `<g data-marker="${i}">${marker(grid.x(m.x), grid.y(m.y), i + 1)}</g>`;
  });
  if (!v.hideChoices) out += bank(v, grid);
  const markers = v.markers.map((m, i) => wordsIn(language, "session.board_marker", { number: i + 1, label: m.label }));
  const description = [wordsIn(language, "session.board_markers", { markers: markers.join("; ") })];
  if (!v.hideChoices) description.push(wordsIn(language, "session.board_choices", { choices: v.choices.join(", ") }));
  return { body: out, description: description.join(". ") };
}
