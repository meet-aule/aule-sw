// A matrix or a table filled box by box (respond {mode: "cells"} on a
// matrix, {mode: "cells"} or {mode: "rows"} on a table), as Khan Academy's
// Perseus matrix and table widgets take them. The drawing's boxes are too
// small to tap on a phone, so under it the same grid is laid out at a
// finger's size: a field for each box, with the table's given cells and
// headers as text, and one number keypad (keypad.ts) that writes in the field
// last chosen. What is written shows in the drawing's boxes too, and a tap on
// one of those takes its field, with the keys in sight. Tab moves from box
// to box and Enter sends, as «Listo» does.

import { attachField, mountKeys, onTap, showKeys, shown, type KeypadOptions } from "../keypad.ts";
import { written } from "./typed.ts";

import type { AnswerHost, AnswerWidget } from "../board-answer.ts";
import type { Visual } from "../board-types.ts";

const SVG = "http://www.w3.org/2000/svg";

/** A box: where it is in the grid under the drawing, and its mark in the drawing. */
type Box = { row: number; column: number; mark: string };

/** The boxes of a matrix, row by row; of a table, its ? cells, with the cells it shows. */
function layout(visual: Visual<"matrix"> | Visual<"table">) {
  if (visual.kind === "matrix") {
    const [rows, columns] = visual.matrixBoardSize;
    const boxes: Box[] = [];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) boxes.push({ row, column, mark: `[data-row="${row}"][data-column="${column}"]` });
    }
    return { rows, columns, headers: null, given: null, boxes };
  }
  const columns = visual.headers.length;
  const given = visual.cells.map((row) => Array.from({ length: columns }, (_, i) => row[i] ?? ""));
  const boxes: Box[] = [];
  given.forEach((row, r) => row.forEach((cell, c) => {
    if (cell.trim() === "?") boxes.push({ row: r, column: c, mark: `[data-blank="${boxes.length}"]` });
  }));
  return { rows: given.length, columns, headers: visual.headers, given, boxes };
}

export function mountCells(host: AnswerHost): AnswerWidget {
  const visual = host.visual as Visual<"matrix"> | Visual<"table">;
  const options: KeypadOptions = { pad: "number", language: host.language };
  const document = host.panel.ownerDocument;
  const { rows, columns, headers, given, boxes } = layout(visual);
  const previous = visual.kind === "matrix"
    ? (host.state?.cells as unknown[][] | undefined)?.flat()
    : (host.state?.blanks as unknown[] | undefined);

  const hint = document.createElement("p");
  hint.className = "board-answer-hint";
  hint.textContent = host.say("session.answer_cells_hint");
  const grid = document.createElement("div");
  grid.className = `answer-cells answer-cells-${visual.kind}`;
  grid.setAttribute("role", "group");
  grid.style.setProperty("--columns", String(columns));
  if (headers) {
    for (const header of headers) {
      const head = document.createElement("span");
      head.className = "answer-cells-header";
      head.textContent = header;
      grid.append(head);
    }
  }
  let last: HTMLInputElement | null = null;
  const fields: HTMLInputElement[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = boxes.findIndex((box) => box.row === row && box.column === column);
      if (index < 0) {
        const cell = document.createElement("span");
        cell.className = "answer-cells-given";
        cell.textContent = given?.[row][column] ?? "";
        grid.append(cell);
        continue;
      }
      const header = headers?.[column];
      const field = attachField(document.createElement("input"), options, {
        name: host.say("session.answer_cell", { row: row + 1, column: header ?? column + 1 }),
        text: typeof previous?.[index] === "string" ? previous[index] as string : "",
        changed: () => {
          mirror();
          host.changed();
        },
        submit: () => host.submit(),
      });
      field.className = "keypad-field answer-cell";
      field.addEventListener("focus", () => { last = field; });
      onTap(field, (finger) => {
        if (finger) showKeys(keys, field);
      });
      fields.push(field);
      grid.append(field);
    }
  }
  host.panel.append(hint, grid);
  const keys = mountKeys(host.panel, options, { say: (key) => host.say(key), target: () => last ?? fields[0] ?? null });

  const marks = boxes.map((box) => host.svg?.querySelector<SVGRectElement>(`[data-input="cell"]${box.mark}`) ?? null);
  // A box of the drawing is what a child taps to write in it: its field takes the keyboard's place,
  // and under a finger the keys come into sight with it.
  const taken = marks.map((mark, i) => mark && onTap(mark, (finger) => {
    if (!fields[i] || fields[i].disabled) return;
    fields[i].focus();
    if (finger) showKeys(keys, fields[i]);
  }));
  const layer = host.svg ? document.createElementNS(SVG, "g") : null;
  if (layer && host.svg) {
    layer.setAttribute("class", "board-answer-layer");
    layer.setAttribute("aria-hidden", "true");
    host.svg.append(layer);
  }
  function mirror() {
    if (!layer) return;
    layer.replaceChildren();
    fields.forEach((field, i) => {
      const mark = marks[i];
      if (mark && field.value) written(layer, mark, shown(field.value));
    });
  }
  mirror();

  return {
    state() {
      const values = fields.map((field) => field.value);
      if (!values.some((value) => value.trim())) return null;
      if (visual.kind === "matrix") {
        return { cells: Array.from({ length: rows }, (_, r) => values.slice(r * columns, (r + 1) * columns)) };
      }
      return { blanks: values };
    },
    lock(locked) {
      for (const field of fields) field.disabled = locked;
      keys.lock(locked);
    },
    destroy() {
      for (const off of taken) off?.();
      hint.remove();
      grid.remove();
      keys.destroy();
      layer?.remove();
    },
  };
}
