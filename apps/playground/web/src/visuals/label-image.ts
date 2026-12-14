// A picture to label: Aule's own drawing, numbered markers on it and the names
// to label them with, as Khan Academy's Perseus label-image widget puts
// markers on an image (packages/perseus/src/widgets/label-image). The picture
// is drawn here from shapes, never fetched: no image leaves or enters the page.
// Each marker carries its number, so a child can answer by voice («el 2 es el
// tallo») where Perseus has only a dot to click.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, H, INK, inlineMath, lineBox, mathWidth, SPACE, STROKE, text, TYPE, W } from "./design.ts";
import { named } from "./reveal.ts";
import type { Frame } from "./types.ts";

// The list of choices beside the picture, and the air between them.
const BANK = 300;
const GAP = 28;
// A marker's number is written at the smallest readable size, in a ring round it.
export const MARKER_RADIUS = 22;
const CHOICE_GAP = 6;

/**
 * Where the picture's square grid is on the board, under the drawing's title
 * (`top`, as renderVisual and boardTop give it): x and y from 0 to 100, y down,
 * the same size both ways so that its angles and lengths are true (a
 * protractor or a ruler over it reads what the grid says). Beside it, when
 * the choices are shown, their list.
 */
export function labelGrid(v: Pick<Visual<"label_image">, "hideChoices">, top: number) {
  const size = Math.min(H - top - SPACE.edge - 8, v.hideChoices ? W - 2 * SPACE.edge : W - 2 * SPACE.edge - BANK - GAP);
  const left = v.hideChoices ? (W - size) / 2 : SPACE.edge + 8;
  const y0 = top + (H - SPACE.edge - top - size) / 2;
  const x = (gx: number) => left + (gx * size) / 100;
  const y = (gy: number) => y0 + (gy * size) / 100;
  return { left, top: y0, size, x, y, bank: { left: left + size + GAP, right: W - SPACE.edge } };
}

function shapes(v: Visual<"label_image">, grid: ReturnType<typeof labelGrid>) {
  return v.shapes.map(({ shape, points, label }) => {
    const at = points.map(([gx, gy]) => [grid.x(gx), grid.y(gy)]);
    if (shape === "text") {
      if (at.length !== 1 || !label) throw new Error("label_image: a text takes one point and a label");
      const [x, y] = at[0];
      const size = Math.max(TYPE.floor, Math.min(TYPE.label, Math.floor((grid.size / mathWidth(label, 1)) * 10) / 10));
      const width = mathWidth(label, size);
      const box = lineBox(label, size);
      // Kept inside the picture, as a diagram keeps its texts inside the board.
      const centre = Math.max(grid.left + width / 2, Math.min(grid.left + grid.size - width / 2, x));
      const baseline = Math.max(grid.top + box.up, Math.min(grid.top + grid.size - box.down, y + (box.up - box.down) / 2));
      return inlineMath(centre, Math.round(baseline * 10) / 10, label, size);
    }
    const stroke = `fill="none" stroke="${INK}" stroke-width="${STROKE.regular}" stroke-linecap="round" stroke-linejoin="round"`;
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
  return `<circle cx="${x}" cy="${y}" r="${MARKER_RADIUS}" fill="#fff" stroke="${INK}" stroke-width="${STROKE.regular}"/>` +
    `<text x="${x}" y="${Math.round((y + 0.35 * TYPE.min) * 10) / 10}" font-size="${TYPE.min}" font-weight="700" text-anchor="middle">${number}</text>`;
}

/**
 * Where the choices' list is beside the picture: a box for each, one under
 * another, and the one size all are written at, the largest their boxes and
 * the list's width hold. The answer widget takes a tap on each box.
 */
export function bankBoxes(v: Pick<Visual<"label_image">, "choices">, grid: ReturnType<typeof labelGrid>) {
  const { left, right } = grid.bank;
  const room = right - left;
  const count = v.choices.length;
  const height = Math.min(Math.round(TYPE.label * 1.6), (grid.size - CHOICE_GAP * (count - 1)) / count);
  const first = grid.top + (grid.size - count * (height + CHOICE_GAP) + CHOICE_GAP) / 2;
  const size = Math.min(...v.choices.map((choice) => fitted(choice, Math.min(TYPE.label, height / 1.25), room - 24, TYPE.floor)));
  return { size, gap: CHOICE_GAP, boxes: v.choices.map((_, i) => ({ x: left, y: first + i * (height + CHOICE_GAP), width: room, height })) };
}

/** The choices' list, as `bankBoxes` lays it out. */
function bank(v: Visual<"label_image">, grid: ReturnType<typeof labelGrid>) {
  const { size, boxes } = bankBoxes(v, grid);
  return v.choices.map((choice, i) => {
    const { x, y, width, height } = boxes[i];
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="10" fill="#fff" stroke="${INK}" stroke-width="${STROKE.thin}"/>` +
      text(x + width / 2, Math.round((y + height / 2 + 0.35 * size) * 10) / 10, choice, { size, weight: 600, room: width - 24 + 1, least: TYPE.floor });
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
  return { body: out, description: named(v, language, description) };
}
