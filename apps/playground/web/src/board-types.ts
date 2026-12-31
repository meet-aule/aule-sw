// Drawing data shared by the room, the renderer and the session history.
// The wire formats are documented in contracts/visuals and contracts/board.
import type { CoordinatePlane } from "./visuals/plane.ts";

export type Fraction = { numerator: number; denominator: number; label?: string; labelled?: boolean };
type Coordinates = [number, number];
type DiagramItem = {
  part: string;
  shape: "text" | "stroke" | "line" | "arrow" | "box" | "ellipse";
  points: Coordinates[];
  label?: string;
};
type Dimensions = { width: number; height: number };
// A gap of an exercise's statement (visuals/blanks.ts): a drop-down, a gap to write in, or one for a tile.
type Blank = { choices?: string[]; typed?: "number" | "text"; label?: string; script?: "super" | "sub" };
type Perimeter = Dimensions & { startWidth: number; startHeight: number; unit: "cm" | "m" };
type Polygon = { unit?: string; labels?: string[]; side?: number } & (
  | { regular: number; sides?: never; points?: never }
  | { sides: [number, number, number]; regular?: never; points?: never }
  | { points: Coordinates[]; regular?: never; sides?: never }
);

// A sorter's line: its labels, its ends' caps and its side (contracts/visuals).
export type Legend = {
  startLabel?: string;
  endLabel?: string;
  startCap?: "arrow" | "bar" | "none";
  endCap?: "arrow" | "bar" | "none";
  position?: "above" | "below";
};
// A question to write the answer to, with text before and after its box.
type Typed = { lines?: string[]; prefix?: string; suffix?: string };
// A ruler and a protractor over a drawing (visuals/measurer.ts): on a polygon
// by its side and corner, on a label_image by a point of its grid.
export type Ruler = {
  length: number; unit?: string; ticks?: 1 | 2 | 4 | 8 | 10 | 16;
  side?: number; at?: Coordinates; angle?: number; scale?: number;
};
export type Protractor = { corner?: number; at?: Coordinates; angle?: number; arm?: number };
type Measured = { ruler?: Ruler; protractor?: Protractor };
export type Shape = { shape: DiagramItem["shape"]; points: Coordinates[]; label?: string };

type VisualData = {
  diagram: { items: DiagramItem[]; mark?: string };
  perimeter: Perimeter;
  exercise: { lines: string[]; options?: string[]; noneOfTheAbove?: boolean; blanks?: Blank[]; tiles?: string[] };
  code: { lines: string[] };
  fraction_bars: { fractions: Fraction[] };
  fraction_circle: { fractions: Fraction[] };
  number_line: {
    from: number; to: number; step: number; marks?: number[]; names?: string[]; jumps?: { from: number; to: number; label?: string }[];
    inequality?: { value: number; rel: "lt" | "le" | "ge" | "gt" }; labelRange?: [number, number]; labelTicks?: boolean;
    labelStyle?: "decimal" | "improper" | "mixed" | "non-reduced";
  };
  dot_array: { rows: number; columns: number };
  counters: { icon?: string; groups: { count: number; fill?: "solid" | "open"; label?: string }[] };
  sorter: { cards: string[]; layout?: "horizontal" | "vertical"; variant?: "scale" | "timeline"; legend?: Legend };
  table: { headers: string[]; cells: string[][] };
  expression: Typed & { labelText?: string; buttonSets?: string[]; extraKeys?: string[]; times?: boolean };
  matrix: Typed & { matrixBoardSize: [number, number] };
  numeric_input: Typed & { labelText?: string; size?: "normal" | "small"; coefficient?: boolean; textAlign?: "left" | "right" | "center" };
  // With `series`, two groups compared: each bar's `values` are one for each, in place of `value`.
  bar_chart: { bars: { label: string; value: number }[]; series?: never }
    | { bars: { label: string; values: [number, number] }[]; series: [string, string] };
  bar_model: { model: "part_whole" | "comparison"; bars: { label: string; value: number }[]; relationLabel: string };
  column_operation: { operator: "+" | "-"; operands: [string, string]; worked?: number };
  long_division: { dividend: number; divisor: number; worked?: number };
  matcher: { left: string[]; right: string[]; headings?: [string, string]; orderMatters?: boolean };
  orderer: { cards: string[]; layout?: "horizontal" | "vertical" };
  rectangle: Dimensions & { unit?: string };
  garden: object;
  plot: {
    chart: "bar" | "line" | "pic" | "histogram" | "dotplot";
    categories: string[];
    values: number[];
    maxY?: number;
    scaleY?: number;
    labelInterval?: number;
    xLabel?: string;
    yLabel?: string;
    picture?: string;
  };
  polygon: Polygon & Measured;
  categorizer: { cards: string[]; bins: string[]; shuffle?: boolean };
  clock: { hour: number; minute?: number; focusHand?: "hour" | "minute"; protractor?: Protractor };
  coordinate_plane: CoordinatePlane;
  contour: { count: number; segments: { from: number; values: number[] }[]; expected: "rising" | "falling" };
  definition: { prompt: string; lines: string[] };
  explanation: { prompt?: string; lines: string[] };
  graded_group: { questions: { text: string; options: string[] }[]; hint?: string };
  map: { map: "peru" | "south_america" | "world"; places?: string[]; route?: boolean; hideNames?: boolean; divided?: boolean; area?: string; divisions?: string[]; relief?: boolean; rivers?: string[] };
  label_image: { shapes: Shape[]; markers: { x: number; y: number; label: string }[]; choices: string[]; hideChoices?: boolean } & Measured;
};

// What the student can do on a drawing to answer it (board-answer.ts). The
// tutor keeps the drawing's `answer`: it never reaches a screen.
export type Respond = {
  mode: string; snapDivisions?: number;
  // exercise with choices: how many the student must mark.
  choose?: number;
  // plot: how many places between two lines of the scale a bar or point stops at.
  snapsPerLine?: number;
  // number_line: the parts the student may cut it into, where the point starts, and its number written beside it.
  divisionRange?: [number, number]; initialX?: number; showTooltips?: boolean;
};

export type Visual<K extends keyof VisualData = keyof VisualData> = {
  [P in K]: { kind: P; title?: string; respond?: Respond } & VisualData[P];
}[K];

export type BoardScene = (
  | { kind: "rectangle"; width: number; height: number }
  | { kind: "bars" | "circles"; rows: Coordinates[] }
  | Visual<"perimeter" | "diagram">
) & { mark?: string };

export type RenderOptions = { language?: string; mark?: string; point?: string | null; drawParts?: string[] };
export type BoardFrame = { visual: Visual; scene: BoardScene | null; point: string | null; options?: RenderOptions; editable?: boolean };
export type HistoryStep = BoardFrame & { key: string; narration: string };
