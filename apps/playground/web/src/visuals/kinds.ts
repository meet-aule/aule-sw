// The board's registry: the function that draws each kind of the contract
// (contracts/visuals/visual.v1.schema.json), exported under the kind's own
// name. A new kind is a module in this folder (built from ./design.ts) and one
// line here; visuals/index.ts does not compile while a kind of board-types.ts
// has no line. Kept in the kinds' alphabetical order.
export { barChart as bar_chart } from "./bar-chart.ts";
export { barModel as bar_model, columnOperation as column_operation, longDivision as long_division } from "./methods.ts";
export { categorizer, matcher, orderer, sorter } from "./arrange.ts";
export { clock } from "./clock.ts";
export { code } from "./code.ts";
export { contour } from "./contour.ts";
export { coordinatePlane as coordinate_plane } from "./coordinate-plane.ts";
export { counters } from "./counters.ts";
export { definition } from "./definition.ts";
export { diagram } from "./diagram.ts";
export { dotArray as dot_array } from "./dot-array.ts";
export { exercise } from "./exercise.ts";
export { expression, matrix, numericInput as numeric_input } from "./inputs.ts";
export { explanation } from "./explanation.ts";
export { fractionBars as fraction_bars, fractionCircle as fraction_circle } from "./fractions.ts";
export { garden, rectangle } from "./rectangle.ts";
export { gradedGroup as graded_group } from "./graded-group.ts";
export { labelImage as label_image } from "./label-image.ts";
export { map } from "./map.ts";
export { numberLine as number_line } from "./number-line.ts";
export { perimeter } from "./perimeter.ts";
export { plot } from "./plot.ts";
export { polygon } from "./polygon.ts";
export { table } from "./table.ts";
