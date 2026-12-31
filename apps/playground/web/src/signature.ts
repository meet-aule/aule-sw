// A student's signature under the days they promised (FIGMA.md D95): the strokes of a finger, and the
// copy this browser keeps to draw them on the student's card. Handwriting is personal data nobody needs
// on a server. It is in no request, and in this browser it is only where the lines go: rounded points,
// with no times and no pressure. A name put by «Escribir mi nombre» is kept as that alone.

export type Point = readonly [x: number, y: number];
export type Stroke = readonly Point[];
export type Signature = { strokes: readonly Stroke[] } | { typed: true };

/** The space a signature is drawn in, whatever size the pad has on the screen. */
export const PAD = { width: 300, height: 150 };
export const UNSIGNED: Signature = { strokes: [] };

const KEY = "aule.signatures";
// Nearer than this to the last one, a point adds nothing to see.
const STEP = 1.5;
// A signature has a few hundred points. Past this many the pad takes no more, so the copy kept stays small.
const MOST_POINTS = 3000;
// A tap or a slip of the finger is no signature: its lines are at least this long, all together.
const SHORTEST = 24;

type Box = { left: number; top: number; width: number; height: number };

/** Where a finger at `x`, `y` of the page is on the pad drawn in `box`. One that leaves it stays at its edge. */
export function pointIn(box: Box, x: number, y: number): Point {
  // The drawing is as large as it fits in the box, in its middle, as an <svg> places its view box.
  const scale = Math.min(box.width / PAD.width, box.height / PAD.height) || 1;
  const within = (at: number, start: number, size: number, own: number) =>
    Math.round((Math.min(Math.max(at, start), start + size) - start - (size - own * scale) / 2) / scale);
  return [within(x, box.left, box.width, PAD.width), within(y, box.top, box.height, PAD.height)];
}

const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The strokes with `point` at the end of the last one; the same ones when it adds nothing. */
export function extended(strokes: readonly Stroke[], point: Point): readonly Stroke[] {
  const last = strokes[strokes.length - 1];
  if (!last || apart(last[last.length - 1], point) < STEP) return strokes;
  if (strokes.reduce((points, stroke) => points + stroke.length, 0) >= MOST_POINTS) return strokes;
  return [...strokes.slice(0, -1), [...last, point]];
}

/** Whether there is a signature: a name written, or lines long enough to be one. */
export function isSigned(signature: Signature) {
  if ("typed" in signature) return true;
  const long = signature.strokes.reduce((sum, stroke) => stroke.reduce((so, point, at) => so + (at ? apart(stroke[at - 1], point) : 0), sum), 0);
  return long >= SHORTEST;
}

/** The strokes as one path, curved from the middle of each step to the next so a slow finger draws no corners. */
export function pathOf(strokes: readonly Stroke[]) {
  return strokes.map((stroke) => {
    const [[x, y], ...rest] = stroke;
    // A point alone is a line of no length, which round ends draw as a dot.
    if (!rest.length) return `M${x} ${y}h.01`;
    const curves = rest.slice(0, -1).map(([a, b], at) => `Q${a} ${b} ${(a + rest[at + 1][0]) / 2} ${(b + rest[at + 1][1]) / 2}`);
    const [endX, endY] = rest[rest.length - 1];
    return `M${x} ${y}${curves.join("")}L${endX} ${endY}`;
  }).join("");
}

/** The view box that holds the strokes and little more, so a small signature is not drawn small. */
export function boundsOf(strokes: readonly Stroke[]) {
  const points = strokes.flat();
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [left, top] = [Math.min(...xs) - 4, Math.min(...ys) - 4];
  return `${left} ${top} ${Math.max(...xs) + 4 - left} ${Math.max(...ys) + 4 - top}`;
}

// --- The copy in this browser -------------------------------------------------------------------

/** A signature kept, and the date of the one the platform has (`signedOn`): of another signing, it is not shown. */
type Kept = Signature & { on: string };

const isPoint = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const isStroke = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(isPoint);

function isKept(value: unknown): value is Kept {
  if (typeof value !== "object" || value === null) return false;
  const { on, typed, strokes } = value as Record<string, unknown>;
  return typeof on === "string" && (typed === true || (Array.isArray(strokes) && strokes.length > 0 && strokes.every(isStroke)));
}

/** Every signature kept here, by the student's id; none where the browser keeps nothing. */
function kept(): Map<string, Kept> {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return new Map(Object.entries(read ?? {}).filter((entry): entry is [string, Kept] => isKept(entry[1])));
  } catch {
    return new Map();
  }
}

function write(all: Map<string, Kept>) {
  try {
    if (all.size) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
    else localStorage.removeItem(KEY);
  } catch {
    // Not kept: the promise is signed all the same, and the card just has no drawing.
  }
}

/** Keeps a student's signature in this browser, and nowhere else. */
export function keepSignature(id: string, signature: Signature, on: string) {
  write(kept().set(id, "typed" in signature ? { on, typed: true } : { on, strokes: signature.strokes }));
}

/** The signature this browser has of the promise signed on `on`, or null. */
export function signatureOf(id: string, on: string | null | undefined): Signature | null {
  const found = on ? kept().get(id) : undefined;
  return found?.on === on ? found ?? null : null;
}

/** Forgets the signatures `stays` does not hold for; all of them when it is left out. */
export function forgetSignatures(stays: (id: string, on: string) => boolean = () => false) {
  const all = kept();
  const left = new Map([...all].filter(([id, { on }]) => stays(id, on)));
  if (left.size < all.size) write(left);
}
