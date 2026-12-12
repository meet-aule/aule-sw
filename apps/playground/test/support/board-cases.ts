// Invented inputs for the board's drawings (contracts/visuals), drawn from a
// seeded generator so that every run, here and in CI, checks the same cases and
// a failure can be replayed from the input it prints. Each generator stays
// inside what the contract and the agent accept. The words are made up.
import type { Visual } from "../../web/src/board-types.ts";

export type Random = {
  next(): number;
  int(lo: number, hi: number): number;
  pick<T>(list: readonly T[]): T;
  chance(p: number): boolean;
};

// Mulberry32: small and fast, and spreads cases well enough for tests.
export function random(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, int, pick: (list) => list[int(0, list.length - 1)], chance: (p) => next() < p };
}

const WORDS = [
  "manzanas", "peras", "lado", "base", "altura", "total", "parte", "rojas", "azules", "días",
  "litros", "metros", "cm", "?", "x", "3/4", "1/2", "12", "7.5", "0.25", "+3", "−2", "=", "×",
  "pasos", "grupo", "cada", "uno", "de", "suma", "Ñandú", "Total", "Lunes", "Árbol",
];

/** A made-up text of 1 to `most` characters with no space at either end. */
export function words(r: Random, most: number) {
  const length = r.int(1, most);
  let out = r.pick(WORDS);
  while (out.length < length) out += " " + r.pick(WORDS);
  return out.slice(0, length).trim() || "?";
}

function list<T>(r: Random, least: number, most: number, item: () => T) {
  return Array.from({ length: r.int(least, most) }, item);
}

function distinct(r: Random, least: number, most: number, item: () => string) {
  const wanted = r.int(least, most);
  const out = new Set<string>();
  while (out.size < wanted) out.add(item());
  return [...out];
}

function shuffle<T>(r: Random, items: T[]) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** `n` digits; zeros are more common than chance so subtraction borrows through them. */
export function digits(r: Random, n: number, zeros = 0.3) {
  let out = "";
  for (let i = 0; i < n; i++) out += r.chance(zeros) ? "0" : String(r.int(1, 9));
  return out;
}

const title = (r: Random) => (r.chance(0.4) ? { title: words(r, 80) } : {});

export function fraction(r: Random) {
  const numerator = r.int(0, 24);
  const denominator = r.int(1, 12);
  return {
    numerator,
    denominator,
    ...(r.chance(0.3) ? { labelled: r.chance(0.5) } : {}),
    ...(r.chance(0.2) ? { label: words(r, 20) } : {}),
  };
}

// A number line in whole counts of 10^-places, so a test can name every tick
// exactly and compare it with what the drawing writes.
export type NumberLineCase = {
  visual: Visual<"number_line">;
  places: number;
  from: number;
  to: number;
  step: number;
  marks: number[];
  jumps: { from: number; to: number; label?: string }[];
};

const STEPS = [[1, 1, 2, 5, 10, 25, 100], [1, 2, 5], [1, 5, 25], [1, 5]];

/**
 * A line the agent accepts: from below to, at most a thousand steps, and marks
 * and jumps inside it. `exact` makes the span a whole number of steps; a line
 * that is not ends between two steps, written with one more decimal.
 */
export function numberLine(r: Random, exact = true): NumberLineCase {
  const kind = r.pick([0, 0, 0, 1, 1, 2, 3]);
  const places = kind + (exact ? 0 : 1);
  const scale = 10 ** places;
  const step = r.pick(STEPS[kind]) * (exact ? 1 : 10);
  const count = r.chance(0.8) ? r.int(1, 20) : r.int(21, 1000);
  const from = r.int(-60, 60) * (r.chance(0.5) ? step : 1);
  const to = from + count * step + (exact ? 0 : r.int(1, step - 1));
  const point = () => (r.chance(0.5) ? from + r.int(0, count) * step : r.int(from, to));
  const marks = list(r, 0, 8, point);
  const jumps = list(r, 0, 6, () => {
    const [a, b] = [point(), point()];
    const size = Math.abs(b - a) / scale;
    const label = r.pick([undefined, `${b < a ? "−" : "+"}${size}`, words(r, 12)]);
    return label ? { from: a, to: b, label } : { from: a, to: b };
  });
  const visual: Visual<"number_line"> = {
    kind: "number_line",
    from: from / scale,
    to: to / scale,
    step: step / scale,
    ...(marks.length ? { marks: marks.map((n) => n / scale) } : {}),
    ...(jumps.length ? { jumps: jumps.map((j) => ({ ...j, from: j.from / scale, to: j.to / scale })) } : {}),
  };
  return { visual, places, from, to, step, marks, jumps };
}

/** A column operand as the contract writes it: up to five whole digits and two decimals. */
export function operand(r: Random) {
  const whole = r.chance(0.12) ? "0" : String(r.int(1, 9)) + digits(r, r.int(0, 4));
  const places = r.pick([0, 0, 1, 2]);
  return places ? `${whole}.${digits(r, places)}` : whole;
}

/** The value of a decimal operand in hundredths, exactly. */
export const hundredths = (n: string) => {
  const [whole, decimals = ""] = n.split(".");
  return BigInt(whole + decimals.padEnd(2, "0"));
};

export function columnOperands(r: Random, operator: "+" | "-"): [string, string] {
  const [a, b] = [operand(r), operand(r)];
  return operator === "-" && hundredths(a) < hundredths(b) ? [b, a] : [a, b];
}

const TRIPLES = [[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25], [20, 21, 29], [9, 40, 41]];

/** Three lengths that close a triangle, as base, left and right; a third are right triangles. */
export function triangle(r: Random): [number, number, number] {
  if (r.chance(0.3)) {
    const k = r.pick([1, 2, 0.5, 1.5, 3]);
    const [a, b, c] = shuffle(r, r.pick(TRIPLES).map((n) => n * k));
    return [a, b, c];
  }
  const side = () => (r.chance(0.6) ? r.int(1, 50) : r.int(1, 500) / 10);
  for (;;) {
    const sides: [number, number, number] = [side(), side(), side()];
    const longest = Math.max(...sides);
    if (longest < sides[0] + sides[1] + sides[2] - longest) return sides;
  }
}

/** Corners in order, either way round: L shapes, rectangles, trapezoids and convex shapes. */
export function corners(r: Random): [number, number][] {
  const n = () => r.int(1, 20);
  let points: [number, number][];
  const shape = r.int(0, 4);
  if (shape === 0) {
    const [w, h] = [r.int(2, 20), r.int(2, 20)];
    const [x, y] = [r.int(1, w - 1), r.int(1, h - 1)];
    points = [[0, 0], [w, 0], [w, y], [x, y], [x, h], [0, h]];
  } else if (shape === 1) {
    const [w, h] = [n(), n()];
    points = [[0, 0], [w, 0], [w, h], [0, h]];
  } else if (shape === 2) {
    const [w, h] = [r.int(4, 20), n()];
    const [a, b] = [r.int(0, Math.floor(w / 2) - 1), r.int(0, Math.floor(w / 2) - 1)];
    points = [[0, 0], [w, 0], [w - b, h], [a, h]];
  } else if (shape === 3) {
    const [w, h, s] = [n(), n(), r.int(-10, 10)];
    points = [[0, 0], [w, 0], [w + s, h], [s, h]];
  } else {
    const count = r.int(3, 12);
    const angles = Array.from({ length: count }, () => r.next() * 2 * Math.PI).sort((a, b) => a - b);
    points = angles.map((a) => [Math.round(Math.cos(a) * 100) / 10, Math.round(Math.sin(a) * 100) / 10]);
    // Rounding can put two corners on one spot or three in a line; start again then.
    const area = points.reduce((sum, [x1, y1], i) => {
      const [x2, y2] = points[(i + 1) % count];
      return sum + x1 * y2 - x2 * y1;
    }, 0);
    if (new Set(points.map(String)).size < count || Math.abs(area) < 1) return corners(r);
  }
  return r.chance(0.5) ? points.reverse() : points;
}

const UNITS = [undefined, "cm", "m", "km", "mm"];
const sideLabel = (r: Random) => r.pick(["?", "a", "", words(r, 12), `${r.int(1, 99)} cm`]);

export function polygon(r: Random): Visual<"polygon"> {
  const unit = r.pick(UNITS);
  const extra = { ...(unit ? { unit } : {}) };
  const shape = r.int(0, 2);
  if (shape === 0) {
    const regular = r.int(3, 12);
    return {
      kind: "polygon", regular, ...extra,
      ...(r.chance(0.6) ? { side: r.int(1, 200) / 4 } : {}),
      ...(r.chance(0.3) ? { labels: list(r, 1, regular, () => sideLabel(r)) } : {}),
    };
  }
  if (shape === 1) {
    return { kind: "polygon", sides: triangle(r), ...extra, ...(r.chance(0.4) ? { labels: list(r, 1, 3, () => sideLabel(r)) } : {}) };
  }
  const points = corners(r);
  return { kind: "polygon", points, ...extra, ...(r.chance(0.7) ? { labels: list(r, 1, points.length, () => sideLabel(r)) } : {}) };
}

/** One random drawing of each kind the board draws, inside the contract. */
export const drawings: Record<string, (r: Random) => Visual> = {
  exercise: (r) => ({
    kind: "exercise", ...title(r),
    lines: list(r, 1, 6, () => words(r, 60)),
    ...(r.chance(0.3) ? { options: distinct(r, 2, 4, () => words(r, 40)) } : {}),
  }),
  code: (r) => ({
    kind: "code", ...title(r),
    lines: list(r, 1, 6, () => (" ".repeat(4 * r.int(0, 3)) + words(r, 44).replace(/ /g, r.pick([" ", " = ", "("]))).slice(0, 60)),
  }),
  fraction_bars: (r) => ({ kind: "fraction_bars", ...title(r), fractions: list(r, 1, 4, () => fraction(r)) }),
  fraction_circle: (r) => ({ kind: "fraction_circle", ...title(r), fractions: list(r, 1, 4, () => fraction(r)) }),
  number_line: (r) => ({ ...numberLine(r, r.chance(0.8)).visual, ...title(r) }),
  dot_array: (r) => ({ kind: "dot_array", ...title(r), rows: r.int(1, 12), columns: r.int(1, 12) }),
  counters: (r) => ({
    kind: "counters", ...title(r),
    ...(r.chance(0.3) ? { icon: r.pick(["🦕", "⚽", "✏️", "⭐", "🃏", "🍎", "🍬", "🎈", "🪙", "🪁"]) } : {}),
    groups: list(r, 1, 6, () => ({
      count: r.int(1, 30),
      ...(r.chance(0.5) ? { fill: r.pick(["solid", "open"] as const) } : {}),
      ...(r.chance(0.6) ? { label: words(r, 20) } : {}),
    })),
  }),
  table: (r) => {
    const headers = list(r, 1, 5, () => words(r, 24));
    return {
      kind: "table", ...title(r), headers,
      cells: list(r, 1, 6, () => list(r, 1, 5, () => r.pick(["", "?", words(r, 24)]))),
    };
  },
  bar_chart: (r) => {
    // Bars share a few values, so neighbours stand level and their value labels meet.
    const values = list(r, 1, 3, () => r.pick([
      r.int(0, 20), r.int(0, 1000), r.int(0, 1_000_000), r.int(0, 1000) / 4, r.int(0, 10 ** 6) / 10 ** 4,
      r.int(1, 10 ** 9) / 10 ** 6, r.int(1, 9) / 3,
    ]));
    return { kind: "bar_chart", ...title(r), bars: list(r, 1, 8, () => ({ label: words(r, 16), value: r.pick(values) })) };
  },
  bar_model: (r) => {
    const model = r.pick(["part_whole", "comparison"] as const);
    return {
      kind: "bar_model", ...title(r), model,
      bars: list(r, 2, model === "comparison" ? 2 : 4, () => ({
        label: words(r, 16),
        value: r.pick([r.int(1, 20), r.int(1, 1_000_000), r.int(1, 1000) / 8]),
      })),
      relationLabel: words(r, 24),
    };
  },
  column_operation: (r) => {
    const operator = r.pick(["+", "-"] as const);
    const operands = columnOperands(r, operator);
    const columns = Math.max(...operands.map((n) => n.split(".")[0].length)) +
      Math.max(...operands.map((n) => (n.split(".")[1] ?? "").length));
    return { kind: "column_operation", ...title(r), operator, operands, worked: r.int(0, columns) };
  },
  long_division: (r) => {
    const dividend = r.int(0, 9999);
    const divisor = r.chance(0.5) ? r.int(1, 12) : r.int(1, 999);
    return { kind: "long_division", ...title(r), dividend, divisor, worked: r.int(0, String(Math.floor(dividend / divisor)).length) };
  },
  rectangle: (r) => {
    const side = () => r.pick([r.int(1, 50), r.int(1, 200) / 10, r.int(1, 10_000)]);
    const unit = r.pick(UNITS);
    return { kind: "rectangle", ...title(r), width: side(), height: side(), ...(unit ? { unit } : {}) };
  },
  polygon: (r) => ({ ...polygon(r), ...title(r) }),
  clock: (r) => ({
    kind: "clock", ...title(r), hour: r.int(1, 12),
    ...(r.chance(0.8) ? { minute: r.int(0, 59) } : {}),
    ...(r.chance(0.5) ? { focusHand: r.pick(["hour", "minute"] as const) } : {}),
  }),
  contour: (r) => {
    const count = r.int(2, 64);
    return {
      kind: "contour", count, expected: r.pick(["rising", "falling"] as const),
      segments: list(r, 1, 16, () => {
        const from = r.int(0, count - 1);
        return { from, values: list(r, 1, count - from, () => r.int(-240, 240) / 20) };
      }),
    };
  },
  perimeter: (r) => {
    const [startWidth, startHeight] = [r.int(1, 50), r.int(1, 50)];
    const sum = startWidth + startHeight;
    const width = r.int(Math.max(1, sum - 50), Math.min(50, sum - 1));
    return { kind: "perimeter", startWidth, startHeight, width, height: sum - width, unit: r.pick(["cm", "m"] as const) };
  },
  diagram: (r) => {
    const point = (): [number, number] => [r.int(0, 100), r.int(0, 100)];
    const parts = shuffle(r, ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"]).slice(0, r.int(1, 8));
    return {
      kind: "diagram",
      items: parts.map((part) => {
        const shape = r.pick(["text", "line", "arrow", "box", "ellipse", "stroke"] as const);
        if (shape === "text") return { part, shape, points: [point()], label: words(r, 48) };
        return { part, shape, points: list(r, 2, shape === "stroke" ? 12 : 2, point) };
      }),
    };
  },
  definition: (r) => ({ kind: "definition", ...title(r), prompt: words(r, 40), lines: list(r, 1, 6, () => words(r, 60)) }),
  explanation: (r) => ({
    kind: "explanation", ...title(r), lines: list(r, 1, 6, () => words(r, 60)), ...(r.chance(0.5) ? { prompt: words(r, 40) } : {}),
  }),
  graded_group: (r) => ({
    kind: "graded_group", ...title(r),
    questions: list(r, 1, 2, () => ({ text: words(r, 50), options: distinct(r, 2, 4, () => words(r, 12)) })),
    ...(r.chance(0.5) ? { hint: words(r, 120) } : {}),
  }),
  label_image: (r) => labelImage(r),
};

/** A picture to label: shapes, markers apart (as the agent asks) and its choices. */
export function labelImage(r: Random): Visual<"label_image"> {
  const point = (): [number, number] => [r.int(0, 100), r.int(0, 100)];
  const markers: { x: number; y: number; label: string }[] = [];
  for (let i = r.int(1, 8); i > 0; i--) {
    const [x, y] = point();
    if (markers.every((m) => Math.hypot(m.x - x, m.y - y) >= 14)) markers.push({ x, y, label: words(r, 40) });
  }
  if (!markers.length) markers.push({ x: 50, y: 50, label: words(r, 40) });
  return {
    kind: "label_image", ...title(r),
    shapes: list(r, 1, 12, () => {
      const shape = r.pick(["text", "line", "arrow", "box", "ellipse", "stroke"] as const);
      if (shape === "text") return { shape, points: [point()], label: words(r, 24) };
      // Opposite corners of a box or an ellipse differ in both x and y.
      const a = point(), b: [number, number] = [(a[0] + r.int(1, 100)) % 101, (a[1] + r.int(1, 100)) % 101];
      return { shape, points: shape === "stroke" ? [a, b, ...list(r, 0, 10, point)] : [a, b] };
    }),
    markers,
    choices: distinct(r, 2, 8, () => words(r, 20)),
    ...(r.chance(0.3) ? { hideChoices: r.chance(0.5) } : {}),
  };
}

// Short words, as a child's board has them: a label of a few letters, a number.
const SHORT = ["2", "5 cm", "1/2", "?", "rojas", "total", "Lunes", "x", "12,5", "3 m", "azul", "día 3", "100"];
const short = (r: Random) => r.pick(SHORT);
const shortTitle = (r: Random) => (r.chance(0.4) ? { title: words(r, 36) } : {});

/**
 * One random drawing of each kind with no more text than a board holds at the
 * design system's smallest size (TYPE.min): a short title, a few short labels,
 * statements of a few lines. Every text of these must be drawn at least that
 * large; the contract allows more, which then shrinks (see `drawings`).
 */
export const readable: Record<string, (r: Random) => Visual> = {
  exercise: (r) => ({
    kind: "exercise", ...shortTitle(r),
    lines: list(r, 1, 3, () => words(r, 36)),
    ...(r.chance(0.4) ? { options: distinct(r, 2, 4, () => short(r)) } : {}),
  }),
  code: (r) => ({ kind: "code", ...shortTitle(r), lines: list(r, 1, 5, () => (" ".repeat(4 * r.int(0, 2)) + words(r, 24)).slice(0, 30)) }),
  fraction_bars: (r) => ({ kind: "fraction_bars", ...shortTitle(r), fractions: list(r, 1, 4, () => ({ ...fraction(r), label: undefined })) }),
  fraction_circle: (r) => ({ kind: "fraction_circle", ...shortTitle(r), fractions: list(r, 1, 3, () => ({ ...fraction(r), label: undefined })) }),
  number_line: (r) => {
    const { visual } = numberLine(r, true);
    const jumps = (visual.jumps ?? []).slice(0, 2).map(({ from, to }) => ({ from, to, label: r.pick(["+2", "−3", "+10", "?"]) }));
    return { ...visual, ...(jumps.length ? { jumps } : { jumps: undefined }), ...shortTitle(r) };
  },
  counters: (r) => ({
    kind: "counters", ...shortTitle(r),
    groups: list(r, 1, 3, () => ({ count: r.int(1, 12), ...(r.chance(0.6) ? { label: short(r) } : {}) })),
  }),
  table: (r) => {
    const columns = r.int(1, 4);
    return { kind: "table", ...shortTitle(r), headers: list(r, columns, columns, () => short(r)), cells: list(r, 1, 4, () => list(r, columns, columns, () => short(r))) };
  },
  bar_chart: (r) => ({ kind: "bar_chart", ...shortTitle(r), bars: list(r, 1, 8, () => ({ label: short(r), value: r.pick([r.int(0, 20), r.int(0, 100000)]) })) }),
  bar_model: (r) => {
    const model = r.pick(["part_whole", "comparison"] as const);
    return { kind: "bar_model", model, bars: list(r, 2, model === "comparison" ? 2 : 3, () => ({ label: short(r), value: r.int(1, 50) })), relationLabel: short(r) };
  },
  column_operation: drawings.column_operation,
  long_division: (r) => ({ ...drawings.long_division(r), title: undefined, ...shortTitle(r) }),
  rectangle: (r) => ({ ...drawings.rectangle(r), title: undefined, ...shortTitle(r) }),
  polygon: (r) => {
    const unit = r.pick(["cm", "m"]);
    const shape = r.int(0, 2);
    if (shape === 0) return { kind: "polygon", regular: r.int(3, 8), side: r.int(1, 20), unit, ...shortTitle(r) };
    if (shape === 1) return { kind: "polygon", sides: triangle(r), unit, ...shortTitle(r) };
    const [w, h] = [r.int(2, 12), r.int(2, 12)];
    return { kind: "polygon", points: [[0, 0], [w, 0], [w, h], [0, h]], labels: [`${w} ${unit}`, `${h} ${unit}`, "?", ""], ...shortTitle(r) };
  },
  clock: drawings.clock,
  perimeter: drawings.perimeter,
  diagram: (r) => ({
    kind: "diagram",
    items: shuffle(r, ["d1", "d2", "d3", "d4"]).slice(0, r.int(1, 4)).map((part) => ({ part, shape: "text" as const, points: [[r.int(0, 100), r.int(0, 100)]], label: words(r, 20) })),
  }),
  definition: (r) => ({ kind: "definition", ...shortTitle(r), prompt: r.pick(["vértice", "perímetro", "área", "fracción", "x"]), lines: list(r, 1, 3, () => words(r, 30)) }),
  explanation: (r) => ({ kind: "explanation", ...shortTitle(r), lines: list(r, 1, 3, () => words(r, 30)), ...(r.chance(0.5) ? { prompt: words(r, 16) } : {}) }),
  graded_group: (r) => ({
    kind: "graded_group", ...shortTitle(r),
    questions: list(r, 1, 2, () => ({ text: words(r, 24), options: distinct(r, 2, 4, () => short(r)) })),
    ...(r.chance(0.5) ? { hint: words(r, 40) } : {}),
  }),
  label_image: (r) => {
    const picture = labelImage(r);
    const { title, ...rest } = picture;
    return {
      ...rest, ...shortTitle(r),
      shapes: picture.shapes.map((shape) => (shape.label ? { ...shape, label: short(r) } : shape)),
      choices: distinct(r, 2, 6, () => r.pick(["raíz", "tallo", "hoja", "flor", "centro", "radio", "lado", "vértice", "base", "río"])),
    };
  },
  // A ruler and a protractor over a polygon and a clock, with readable numbers.
  "polygon.measured": (r) => ({
    kind: "polygon", points: [[0, 0], [r.int(3, 8), 0], [r.int(0, 4), r.int(2, 6)]], unit: "cm", labels: ["?", "", ""], ...shortTitle(r),
    ruler: { length: r.int(8, 12), unit: "cm", ...(r.chance(0.5) ? { ticks: r.pick([1, 2, 4, 8, 10, 16] as const) } : {}) },
    protractor: { corner: r.int(1, 3), ...(r.chance(0.5) ? { arm: r.int(0, 180) } : {}) },
  }),
  "clock.measured": (r) => ({ ...drawings.clock(r), title: undefined, ...shortTitle(r), protractor: { angle: r.int(0, 359), ...(r.chance(0.5) ? { arm: r.int(0, 180) } : {}) } }),
};

/** A text on the board, as much as `mustPart` needs of it: `title` for a line of the drawing's title. */
export type Placed = { y: number; size: number; weight?: string | null; title?: boolean };

/**
 * Whether two texts of a drawing must stay apart. A diagram's texts, and a
 * picture to label's, stand where the tutor put them (the list of a
 * label_image's choices is checked apart, in board-measure-and-label.test.mjs).
 * The other exceptions are known limits, reported for the
 * design pass rather than fixed: a text already shrunk to the smallest size (8)
 * can still run into its neighbour; labels of jumps that share a stretch of a
 * number line meet above it (a jump label is bold); and the labels of short
 * sides of a free-form polygon meet by its corners. Nothing meets the title.
 */
export function mustPart(visual: Visual) {
  return (a: Placed, b: Placed) => {
    if (a.size <= 8 || b.size <= 8 || visual.kind === "diagram") return false;
    if (a.title || b.title) return true;
    if (visual.kind === "label_image") return false;
    if (visual.kind === "number_line") return !(a.weight === "600" && b.weight === "600");
    if (visual.kind === "polygon") return !visual.points;
    return true;
  };
}
