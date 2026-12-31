// Properties of the board's drawings, each checked over thousands of generated
// inputs (test/support/board-cases.ts) rather than a few chosen by hand. The
// generator is seeded, so CI checks the same cases on every run, and a failure
// prints the input that reproduces it. What a drawing must never do matters as
// much as what it must do: write the answer the child is asked for, leave the
// board, or put one label on top of another.
import assert from "node:assert/strict";
import { test } from "node:test";
import { attributes, fail, unescape } from "./support/board-svg.ts";

import { H, numericLabel, textWidth, TYPE, W } from "../web/src/board-svg.ts";
import { wordsIn } from "../web/src/i18n.ts";
import type { Fraction, RenderOptions, Visual } from "../web/src/board-types.ts";
import { renderVisual } from "../web/src/visuals.ts";
import * as kinds from "../web/src/visuals/kinds.ts";
import { columnOperands, drawings, fraction, hundredths, mustPart, numberLine, polygon, random, readable, type NumberLineCase, type Random } from "./support/board-cases.ts";
import { setMaps } from "../web/src/visuals/maps.ts";
import { MAPS } from "./support/maps.ts";

setMaps(MAPS);

const near = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;
const LANGUAGES = ["es", "en"] as const;

const ariaLabel = (svg: string) => unescape(svg.match(/^<svg [^>]*?aria-label="([^"]*)"/)![1]);

/** Every <text> of a drawing: where it is anchored, its size and what it shows. */
function texts(svg: string) {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, value]) => {
    const a = attributes(raw);
    return {
      x: Number(a.x), y: Number(a.y), size: Number(a["font-size"]), anchor: a["text-anchor"] ?? "start",
      weight: a["font-weight"], mono: a["font-family"] === "monospace", title: a.class === "board-title", value: unescape(value),
    };
  });
}

// fitted() rounds a size to a tenth, which can widen a text by under a pixel.
const SLACK = 1;
type TextRun = ReturnType<typeof texts>[number];
type Bounds = ReturnType<typeof extent>;
type Point = { x: number; y: number };
type FractionKind = "fraction_bars" | "fraction_circle";

// Where a text is drawn: as wide as the renderer's own estimate (textWidth, and
// 0.62 for its monospace code, as code() sizes it), and as tall as a sans-serif
// font's capitals above the baseline and its descenders below.
function extent(t: TextRun) {
  const width = t.mono ? t.value.length * t.size * 0.62 : textWidth(t.value, t.size);
  const left = t.anchor === "middle" ? t.x - width / 2 : t.anchor === "end" ? t.x - width : t.x;
  return { left, right: left + width, top: t.y - t.size * 0.72, bottom: t.y + t.size * 0.2 };
}
const onBoard = (b: Bounds) => b.left >= -SLACK && b.right <= W + SLACK && b.top >= -SLACK && b.bottom <= H + SLACK;
const overlap = (a: Bounds, b: Bounds) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLACK && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLACK;

/** Every text is on the board, and apart from every other unless `apart` exempts the pair. */
function checkLayout(svg: string, input: Visual, { apart = () => true }: { apart?: (a: TextRun, b: TextRun) => boolean } = {}) {
  if (/NaN|undefined|Infinity/.test(svg)) fail("a number in the drawing is not finite", input);
  const placed = texts(svg).map((t) => ({ t, b: extent(t) }));
  for (const { t, b } of placed) if (!onBoard(b)) fail(`"${t.value}" leaves the board`, input);
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      if (apart(placed[i].t, placed[j].t) && overlap(placed[i].b, placed[j].b)) fail(`"${placed[i].t.value}" overlaps "${placed[j].t.value}"`, input);
    }
  }
}

// --- Fractions --------------------------------------------------------------

/** The units of a fraction drawing in order: each with its parts and its outline. */
function fractionParts(kind: FractionKind, svg: string) {
  if (kind === "fraction_bars") {
    const items = [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" fill="(#111|#fff|none)"/g)]
      .map(([, x, y, width, height, fill]) => ({ x: +x, y: +y, width: +width, height: +height, fill }));
    return { kind, items };
  }
  const items = [...svg.matchAll(
    /<path d="M (\S+) (\S+) L (\S+) (\S+) A (\S+) \S+ 0 [01] 1 (\S+) (\S+) Z" fill="(#111|#fff)"|<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" fill="(#111|#fff|none)"/g,
  )].map((m) => m[1] !== undefined
    ? { slice: true as const, cx: +m[1], cy: +m[2], x0: +m[3], y0: +m[4], r: +m[5], x1: +m[6], y1: +m[7], fill: m[8] }
    : { slice: false as const, cx: +m[9], cy: +m[10], r: +m[11], fill: m[12] });
  return { kind, items };
}

const degrees = (x: number, y: number) => ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
const turnApart = (a: number, b: number) => Math.min(Math.abs(a - b) % 360, 360 - (Math.abs(a - b) % 360));

function checkFractions(kind: FractionKind, fractions: Fraction[], board: RenderOptions | undefined, language: string) {
  const input = { kind, fractions };
  const svg = renderVisual(input, board, language);
  const parts = fractionParts(kind, svg);
  const wholes = fractions.map((f) => Math.max(1, Math.ceil(f.numerator / f.denominator)));
  const units: (Bounds & ({ size: string } | { size: number; cx: number; cy: number }))[] = [];
  let next = 0;
  fractions.forEach(({ numerator, denominator }, row) => {
    for (let u = 0; u < wholes[row]; u++) {
      const shaded = Math.max(0, Math.min(denominator, numerator - u * denominator));
      if (parts.kind === "fraction_bars") {
        const cells = parts.items.slice(next, next + denominator);
        const outline = parts.items[next + denominator];
        next += denominator + 1;
        if (cells.length !== denominator || cells.some((c) => c.fill === "none") || outline?.fill !== "none") {
          fail(`whole ${u + 1} of fraction ${row + 1} is not ${denominator} parts in an outline`, input);
        }
        cells.forEach((cell, k) => {
          const part = outline.width / denominator;
          if (!near(cell.x, outline.x + k * part) || !near(cell.width, part) || cell.y !== outline.y || cell.height !== outline.height) {
            fail(`part ${k + 1} of whole ${u + 1} is not one equal part of it`, input);
          }
          if ((cell.fill === "#111") !== (k < shaded)) fail(`part ${k + 1} of whole ${u + 1} is shaded wrongly`, input);
        });
        units.push({ left: outline.x, top: outline.y, right: outline.x + outline.width, bottom: outline.y + outline.height, size: `${outline.width}×${outline.height}` });
      } else if (denominator === 1) {
        const whole = parts.items[next++];
        if (!whole || whole.slice || whole.fill === "none") fail(`whole ${u + 1} of fraction ${row + 1} is not one circle`, input);
        if ((whole.fill === "#111") !== (shaded === 1)) fail(`whole ${u + 1} of fraction ${row + 1} is shaded wrongly`, input);
        units.push({ left: whole.cx - whole.r, top: whole.cy - whole.r, right: whole.cx + whole.r, bottom: whole.cy + whole.r, size: whole.r, cx: whole.cx, cy: whole.cy });
      } else {
        const slices = parts.items.slice(next, next + denominator);
        const rim = parts.items[next + denominator];
        next += denominator + 1;
        if (slices.length !== denominator || !slices.every((s) => s.slice) || rim?.slice !== false || rim.fill !== "none") {
          fail(`whole ${u + 1} of fraction ${row + 1} is not ${denominator} slices in a rim`, input);
        }
        slices.forEach((s, k) => {
          // The first cut points straight up, at -90°, and each slice turns 360°/d clockwise.
          const start = degrees(s.x0 - s.cx, s.y0 - s.cy);
          const end = degrees(s.x1 - s.cx, s.y1 - s.cy);
          if (s.cx !== rim.cx || s.cy !== rim.cy || s.r !== rim.r ||
              turnApart(start, 270 + (360 * k) / denominator) > 0.1 || turnApart(end, 270 + (360 * (k + 1)) / denominator) > 0.1) {
            fail(`slice ${k + 1} of whole ${u + 1} is not 360°/${denominator} from the top`, input);
          }
          if ((s.fill === "#111") !== (k < shaded)) fail(`slice ${k + 1} of whole ${u + 1} is shaded wrongly`, input);
        });
        units.push({ left: rim.cx - rim.r, top: rim.cy - rim.r, right: rim.cx + rim.r, bottom: rim.cy + rim.r, size: rim.r, cx: rim.cx, cy: rim.cy });
      }
    }
  });
  if (next !== parts.items.length) fail(`${parts.items.length - next} parts are left over`, input);
  // Every whole is the same size, so fractions compare by eye.
  if (new Set(units.map((u) => u.size)).size !== 1) fail("the wholes are not all the same size", input);
  units.forEach((a, i) => {
    if (!onBoard(a)) fail(`whole ${i + 1} leaves the board`, input);
    for (const b of units.slice(i + 1)) {
      const apart = "cx" in a && "cx" in b
        ? Math.hypot(a.cx - b.cx, a.cy - b.cy) >= 2 * a.size - 1e-6
        : !overlap(a, b);
      if (!apart) fail(`two wholes overlap`, input);
    }
  });
  // A shape whose fraction is the question has nothing written by it, and the
  // accessible name never says a fraction either.
  // A circle's label can take two lines, one under the other at its middle.
  const lines = texts(svg);
  const written = kind === "fraction_circle"
    ? [...Map.groupBy(lines, (t) => t.x).values()].map((label) => label.map((t) => t.value).join(" "))
    : lines.map((t) => t.value);
  const expected = fractions.filter((f) => f.labelled !== false)
    .map((f) => numericLabel(f.label ?? `${f.numerator}/${f.denominator}`, language));
  if (JSON.stringify(written) !== JSON.stringify(expected)) fail(`writes ${JSON.stringify(written)}`, input);
  if (/\d/.test(ariaLabel(svg))) fail("the accessible name has a number", input);
  // Parts can be tapped only while every fraction fits in one whole.
  const targets = [...svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]);
  const tappable = board && Math.max(...wholes) === 1
    ? fractions.flatMap((f, row) => Array.from({ length: f.denominator }, (_, k) => `r${row + 1}c${k + 1}`))
    : [];
  if (JSON.stringify(targets) !== JSON.stringify(tappable)) fail(`tap targets ${targets.length}, expected ${tappable.length}`, input);
}

test("fraction bars and circles: every fraction to 24/12 shades its numerator in equal wholes, and a hidden one writes nothing", () => {
  let cases = 0;
  for (const kind of ["fraction_bars", "fraction_circle"] as const) {
    for (let numerator = 0; numerator <= 24; numerator++) {
      for (let denominator = 1; denominator <= 12; denominator++) {
        for (const labelled of [true, false]) {
          for (const board of [undefined, { language: "es", point: null }]) {
            checkFractions(kind, [{ numerator, denominator, labelled }], board, board?.language ?? LANGUAGES[cases % 2]);
            cases++;
          }
        }
      }
    }
    const r = random(kind === "fraction_bars" ? 101 : 102);
    for (let i = 0; i < 2500; i++, cases++) {
      const fractions = Array.from({ length: r.int(1, 4) }, () => fraction(r));
      checkFractions(kind, fractions, r.chance(0.5) ? { language: r.pick(LANGUAGES), point: null } : undefined, r.pick(LANGUAGES));
    }
  }
  assert.equal(cases, 7400);
});

// --- Clock ------------------------------------------------------------------

function checkClock(hour: number, minute: number, focusHand: Visual<"clock">["focusHand"], title: string | undefined, language: string) {
  const input: Visual<"clock"> = { kind: "clock", hour, minute, ...(focusHand ? { focusHand } : {}), ...(title ? { title } : {}) };
  const svg = renderVisual(input, undefined, language);
  const face = svg.match(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" fill="#fff" stroke="#111" stroke-width="4"\/>/);
  assert.ok(face);
  const [cx, cy, radius] = face.slice(1).map(Number);
  const hands = [...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)" ([^>]*)stroke-linecap="round"\/>/g)]
    .map(([, x1, y1, x2, y2, style]) => ({
      length: Math.hypot(Number(x2) - Number(x1), Number(y2) - Number(y1)),
      // Clockwise from twelve, as a clock is read.
      angle: degrees(cy - Number(y2), Number(x2) - cx) % 360,
      start: [Number(x1), Number(y1)],
      dashed: style.includes("stroke-dasharray"),
    }));
  if (hands.length !== 2) fail(`${hands.length} hands`, input);
  const [hourHand, minuteHand] = [...hands].sort((a, b) => a.length - b.length);
  if (!(minuteHand.length > hourHand.length) || minuteHand.length >= radius) fail("the minute hand is not the longer one, inside the face", input);
  if (hands.some((h) => !near(h.start[0], cx) || !near(h.start[1], cy))) fail("a hand does not start at the centre", input);
  if (turnApart(hourHand.angle, 30 * (hour % 12) + minute / 2) > 1e-6) fail(`the hour hand points at ${hourHand.angle}°`, input);
  if (turnApart(minuteHand.angle, 6 * minute) > 1e-6) fail(`the minute hand points at ${minuteHand.angle}°`, input);
  const focused = focusHand === "hour" ? hourHand : focusHand === "minute" ? minuteHand : null;
  if (focused) {
    // The emphasized hand is drawn last, so it stays in front where they cross.
    if (hands[1] !== focused || focused.dashed || !hands[0].dashed) fail("the focused hand is not drawn last and solid over a dashed one", input);
  } else if (hands.some((h) => h.dashed)) fail("a hand is dashed with no focus", input);
  const numbers = texts(svg).filter((t) => /^\d+$/.test(t.value));
  if (numbers.map((t) => t.value).join() !== "1,2,3,4,5,6,7,8,9,10,11,12") fail("the face does not number 1 to 12", input);
  for (const t of numbers) {
    // A number's middle, 0.35 of its size over its baseline, is on the line to its hour.
    if (turnApart(degrees(cy - (t.y - 0.35 * t.size), t.x - cx), 30 * Number(t.value)) > 1e-4) fail(`${t.value} is not at ${30 * Number(t.value)}°`, input);
  }
  const label = texts(svg).find((t) => t.value === (focused ? wordsIn(language, `session.board_clock_${focusHand}`) : null));
  if (focused && (!label || extent(label).top <= cy + radius)) fail("the focused hand is not named below the face", input);
  // The accessible name never tells the time.
  if (!title && /\d/.test(ariaLabel(svg))) fail("the accessible name has a number", input);
  checkLayout(svg, input);
}

test("a clock points its hands at 30h + m/2 and 6m degrees at every minute, with the focused hand in front", () => {
  let cases = 0;
  for (let hour = 1; hour <= 12; hour++) {
    for (let minute = 0; minute < 60; minute++) {
      for (const focusHand of [undefined, "hour", "minute"] as const) {
        for (const title of [undefined, "Qué hora es"]) checkClock(hour, minute, focusHand, title, LANGUAGES[cases++ % 2]);
      }
    }
  }
  assert.equal(cases, 4320);
});

// --- Column operations --------------------------------------------------------

function checkColumns(operator: "+" | "-", operands: [string, string], worked: number, language: string) {
  const input: Visual<"column_operation"> = { kind: "column_operation", operator, operands, worked };
  const svg = renderVisual(input, undefined, language);
  const mark = language === "en" ? "." : ",";
  const sign = operator === "+" ? "+" : "−";
  const whole = Math.max(...operands.map((n) => n.split(".")[0].length));
  const places = Math.max(...operands.map((n) => (n.split(".")[1] ?? "").length));
  const columns = whole + places;
  // Exact values in units of the last column: no floating point anywhere.
  const [a, b] = operands.map((n) => hundredths(n) / 10n ** BigInt(2 - places));
  const result = operator === "+" ? a + b : a - b;
  const digitOf = (value: bigint, i: number) => Number((value / 10n ** BigInt(columns - 1 - i)) % 10n);
  const written = (value: bigint) => {
    const all = value.toString().padStart(places + 1, "0");
    return places ? all.slice(0, -places) + mark + all.slice(-places) : all;
  };

  const nodes = texts(svg);
  const ys = [...new Set(nodes.map((n) => n.y))].sort((p, q) => p - q);
  const [firstY, secondY, answerY] = ys.slice(-3);
  const row = (y: number) => nodes.filter((n) => n.y === y).sort((p, q) => p.x - q.x);
  const reading = (y: number) => row(y).map((n) => n.value).join("");
  const xs = [...new Set([...row(firstY), ...row(secondY)].filter((n) => /^\d$/.test(n.value)).map((n) => n.x))].sort((p, q) => p - q);
  if (xs.length !== columns) fail(`${xs.length} columns of digits instead of ${columns}`, input);
  const signX = row(secondY).find((n) => n.value === sign)?.x;
  const column = (x: number) => (signX !== undefined && near(x, signX) ? -1 : xs.findIndex((c) => near(c, x)));

  if (reading(firstY) !== written(a) || reading(secondY) !== sign + written(b)) fail("the operands are not written as given", input);
  let expected;
  if (worked === 0) expected = "?";
  else if (worked < columns) {
    expected = Array.from({ length: columns }, (_, i) =>
      (places && i === whole ? mark : "") + (i >= columns - worked ? digitOf(result, i) : "?")).join("");
  } else expected = written(result);
  const answer = reading(answerY);
  if (answer !== expected) fail(`the result reads ${answer}, expected ${expected}`, input);
  // Each digit of the result stands in its own column, counted from the right.
  const answerDigits = row(answerY).filter((n) => n.value !== mark);
  answerDigits.forEach((n, k) => {
    if (column(n.x) !== columns - answerDigits.length + k) fail(`result digit ${n.value} is out of its column`, input);
  });
  // One decimal mark per written row, all on one vertical between the units and the tenths.
  const marks = nodes.filter((n) => n.value === mark);
  if (marks.length !== (places ? (worked ? 3 : 2) : 0) || new Set(marks.map((n) => n.x)).size > 1 ||
      (places && !(marks[0].x > xs[whole - 1] && marks[0].x < xs[whole]))) {
    fail("the decimal marks are not aligned between the units and the tenths", input);
  }

  // Carries and regroupings, written above the first row.
  const notes = new Map(nodes.filter((n) => n.y < firstY).map((n) => [column(n.x), Number(n.value)]));
  const top = Array.from({ length: columns }, (_, i) => digitOf(a, i));
  if (operator === "+") {
    const carries = new Map<number, number>();
    let carry = 0;
    for (let i = columns - 1; i >= columns - worked; i--) {
      carry = digitOf(a, i) + digitOf(b, i) + carry >= 10 ? 1 : 0;
      if (carry) carries.set(i - 1, 1);
    }
    if (JSON.stringify([...notes].sort()) !== JSON.stringify([...carries].sort())) fail(`carries ${JSON.stringify([...notes])}`, input);
  } else {
    // A regrouping only rewrites the first number: its value stays the same,
    // every worked column can then subtract without a negative digit, and every
    // column not yet worked still holds a single digit.
    const regrouped = top.map((digit, i) => notes.get(i) ?? digit);
    const value = regrouped.reduce((sum, digit) => sum * 10n + BigInt(digit), 0n);
    if ([...notes].some(([i, digit]) => i < 0 || i >= columns || digit === top[i])) fail("a regrouping rewrites nothing", input);
    if (value !== a) fail(`the regrouped first number is ${value}, not ${a}`, input);
    regrouped.forEach((digit, i) => {
      const ok = i >= columns - worked ? digit - digitOf(b, i) === digitOf(result, i) : digit >= 0 && digit <= 9;
      if (!ok) fail(`column ${i + 1} holds ${digit} after regrouping`, input);
    });
    // Every regrouped digit is struck out where it was written.
    const strikes = [...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)" stroke="#111" stroke-width="2"\/>/g)]
      .filter(([, , y1, , y2]) => Number(y2) < Number(y1)).map(([, x1, , x2]) => column((Number(x1) + Number(x2)) / 2));
    if (JSON.stringify(strikes.sort()) !== JSON.stringify([...notes.keys()].sort())) fail("struck digits and regroupings differ", input);
  }

  // The accessible name says the operation, each note and the result as far as
  // it is worked: never a digit that the drawing still hides.
  const said = ariaLabel(svg).split(". ");
  const noted = [...notes].map(([i, value]) => wordsIn(language, operator === "+" ? "session.board_carry" : "session.board_exchange", { place: columns - i, value }));
  if (said[0] !== `${numericLabel(operands[0], language)} ${sign} ${numericLabel(operands[1], language)}` ||
      said.at(-1) !== wordsIn(language, "session.board_result", { result: expected }) ||
      JSON.stringify(said.slice(1, -1).sort()) !== JSON.stringify(noted.sort())) {
    fail(`the accessible name is "${ariaLabel(svg)}"`, input);
  }
  checkLayout(svg, input);
}

test("column addition and subtraction: exact results, only the worked digits shown or said, and correct carries and borrows", () => {
  let cases = 0;
  const all = (operator: "+" | "-", operands: [string, string], language: string) => {
    const columns = Math.max(...operands.map((n) => n.split(".")[0].length)) + Math.max(...operands.map((n) => (n.split(".")[1] ?? "").length));
    for (let worked = 0; worked <= columns; worked++, cases++) checkColumns(operator, operands, worked, language);
    assert.throws(() => renderVisual({ kind: "column_operation", operator, operands, worked: columns + 1 }), /worked columns/);
  };
  for (const [operator, operands] of [
    ["+", ["999", "1"]], ["-", ["1000", "1"]], ["-", ["10.5", "0.75"]], ["+", ["0", "0"]], ["-", ["5", "5"]],
    ["+", ["99999.99", "99999.99"]], ["-", ["100.00", "0.01"]], ["-", ["10000", "9999.99"]], ["+", ["0.01", "0.99"]],
    ["-", ["90009", "9"]], ["+", ["5", "0.5"]],
  ] satisfies ["+" | "-", [string, string]][]) for (const language of LANGUAGES) all(operator, operands, language);
  const r = random(301);
  for (let i = 0; i < 3000; i++) {
    const operator = r.pick(["+", "-"] as const);
    all(operator, columnOperands(r, operator), r.pick(LANGUAGES));
  }
  assert.throws(() => renderVisual({ kind: "column_operation", operator: "-", operands: ["0.5", "0.75"] }), /nonnegative/);
  assert.ok(cases > 15_000, `${cases} cases`);
});

// --- Long division ------------------------------------------------------------

function checkDivision(dividend: number, divisor: number, worked: number, language: string) {
  const input: Visual<"long_division"> = { kind: "long_division", dividend, divisor, worked };
  const svg = renderVisual(input, undefined, language);
  const digits = String(dividend);
  // The written method from the left: take digits until they reach the
  // divisor (or run out), then one quotient digit, product and remainder for
  // that number and for each digit brought down after it.
  let start = [...digits].findIndex((_, i) => Number(digits.slice(0, i + 1)) >= divisor);
  if (start < 0) start = digits.length - 1;
  const steps = [];
  for (let end = start, partial = Number(digits.slice(0, start + 1)); end < digits.length; end++) {
    const product = Math.floor(partial / divisor) * divisor;
    steps.push({ end, partial, digit: Math.floor(partial / divisor), product, remainder: partial - product });
    partial = (partial - product) * 10 + Number(digits[end + 1]);
  }
  const quotient = steps.map((s) => s.digit).join("");
  assert.equal(quotient, String(Math.floor(dividend / divisor)));
  assert.equal(steps.at(-1)?.remainder, dividend % divisor);

  const edge = Number(svg.match(/<line x1="([^"]+)" y1="[^"]+" x2="\1" y2="[^"]+" stroke="#111" stroke-width="3"\/>/)![1]);
  const nodes = texts(svg);
  const ys = [...new Set(nodes.map((n) => n.y))].sort((p, q) => p - q);
  if (ys.length !== (worked ? 1 + 2 * worked : 2)) fail(`${ys.length} rows`, input);
  const left = (y: number) => nodes.filter((n) => n.y === y && n.x < edge).sort((p, q) => p.x - q.x);
  const right = (y: number) => nodes.filter((n) => n.y === y && n.x > edge).sort((p, q) => p.x - q.x);
  const columns = left(ys[0]);
  if (columns.map((n) => n.value).join("") !== digits || right(ys[0]).map((n) => n.value).join("") !== String(divisor)) {
    fail("the dividend or the divisor is not written as given", input);
  }
  const shown = quotient.slice(0, worked) + (worked < quotient.length ? "?" : "");
  const quotientRow = right(ys[1]);
  if (quotientRow.map((n) => n.value).join("") !== shown || !near(quotientRow[0].x, right(ys[0])[0].x)) {
    fail(`the quotient reads ${quotientRow.map((n) => n.value).join("")} under the divisor, expected ${shown}`, input);
  }
  const column = (n: TextRun) => columns.findIndex((c) => near(c.x, n.x));
  // A number written under the dividend: its value and the column of its last digit.
  const number = (row: TextRun[]) => {
    const at = row.map(column);
    if (at.some((c, i) => c < 0 || (i && c !== at[i - 1] + 1))) fail("a number is not written in the dividend's columns", input);
    assert.ok(at.length);
    return { value: Number(row.map((n) => n.value).join("")), end: at.at(-1)! };
  };
  steps.slice(0, worked).forEach((step, i) => {
    const productRow = left(ys[2 * i + 1]);
    if (productRow[0]?.value !== "−") fail(`product ${i + 1} has no minus sign before it`, input);
    const product = number(productRow.slice(1));
    if (product.value !== step.product || product.end !== step.end) {
      fail(`product ${i + 1} is ${product.value} ending in column ${product.end + 1}, expected ${step.product} in column ${step.end + 1}`, input);
    }
    const below = left(ys[2 * i + 2]);
    const remainder = number(below.filter((n) => column(n) <= step.end));
    if (remainder.value !== step.remainder || remainder.end !== step.end || remainder.value >= divisor) {
      fail(`remainder ${i + 1} is ${remainder.value}, expected ${step.remainder}`, input);
    }
    const brought = below.filter((n) => column(n) > step.end).map((n) => [column(n), n.value]);
    const expected = i + 1 < worked ? [[step.end + 1, digits[step.end + 1]]] : [];
    if (JSON.stringify(brought) !== JSON.stringify(expected)) fail(`after step ${i + 1} brings down ${JSON.stringify(brought)}`, input);
  });
  const said = [wordsIn(language, "session.board_division", { dividend, divisor, quotient: shown }),
    ...steps.slice(0, worked).map((s) => `${s.partial} − ${s.product} = ${s.remainder}`)].join(". ");
  if (ariaLabel(svg) !== said) fail(`the accessible name is "${ariaLabel(svg)}", expected "${said}"`, input);
  checkLayout(svg, input);
  if (!(Number(svg.match(/<line x1="[^"]+" y1="([^"]+)" x2="[^"]+" y2="[^"]+" stroke="#111" stroke-width="3"\/>/)![1]) >= 0)) fail("the bracket leaves the board", input);
}

test("long division: each product is the quotient digit times the divisor under its columns, each remainder below the divisor", () => {
  let cases = 0;
  const each = (dividend: number, divisor: number, worked: number) => {
    checkDivision(dividend, divisor, worked, LANGUAGES[cases % 2]);
    cases++;
  };
  // Every divisor a child meets first, over the dividends at a stride, with the
  // work complete and part done.
  for (let divisor = 1; divisor <= 12; divisor++) {
    for (let dividend = divisor % 7; dividend <= 9999; dividend += 7) {
      const places = String(Math.floor(dividend / divisor)).length;
      each(dividend, divisor, places);
      each(dividend, divisor, (dividend + divisor) % places);
    }
  }
  const r = random(401);
  for (let i = 0; i < 5000; i++) {
    const dividend = r.pick([r.int(0, 9999), r.int(0, 99), r.int(9000, 9999)]);
    const divisor = r.pick([r.int(1, 999), r.int(1, 99), r.int(100, 999)]);
    const places = String(Math.floor(dividend / divisor)).length;
    for (let worked = 0; worked <= places; worked++) each(dividend, divisor, worked);
    assert.throws(() => renderVisual({ kind: "long_division", dividend, divisor, worked: places + 1 }), /worked columns/);
  }
  assert.ok(cases > 40_000, `${cases} cases`);
});

// --- Number line --------------------------------------------------------------

/**
 * A count of 10^-places written as a person writes it: no trailing zeros, the
 * session's decimal mark, and its thousands apart (from five digits on, by a
 * thin space in Spanish; from four on, by a comma in English).
 */
function decimal(n: number, places: number, language: string) {
  const all = String(Math.abs(n)).padStart(places + 1, "0");
  const decimals = all.slice(all.length - places).replace(/0+$/, "");
  let whole = all.slice(0, all.length - places);
  const groups = [];
  if (whole.length >= (language === "en" ? 4 : 5)) {
    while (whole.length > 3) {
      groups.unshift(whole.slice(-3));
      whole = whole.slice(0, -3);
    }
  }
  whole = [whole, ...groups].join(language === "en" ? "," : "\u2009");
  return (n < 0 ? "-" : "") + whole + (decimals ? (language === "en" ? "." : ",") + decimals : "");
}

const OPEN = new Set(["lt", "gt"]);
const RIGHT = new Set(["ge", "gt"]);

/**
 * An inequality is one dot on the axis at its number, open (lt, gt) or filled
 * (le, ge), and a thick ray from the dot's edge to an arrowhead past that end of
 * the line, as Khan Academy's Perseus draws it; with no inequality, none of them.
 */
function checkInequality(svg: string, inequality: (NumberLineCase["inequality"] & { at: number }) | undefined, axis: number, input: Visual<"number_line">) {
  const dots = [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="(12|14)" fill="(#fff|#111)"( stroke="#111" stroke-width="4")?\/>/g)];
  const rays = [...svg.matchAll(/<path d="M (\S+) (\S+) L (\S+) (\S+)" fill="none" stroke="#111" stroke-width="8"\/>/g)];
  const heads = [...svg.matchAll(/<path d="M (\S+) (\S+) L (\S+) \S+ L \S+ \S+ Z" fill="#111"\/>/g)];
  if (!inequality) {
    if (dots.length || rays.length || heads.length) fail("a line without an inequality draws one", input);
    return;
  }
  const open = OPEN.has(inequality.rel), toward = RIGHT.has(inequality.rel) ? 1 : -1;
  const [dot] = dots;
  if (dots.length !== 1 || !near(Number(dot[1]), inequality.at) || Number(dot[2]) !== axis ||
      (dot[4] === "#fff") !== open || (dot[3] === "12") !== open || Boolean(dot[5]) !== open) {
    fail(`the dot of ${inequality.rel} is not ${open ? "open" : "filled"} on its number`, input);
  }
  const [head] = heads;
  // The arrowhead's tip is at the board's margin: the set goes on past the line.
  const tip = toward > 0 ? 784 : 16;
  if (heads.length !== 1 || Number(head[1]) !== tip || Number(head[2]) !== axis || Number(head[3]) !== tip - toward * 24) {
    fail(`the ray of ${inequality.rel} does not end past the ${toward > 0 ? "right" : "left"} end`, input);
  }
  // A dot by the end leaves no room for a ray before the arrowhead.
  const [ray] = rays;
  if (rays.length > 1 || (ray && (!near(Number(ray[1]), inequality.at + toward * 14) || Number(ray[3]) !== tip - toward * 24 ||
      Number(ray[2]) !== axis || Number(ray[4]) !== axis)) || (!ray && Math.abs(tip - toward * 24 - inequality.at) > 14 + 1e-6)) {
    fail(`the ray of ${inequality.rel} does not run from the dot to the arrowhead`, input);
  }
}

function checkNumberLine(line: NumberLineCase, language: string) {
  const { visual: input, places, from, to, step, marks, jumps, names = [], inequality, labelRange, labelTicks } = line;
  const svg = renderVisual(input, undefined, language);
  const span = to - from;
  // The axis runs from `left` to `right`, set in so that the labels at its ends fit whole.
  const [, left, axisY, right] = svg.match(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="\2" stroke="#111" stroke-width="3"\/>/)!.map(Number);
  const axis = axisY;
  if (!(left >= 50 && right <= 750 && right - left >= 400)) fail(`the axis runs from ${left} to ${right}`, input);
  const x = (n: number) => left + ((right - left) * (n - from)) / span;
  // Each tick is a whole number of steps from the start, or the line's end:
  // name it by that number.
  const ticks = [...svg.matchAll(/<line x1="([^"]+)" y1="[^"]+" x2="\1" y2="[^"]+" stroke="#111" stroke-width="2"\/>/g)].map(([, at]) => {
    if (near(Number(at), right)) return { x: right, value: to };
    const steps = Math.round(((Number(at) - left) / (right - left)) * (span / step));
    if (!near(Number(at), x(from + steps * step))) fail(`a tick at x=${at} is off the steps`, input);
    return { x: Number(at), value: from + steps * step };
  });
  // At most twenty steps apart, evenly, from the start to the end; only the gap
  // into the end can be shorter.
  const gaps = ticks.slice(1).map((t, i) => t.x - ticks[i].x);
  if (ticks[0]?.value !== from || ticks.at(-1)!.value !== to || ticks.length > 22 ||
      gaps.slice(0, -1).some((g) => !near(g, gaps[0])) || gaps.at(-1)! > gaps[0] + 1e-6) {
    fail(`ticks at ${ticks.map((t) => t.value)} do not run evenly from the start to the end`, input);
  }
  const labels = texts(svg).filter((t) => t.y > axis);
  for (const label of labels) {
    const tick = ticks.find((t) => near(t.x, label.x));
    if (!tick || label.value !== decimal(tick.value, places, language)) fail(`label ${label.value} is not its tick's number`, input);
  }
  // As in Khan Academy's Perseus, both ends of the range are always labelled,
  // or the two ticks of labelRange instead, in bold; labelTicks false labels only those.
  const anchors = labelRange ?? [from, to];
  for (const anchor of anchors) {
    const label = labels.find((t) => near(t.x, x(anchor)));
    if (label?.value !== decimal(anchor, places, language) || (labelRange && label.weight !== "700")) {
      fail(`the tick of ${anchor} is not labelled with its number${labelRange ? " in bold" : ""}`, input);
    }
  }
  if (labelTicks === false && labels.length !== new Set(anchors).size) fail("labelTicks false labels more than two ticks", input);
  for (let i = 1; i < labels.length; i++) {
    if (overlap(extent(labels[i - 1]), extent(labels[i]))) fail(`labels ${labels[i - 1].value} and ${labels[i].value} overlap`, input);
  }
  for (const label of labels) if (!onBoard(extent(label))) fail(`label ${label.value} leaves the board`, input);

  const dots = [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="10" fill="#111"\/>/g)].map((m) => [Number(m[1]), Number(m[2])]);
  if (dots.length !== marks.length || dots.some(([cx, cy], i) => !near(cx, x(marks[i])) || cy !== axis)) fail("a mark is not on its number", input);
  // A mark's name stands over its own dot (moved in from the board's edge when
  // it would leave it), apart from every other name.
  const written = texts(svg).filter((t) => t.y < axis && t.weight === "700");
  const named = marks.map((n, i) => ({ n, name: names[i] })).filter(({ name }) => name);
  const over = (t: TextRun, n: number) => extent(t).left - SLACK <= x(n) && x(n) <= extent(t).right + SLACK;
  if (written.length !== named.length || written.some((t, i) => t.value !== named[i].name || !over(t, named[i].n) || t.y > axis - 18)) {
    fail("a mark's name is not above its dot", input);
  }
  for (let i = 0; i < written.length; i++) {
    for (let j = i + 1; j < written.length; j++) if (overlap(extent(written[i]), extent(written[j]))) fail(`names ${written[i].value} and ${written[j].value} overlap`, input);
  }
  checkInequality(svg, inequality && { ...inequality, at: x(inequality.value) }, axis, input);
  const arrows = [...svg.matchAll(/<path d="M (\S+) \S+ Q \S+ \S+ (\S+) \S+" fill="none"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  if (arrows.length !== jumps.length || arrows.some(([a, b], i) => !near(a, x(jumps[i].from)) || !near(b, x(jumps[i].to)))) {
    fail("a jump does not join its numbers", input);
  }
  // Marks and jumps are told by their place among the drawn ticks, never by value.
  const place = (n: number) => {
    const on = ticks.findIndex((t) => t.value === n);
    return on >= 0 ? wordsIn(language, "session.board_at_tick", { tick: on + 1 })
      : wordsIn(language, "session.board_after_tick", { tick: ticks.filter((t) => t.value < n).length });
  };
  const ray = inequality && `session.board_ray_${OPEN.has(inequality.rel) ? "open" : "closed"}_${RIGHT.has(inequality.rel) ? "right" : "left"}`;
  const said = [
    wordsIn(language, "session.board_number_labels", { labels: labels.map((t) => t.value).join("; ") }),
    ...(ray ? [wordsIn(language, ray, { place: place(inequality.value) })] : []),
    ...marks.map((n, i) => names[i]
      ? wordsIn(language, "session.board_named_mark", { name: names[i], place: place(n) })
      : wordsIn(language, "session.board_mark", { place: place(n) })),
    ...jumps.map((j) => {
      const arrow = wordsIn(language, "session.board_jump", { from: place(j.from), to: place(j.to) });
      return j.label ? `${arrow} (${numericLabel(j.label, language)})` : arrow;
    }),
  ].join(". ");
  if (ariaLabel(svg) !== said) fail(`the accessible name is "${ariaLabel(svg)}", expected "${said}"`, input);
}

test("a number line puts each tick at left + (right − left)·(n − from)/span, labels both ends and writes decimals in the session's language", () => {
  const r = random(501);
  let cases = 0;
  for (; cases < 4000; cases++) checkNumberLine(numberLine(r, cases % 10 !== 0), LANGUAGES[cases % 2]);
  // Found by these properties: a long line dropped its end, a tick next to zero
  // was written as arithmetic noise, and a line ending between steps left its
  // end unlabelled.
  for (const [from, to, step, places] of [[0, 1001, 1, 0], [-3, 3, 1, 1], [-1003, -3, 1, 1], [0, 21, 1, 0], [0, 10, 3, 0], [2, 5, 10, 0]]) {
    const scale = 10 ** places;
    for (const language of LANGUAGES) {
      checkNumberLine({ visual: { kind: "number_line", from: from / scale, to: to / scale, step: step / scale }, places, from, to, step, marks: [], jumps: [], names: [] }, language);
    }
  }
});

// --- Polygons -----------------------------------------------------------------

function distanceToSide(p: Point, a: Point, b: Point) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function insideShape(p: Point, at: Point[]) {
  let inside = false;
  for (let i = 0, j = at.length - 1; i < at.length; j = i++) {
    if ((at[i].y > p.y) !== (at[j].y > p.y) && p.x < ((at[j].x - at[i].x) * (p.y - at[i].y)) / (at[j].y - at[i].y) + at[i].x) inside = !inside;
  }
  return inside;
}

// Whether a side passes through a box (Liang–Barsky clipping).
function crosses(a: Point, b: Point, box: Bounds) {
  let [t0, t1] = [0, 1];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  for (const [p, q] of [[-dx, a.x - box.left], [dx, box.right - a.x], [-dy, a.y - box.top], [dy, box.bottom - a.y]]) {
    if (p === 0) {
      if (q < 0) return false;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
    if (t0 > t1) return false;
  }
  return true;
}

/** The corners of a polygon in its own units, y upwards, as the contract gives them. */
function shapeOf(v: Visual<"polygon">): [number, number][] {
  if (v.regular !== undefined) return Array.from({ length: v.regular }, (_, i) => [Math.cos(((2 * i - 1) * Math.PI) / v.regular - Math.PI / 2), Math.sin(((2 * i - 1) * Math.PI) / v.regular - Math.PI / 2)]);
  if (v.sides) {
    const [base, left, right] = v.sides;
    const apex = (base * base + left * left - right * right) / (2 * base);
    return [[0, 0], [base, 0], [apex, Math.sqrt(left * left - apex * apex)]];
  }
  return v.points;
}

/** The cosine of each corner's angle, and whether it points out of the shape. */
function cornerAngles(v: Visual<"polygon">) {
  const shape = shapeOf(v);
  const n = shape.length;
  const area = shape.reduce((sum, [x1, y1], i) => sum + x1 * shape[(i + 1) % n][1] - shape[(i + 1) % n][0] * y1, 0);
  return shape.map(([x, y], i) => {
    const [px, py] = shape[(i + n - 1) % n];
    const [nx, ny] = shape[(i + 1) % n];
    const cross = (x - px) * (ny - y) - (y - py) * (nx - x);
    let cos = ((px - x) * (nx - x) + (py - y) * (ny - y)) / (Math.hypot(px - x, py - y) * Math.hypot(nx - x, ny - y));
    // A square's corners are exactly right; the others of a regular shape are not.
    if (v.regular) cos = v.regular === 4 ? 0 : -Math.cos((2 * Math.PI) / v.regular);
    if (v.sides) {
      // From the lengths themselves, so a right triangle is exactly 0.
      const [base, left, right] = v.sides;
      cos = [(base ** 2 + left ** 2 - right ** 2) / (2 * base * left), (base ** 2 + right ** 2 - left ** 2) / (2 * base * right),
        (left ** 2 + right ** 2 - base ** 2) / (2 * left * right)][i];
    }
    return { cos, out: Math.sign(cross) === Math.sign(area) };
  });
}

function checkPolygon(input: Visual<"polygon">, language: string) {
  const svg = renderVisual(input, undefined, language);
  const outline = svg.match(/<path d="M ([^"]+) Z" fill="none" stroke="#111" stroke-width="2" stroke-linejoin="round"\/>/)![1];
  const at = outline.split(" L ").map((p) => {
    const [x, y] = p.split(" ").map(Number);
    return { x, y };
  });
  const n = at.length;
  const length = (i: number) => Math.hypot(at[(i + 1) % n].x - at[i].x, at[(i + 1) % n].y - at[i].y);
  if (at.some((p) => !onBoard({ left: p.x, right: p.x, top: p.y, bottom: p.y }))) fail("a corner leaves the board", input);
  if (input.regular !== undefined) {
    if (n !== input.regular || at.some((_, i) => !near(length(i), length(0), length(0) * 1e-9))) fail("the sides are not equal", input);
    if (!near(at[0].y, at[1].y) || at.slice(2).some((p) => p.y >= at[0].y - 1e-6)) fail("the first side is not flat at the bottom", input);
  } else if (input.sides) {
    const [base, left, right] = input.sides;
    const scale = length(0) / base;
    if (n !== 3 || !near(length(1), right * scale, 1e-6 * length(0)) || !near(length(2), left * scale, 1e-6 * length(0))) {
      fail(`the sides are drawn ${[0, 2, 1].map((i) => length(i) / scale)}`, input);
    }
    if (!near(at[0].y, at[1].y) || !(at[2].y < at[0].y) ||
        !near((at[2].x - at[0].x) / scale, (base * base + left * left - right * right) / (2 * base), 1e-6 * base)) {
      fail("the base is not flat with the apex above it at (b² + l² − r²)/2b", input);
    }
  } else {
    const scale = length(0) / Math.hypot(input.points[1][0] - input.points[0][0], input.points[1][1] - input.points[0][1]);
    if (n !== input.points.length || input.points.some(([px, py], i) =>
      !near(at[i].x - at[0].x, (px - input.points[0][0]) * scale, 1e-6 * length(0)) ||
      !near(at[0].y - at[i].y, (py - input.points[0][1]) * scale, 1e-6 * length(0)))) {
      fail("the corners are not drawn to scale with y upwards", input);
    }
  }
  // A right-angle square marks exactly the corners of 90° that point out.
  const squares = [...svg.matchAll(/<path d="M (\S+) (\S+) l \S+ \S+ l \S+ \S+" fill="none" stroke="#111" stroke-width="1.5"\/>/g)]
    .map(([, x, y]) => at.findIndex((p, i) => {
      const q = at[(i + 1) % n];
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      return near(Number(x), p.x + ((q.x - p.x) / d) * 16, 1e-6) && near(Number(y), p.y + ((q.y - p.y) / d) * 16, 1e-6);
    }));
  cornerAngles(input).forEach(({ cos, out }, i) => {
    const marked = squares.includes(i);
    if (out && cos === 0 && !marked) fail(`right corner ${i + 1} has no square`, input);
    if ((!out || Math.abs(cos) > 0.01) && marked) fail(`corner ${i + 1} is marked square at cos ${cos}`, input);
  });

  // What each side says, in the order of its corners, and that it sits outside
  // the shape. On a regular shape or a triangle it also sits next to its side
  // and no other and crosses no side; on a free-form shape a short side can
  // put its label by the next one (reported, left to the design pass).
  const unit = input.unit ? ` ${input.unit}` : "";
  const said = Array.from({ length: n }, (_, i) => {
    if (input.sides) return numericLabel(input.labels?.[[0, 2, 1][i]] ?? `${input.sides[[0, 2, 1][i]]}${unit}`, language);
    if (input.labels?.[i] !== undefined) return numericLabel(input.labels[i], language);
    return input.regular && input.side && i === 0 ? `${numericLabel(input.side, language)}${unit}` : "";
  });
  const labels = texts(svg).filter((t) => !t.title);
  const sides = said.flatMap((label, i) => (label ? [i] : []));
  if (JSON.stringify(labels.map((t) => t.value)) !== JSON.stringify(sides.map((i) => said[i]))) fail(`writes ${JSON.stringify(labels.map((t) => t.value))}`, input);
  labels.forEach((t, k) => {
    const i = sides[k];
    const anchor = { x: t.x, y: t.y - t.size * 0.3 };
    if (insideShape(anchor, at)) fail(`"${t.value}" is inside the shape`, input);
    if (input.points) return;
    const distances = at.map((p, j) => distanceToSide(anchor, p, at[(j + 1) % n]));
    if (distances.some((d, j) => j !== i && d < distances[i] - 1e-9)) fail(`"${t.value}" is nearer another side than side ${i + 1}`, input);
    const b = extent(t);
    const inner = { left: b.left + SLACK, right: b.right - SLACK, top: b.top + SLACK, bottom: b.bottom - SLACK };
    if (at.some((p, j) => crosses(p, at[(j + 1) % n], inner))) fail(`"${t.value}" crosses a side`, input);
  });
  checkLayout(svg, input, { apart: mustPart(input) });
}

test("polygons: equal regular sides on a flat base, triangles to scale, squares only on right corners, labels outside by their side", () => {
  const r = random(601);
  let cases = 0;
  for (let regular = 3; regular <= 12; regular++) {
    for (let i = 0; i < 40; i++, cases++) {
      const { sides, points, labels, ...rest } = polygon(r);
      checkPolygon({ ...rest, kind: "polygon", regular, ...(labels ? { labels: labels.slice(0, regular) } : {}) }, r.pick(LANGUAGES));
    }
  }
  for (; cases < 4000; cases++) checkPolygon(polygon(r), r.pick(LANGUAGES));
  // Found by these properties: a centred label on a side tilted about 20° ran across it.
  for (const language of LANGUAGES) checkPolygon({ kind: "polygon", regular: 9, unit: "cm", labels: ["a", "?", "", "", "pasos suma", ""] }, language);
});

// --- Every kind ----------------------------------------------------------------

/** Every text is at least `least` units: shrinking stops there. */
function checkSizes(svg: string, input: Visual, least: number) {
  for (const t of texts(svg)) if (!(t.size >= least)) fail(`"${t.value}" is drawn at ${t.size}, under ${least}`, input);
}

test("every kind of drawing keeps its text on the board, apart and never under the floor size, for random inputs inside the contract", () => {
  const r = random(701);
  let cases = 0;
  for (const [kind, make] of Object.entries(drawings)) {
    for (let i = 0; i < 400; i++, cases++) {
      const visual = make(r);
      const board = ["fraction_bars", "fraction_circle", "rectangle", "perimeter", "diagram"].includes(kind) && r.chance(0.5)
        ? { language: r.pick(LANGUAGES), point: null } : undefined;
      const svg = renderVisual(visual, board, board?.language ?? r.pick(LANGUAGES));
      checkLayout(svg, visual, { apart: mustPart(visual) });
      checkSizes(svg, visual, TYPE.floor);
    }
  }
  assert.equal(cases, 400 * Object.keys(drawings).length);
  // Found by these properties: the values of level bars ran into each other,
  // and a jump's label by the end of a line ran off the board.
  for (const visual of [
    { kind: "bar_chart", bars: Array.from({ length: 8 }, (_, i) => ({ label: `día ${i + 1}`, value: 12345.6789 })) },
    { kind: "number_line", from: 0, to: 10, step: 0.1, jumps: [{ from: 9.8, to: 10, label: "+0.2 y llega" }] },
  ] satisfies Visual[]) for (const language of LANGUAGES) checkLayout(renderVisual(visual, undefined, language), visual, { apart: mustPart(visual) });
});

test("a board with no more text than it holds draws every text at the smallest readable size or larger", () => {
  // TYPE.min is 13 CSS px on the phone where the board is drawn smallest
  // (PHONE_SCALE in web/src/visuals/design.ts).
  assert.ok(TYPE.min * 0.396 >= 13);
  const r = random(901);
  let cases = 0;
  for (const make of Object.values(readable)) {
    for (let i = 0; i < 300; i++, cases++) {
      const visual = make(r);
      const svg = renderVisual(visual, undefined, r.pick(LANGUAGES));
      checkLayout(svg, visual, { apart: mustPart(visual) });
      checkSizes(svg, visual, TYPE.min);
    }
  }
  assert.equal(cases, 300 * Object.keys(readable).length);
});

// --- Exercise choices ---------------------------------------------------------------

test("an exercise's choices are lettered A to D in order, in circles, under a rule below the whole question", () => {
  const r = random(1001);
  const OPTIONS = ["1", "1/2", "3/8", "4 y 8", "12", "ninguna", "3/4 + 1/4", "más de 10", "?", "0,5", "7/12"];
  for (let i = 0; i < 1500; i++) {
    const options = [...new Set(Array.from({ length: r.int(2, 4) }, () => r.pick(OPTIONS)))];
    if (options.length < 2) continue;
    const input: Visual<"exercise"> = {
      kind: "exercise",
      ...(r.chance(0.5) ? { title: "Elige" } : {}),
      lines: Array.from({ length: r.int(1, 4) }, () => r.pick(["3/4 + 1/4 = ?", "¿Cuánto es 2/3 de 12?", "Ana regala 1/3.", "¿Cuál es mayor?"])),
      options,
    };
    const svg = renderVisual(input, undefined, r.pick(LANGUAGES));
    checkLayout(svg, input);
    const rule = Number(svg.match(/<line x1="[^"]+" y1="([^"]+)" x2="[^"]+" y2="\1" stroke="#8a8a8a"/)?.[1]);
    if (!Number.isFinite(rule)) fail("no rule sets the choices apart", input);
    const below = texts(svg).filter((t) => !t.title && t.y > rule);
    const above = texts(svg).filter((t) => !t.title && t.y <= rule);
    if (above.some((t) => extent(t).bottom >= rule) || below.some((t) => extent(t).top <= rule)) fail("a text crosses the rule", input);
    const letters = below.filter((t) => t.weight === "700").sort((a, b) => a.y - b.y || a.x - b.x).map((t) => t.value).join("");
    if (letters !== "ABCD".slice(0, options.length)) fail(`the choices are lettered ${letters}`, input);
    if ((svg.match(/<circle /g) ?? []).length !== options.length) fail("not one circle per choice", input);
    // A choice with no fraction is written whole after its letter.
    for (const option of options.filter((o) => !o.includes("/"))) {
      if (!below.some((t) => t.value === option)) fail(`"${option}" is not written among the choices`, input);
    }
  }
});

// --- Numbers ---------------------------------------------------------------------------

test("numbers are written as each language writes them: thin-space thousands from five digits in Spanish, commas in English", () => {
  const cases = [
    ["1250", "1250", "1,250"], ["12345", "12\u2009345", "12,345"], ["120000", "120\u2009000", "120,000"], [1000000, "1\u2009000\u2009000", "1,000,000"],
    ["-12345.75", "-12\u2009345,75", "-12,345.75"], ["+1000", "+1000", "+1,000"], ["1000 m", "1000 m", "1,000 m"], ["25000 km", "25\u2009000 km", "25,000 km"],
    ["0.25", "0,25", "0.25"], ["99999.99", "99\u2009999,99", "99,999.99"], ["50%", "50%", "50%"],
    // Words, fractions, prices written out and codes keep their spelling.
    ["día 12345", "día 12345", "día 12345"], ["3/4", "3/4", "3/4"], ["S/ 12,50", "S/ 12,50", "S/ 12,50"], ["1.2.3", "1.2.3", "1.2.3"],
  ];
  for (const [value, es, en] of cases) {
    assert.equal(numericLabel(value, "es"), es, `${value} in Spanish`);
    assert.equal(numericLabel(value, "en"), en, `${value} in English`);
  }
  // Drawn so too: a bar's value, a table's cell, a rectangle's side.
  for (const [language, written] of [["es", "120\u2009000"], ["en", "120,000"]]) {
    for (const visual of [
      { kind: "bar_chart", bars: [{ label: "a", value: 120000 }] },
      { kind: "table", headers: ["n"], cells: [["120000"]] },
      { kind: "rectangle", width: 120000, height: 2 },
    ] satisfies Visual[]) assert.ok(texts(renderVisual(visual, undefined, language)).some((t) => t.value === written), `${visual.kind} in ${language}`);
  }
});

// --- Names --------------------------------------------------------------------------

// Regression: #672. A screening exercise can be the only visible copy of the question.
test("every kind has a name in Spanish and in English, which a drawing with no title is called by", () => {
  const r = random(1101);
  const generators = { ...drawings, garden: (): Visual<"garden"> => ({ kind: "garden" }) };
  for (const kind of Object.keys(kinds) as (keyof typeof kinds)[]) {
    const names = LANGUAGES.map((language) => wordsIn(language, `session.board_kind_${kind}`));
    if (names.some((name) => !name || name === kind)) fail(`no name for ${kind}: ${names}`, { kind });
    const make: (r: Random) => Visual = generators[kind];
    for (let i = 0; i < 40; i++) {
      const { title, ...visual } = make(r);
      for (const [l, language] of LANGUAGES.entries()) {
        const named = ariaLabel(renderVisual(visual, undefined, language));
        if (named === kind || named === "") fail(`named "${named}"`, visual);
        if (visual.kind === "exercise" && !visual.options && !visual.blanks) {
          assert.equal(named, `${names[l]}. ${visual.lines.join(" ")}`);
          continue;
        }
        // A drawing that says nothing more about itself (these do) is called by its kind's name;
        // one to write in says its box and what goes around it after that name, and one of the
        // measure-and-label kinds says the name first, then what it shows.
        const more = ["number_line", "bar_chart", "bar_model", "column_operation", "long_division", "clock", "coordinate_plane", "categorizer", "matcher", "orderer", "sorter", "plot"];
        const first = ["definition", "explanation", "graded_group", "label_image", "map"];
        const writes = ["expression", "matrix", "numeric_input"].includes(kind);
        if (writes && !named.startsWith(`${names[l]}: `)) fail(`named "${named}", not after "${names[l]}"`, visual);
        if (!writes && (first.includes(kind) ? !named.startsWith(`${names[l]}. `) : named !== names[l] && !more.includes(kind))) {
          fail(`named "${named}", not "${names[l]}"`, visual);
        }
      }
    }
  }
});

// --- Number line: fraction labels ------------------------------------------------------

type Rational = [bigint, bigint];
const bigGcd = (a: bigint, b: bigint): bigint => (b ? bigGcd(b, a % b) : a < 0n ? -a : a);
/** An exact rational p/q (q > 0) in lowest terms. */
const rational = (p: number, q: number): Rational => {
  const g = bigGcd(BigInt(p), BigInt(q)) || 1n;
  return [BigInt(p) / g, BigInt(q) / g];
};
const same = ([a, b]: Rational, [c, d]: Rational) => a * d === c * b;

/**
 * The value a stacked label reads, from its texts: a whole number, or a
 * numerator over a denominator with a whole number or a minus sign before it.
 */
function readLabel(parts: TextRun[]) {
  const sorted = [...parts].sort((a, b) => a.y - b.y);
  if (sorted.length === 1) return { whole: sorted[0].value, value: rational(Number(sorted[0].value), 1) };
  const fraction = sorted.filter((t) => t.anchor === "middle");
  const before = sorted.find((t) => t.anchor === "end");
  if (fraction.length !== 2 || sorted.length > 3) return null;
  const [num, den] = fraction.map((t) => Number(t.value));
  const sign = before?.value.startsWith("-") ? -1 : 1;
  const whole = before ? Math.abs(Number(before.value.replace(/^-/, "") || 0)) : 0;
  return { whole: before?.value, num, den, value: rational(sign * (whole * den + num), den) };
}

function checkFractionLine(input: Visual<"number_line">, ticksExact: Rational[], style: Visual<"number_line">["labelStyle"], language: string) {
  const svg = renderVisual(input, undefined, language);
  checkLayout(svg, input, { apart: mustPart(input) });
  const [, left, axis, right] = svg.match(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="\2" stroke="#111" stroke-width="3"\/>/)!.map(Number);
  const ticks = [...svg.matchAll(/<line x1="([^"]+)" y1="[^"]+" x2="\1" y2="[^"]+" stroke="#111" stroke-width="2"\/>/g)].map(([, at]) => Number(at));
  if (ticks.length !== ticksExact.length || !near(ticks[0], left) || !near(ticks.at(-1)!, right)) fail(`${ticks.length} ticks for ${ticksExact.length}`, input);
  // The whole number or sign before a fraction is hung on it: read alone, it can be as near the tick beside.
  const under = texts(svg).filter((t) => t.y > axis);
  const fractions = under.filter((t) => t.anchor === "middle").map((t) => t.x);
  const written = new Map<number, TextRun[]>();
  for (const t of under) {
    const at = t.anchor === "end" ? Math.min(...fractions.filter((x) => x > t.x)) : t.x;
    written.set(at, [...(written.get(at) ?? []), t]);
  }
  // Each label under the line belongs to the tick nearest its middle.
  const groups = new Map<number, TextRun[]>();
  for (const parts of written.values()) {
    const boxes = parts.map(extent);
    const middle = (Math.min(...boxes.map((b) => b.left)) + Math.max(...boxes.map((b) => b.right))) / 2;
    const tick = ticks.reduce((best, x, i) => (Math.abs(x - middle) < Math.abs(ticks[best] - middle) ? i : best), 0);
    groups.set(tick, [...(groups.get(tick) ?? []), ...parts]);
  }
  if (!groups.has(0) || !groups.has(ticks.length - 1)) fail("an end of the line is not labelled", input);
  const denominators = new Set<number>();
  for (const [tick, parts] of groups) {
    const label = readLabel(parts);
    if (!label) fail(`tick ${tick + 1} is labelled ${JSON.stringify(parts.map((t) => t.value))}`, input);
    // Every label is its tick's exact value.
    if (!same(label.value, ticksExact[tick])) fail(`tick ${tick + 1} reads ${label.value.join("/")}, not ${ticksExact[tick].join("/")}`, input);
    if (label.den === undefined) {
      if (style === "non-reduced" && ticksExact.some(([, q]) => q > 1n)) fail(`tick ${tick + 1} is a whole number over no common denominator`, input);
      continue;
    }
    denominators.add(label.den);
    if (style === "improper" && (label.whole !== undefined && label.whole !== "-" || bigGcd(BigInt(label.num), BigInt(label.den)) !== 1n)) fail(`tick ${tick + 1} is not an improper fraction in lowest terms`, input);
    if (style === "mixed" && (label.num >= label.den || bigGcd(BigInt(label.num), BigInt(label.den)) !== 1n)) fail(`tick ${tick + 1} is not a mixed number in lowest terms`, input);
  }
  // On a common denominator, as Perseus's number line finds it: the least common multiple of the ticks'.
  if (style === "non-reduced") {
    const common = ticksExact.reduce((all, [, q]) => (all * q) / bigGcd(all, q), 1n);
    if (denominators.size > 1 || (denominators.size && BigInt([...denominators][0]) !== common)) fail(`denominators ${[...denominators]}, not ${common}`, input);
  }
}

test("a number line labelled as fractions writes each tick's exact value, improper, mixed or over the ticks' common denominator", () => {
  const r = random(1201);
  let cases = 0;
  for (; cases < 2400; cases++) {
    const style = (["improper", "mixed", "non-reduced"] as const)[cases % 3];
    const d = r.pick([1, 2, 3, 4, 5, 6, 8, 10, 12]);
    const a = r.int(-3 * d, 3 * d);
    const k = r.pick([1, 1, 2, 3]);
    const count = r.int(1, 12);
    // Exact ticks a/d + i·k/d, and the floats the tutor sends for them.
    const ticksExact = Array.from({ length: count + 1 }, (_, i) => rational(a + i * k, d));
    const input: Visual<"number_line"> = { kind: "number_line", from: a / d, to: (a + count * k) / d, step: k / d, labelStyle: style };
    checkFractionLine(input, ticksExact, style, LANGUAGES[cases % 2]);
  }
  // A step that is not a fraction keeps the decimals.
  const decimals = renderVisual({ kind: "number_line", from: 0, to: 1, step: Math.PI / 10, labelStyle: "mixed" });
  assert.deepEqual(texts(decimals).map((t) => t.value), ["0", "1"]);
  assert.equal([...decimals.matchAll(/<line x1="[^"]+" y1="([^"]+)" x2="[^"]+" y2="\1"/g)].length, 1, "no fraction bar, only the axis");
  assert.ok(cases >= 2400);
});

// --- Rectangle -------------------------------------------------------------------------

test("a rectangle keeps its true shape, or draws a side too thin to see thicker and says it is not to scale", () => {
  const r = random(1301);
  for (let i = 0; i < 3000; i++) {
    const side = () => r.pick([r.int(1, 50), r.int(1, 200) / 10, r.int(1, 10_000)]);
    const input: Visual<"rectangle"> = { kind: "rectangle", width: side(), height: side(), ...(r.chance(0.5) ? { unit: r.pick(["cm", "m"]) } : {}), ...(r.chance(0.3) ? { title: "Un terreno" } : {}) };
    const language = r.pick(LANGUAGES);
    const board = r.chance(0.3) ? { language, point: null } : undefined;
    const svg = renderVisual(input, board, language);
    checkLayout(svg, input);
    const [, w, h] = svg.match(/<rect x="[^"]+" y="[^"]+" width="([^"]+)" height="([^"]+)" fill="none"/)!.map(Number);
    const note = texts(svg).find((t) => t.value === wordsIn(language, "session.board_not_to_scale"));
    const thin = Math.min(w, h) <= 24 + 1e-9;
    if (Math.min(w, h) < 24 - 1e-9) fail(`a side is drawn ${Math.min(w, h)} thick`, input);
    // To scale unless a side is held at the thinnest, and then said.
    if (!thin && Math.abs(w / h - input.width / input.height) > 0.01 * (input.width / input.height)) fail(`drawn ${w} × ${h} for ${input.width} × ${input.height}`, input);
    if (thin && Math.abs(w / h - input.width / input.height) > 0.01 * (input.width / input.height) !== Boolean(note)) fail(`drawn ${w} × ${h}, note ${Boolean(note)}`, input);
    if (note && !thin) fail("a rectangle drawn to scale says it is not", input);
  }
});
