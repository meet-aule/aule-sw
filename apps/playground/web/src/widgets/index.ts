// The answers this page takes on the board, by kind and mode as the contract
// names them (contracts/board/answer.v1.schema.json, `oneOf`). A new family is
// a file here and one line below; the tutor learns that the page takes it from
// the board's acknowledgement (board-rpc.ts), and draws the rest to be
// answered by voice.

import { mountExerciseBlanks } from "./exercise-blanks.ts";
import { mountArrange } from "./arrange.ts";
import { PLANE_WIDGETS } from "./coordinate-plane-graph.ts";
import { mountCells } from "./cells.ts";
import { mountExerciseChoice } from "./exercise-choice.ts";
import { mountGradedGroup } from "./graded-group-choice.ts";
import { mountLabelImage } from "./label-image-label.ts";
import { mountNumberLinePoint } from "./number-line-point.ts";
import { mountPlotValues } from "./plot-values.ts";
import { mountTyped } from "./typed.ts";

import type { MountWidget } from "../board-answer.ts";

export const WIDGETS: Readonly<Record<string, MountWidget>> = Object.freeze({
  "categorizer.arrange": mountArrange,
  "matcher.arrange": mountArrange,
  "orderer.arrange": mountArrange,
  "sorter.arrange": mountArrange,
  "number_line.point": mountNumberLinePoint,
  "number_line.inequality": mountNumberLinePoint,
  "exercise.choice": mountExerciseChoice,
  "exercise.choices": mountExerciseChoice,
  "exercise.blanks": mountExerciseBlanks,
  "plot.values": mountPlotValues,
  ...PLANE_WIDGETS,
  "expression.typed": mountTyped,
  "matrix.cells": mountCells,
  "numeric_input.typed": mountTyped,
  "table.cells": mountCells,
  "table.rows": mountCells,
  "graded_group.choice": mountGradedGroup,
  "label_image.label": mountLabelImage,
  "label_image.labels": mountLabelImage,
});
