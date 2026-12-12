// Drawing data shared by the room, the renderer and the session history.
// The wire formats are documented in contracts/visuals and contracts/board.
export type Fraction = { numerator: number; denominator: number; label?: string; labelled?: boolean };
type Coordinates = [number, number];
type DiagramItem = {
  part: string;
  shape: "text" | "stroke" | "line" | "arrow" | "box" | "ellipse";
  points: Coordinates[];
  label?: string;
};
type Dimensions = { width: number; height: number };
type Perimeter = Dimensions & { startWidth: number; startHeight: number; unit: "cm" | "m" };
type Polygon = { unit?: string; labels?: string[]; side?: number } & (
  | { regular: number; sides?: never; points?: never }
  | { sides: [number, number, number]; regular?: never; points?: never }
  | { points: Coordinates[]; regular?: never; sides?: never }
);

// A question to write the answer to, with text before and after its box.
type Typed = { lines?: string[]; prefix?: string; suffix?: string };

type VisualData = {
  diagram: { items: DiagramItem[]; mark?: string };
  perimeter: Perimeter;
  exercise: { lines: string[]; options?: string[] };
  code: { lines: string[] };
  fraction_bars: { fractions: Fraction[] };
  fraction_circle: { fractions: Fraction[] };
  number_line: {
    from: number; to: number; step: number; marks?: number[]; jumps?: { from: number; to: number; label?: string }[];
    labelStyle?: "decimal" | "improper" | "mixed" | "non-reduced";
  };
  dot_array: { rows: number; columns: number };
  counters: { icon?: string; groups: { count: number; fill?: "solid" | "open"; label?: string }[] };
  table: { headers: string[]; cells: string[][] };
  expression: Typed & { labelText?: string; buttonSets?: string[]; extraKeys?: string[]; times?: boolean };
  matrix: Typed & { matrixBoardSize: [number, number] };
  numeric_input: Typed & { labelText?: string; size?: "normal" | "small"; coefficient?: boolean; textAlign?: "left" | "right" | "center" };
  bar_chart: { bars: { label: string; value: number }[] };
  bar_model: { model: "part_whole" | "comparison"; bars: { label: string; value: number }[]; relationLabel: string };
  column_operation: { operator: "+" | "-"; operands: [string, string]; worked?: number };
  long_division: { dividend: number; divisor: number; worked?: number };
  rectangle: Dimensions & { unit?: string };
  garden: object;
  polygon: Polygon;
  clock: { hour: number; minute?: number; focusHand?: "hour" | "minute" };
  contour: { count: number; segments: { from: number; values: number[] }[]; expected: "rising" | "falling" };
};

// What the student can do on a drawing to answer it (board-answer.ts). The
// tutor keeps the drawing's `answer`: it never reaches a screen.
export type Respond = { mode: string; snapDivisions?: number };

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
