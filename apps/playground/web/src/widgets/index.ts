// The answers this page takes on the board, by kind and mode as the contract
// names them (contracts/board/answer.v1.schema.json, `oneOf`). A new family is
// a file here and one line below; the tutor learns that the page takes it from
// the board's acknowledgement (board-rpc.ts), and draws the rest to be
// answered by voice.

import { mountExerciseChoice } from "./exercise-choice.ts";
import { mountGradedGroup } from "./graded-group-choice.ts";
import { mountLabelImage } from "./label-image-label.ts";
import { mountNumberLinePoint } from "./number-line-point.ts";

import type { MountWidget } from "../board-answer.ts";

export const WIDGETS: Readonly<Record<string, MountWidget>> = Object.freeze({
  "number_line.point": mountNumberLinePoint,
  "exercise.choice": mountExerciseChoice,
  "exercise.choices": mountExerciseChoice,
  "graded_group.choice": mountGradedGroup,
  "label_image.label": mountLabelImage,
  "label_image.labels": mountLabelImage,
});
