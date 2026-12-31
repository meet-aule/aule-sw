// Each diagram exposes precisely the work already completed, including in its accessible name.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { barColours } from "./bar-colours.ts";
import { fitLines, H, W, line, numericLabel, rect, SPACE, text, TYPE } from "./design.ts";
import type { Frame } from "./types.ts";

export function barModel(v: Visual<"bar_model">, { top, language }: Frame) {
  const { bars, model } = v;
  const comparing = model === "comparison";
  if ((!comparing && model !== "part_whole") || !Array.isArray(bars) ||
      bars.length < 2 || bars.length > (comparing ? 2 : 4) || typeof v.relationLabel !== "string" ||
      bars.some(b => !Number.isFinite(b.value) || b.value <= 0 || b.value > 1_000_000 || typeof b.label !== "string")) {
    throw new Error("Invalid bar model");
  }
  const labels = bars.map(b => numericLabel(b.label, language));
  const colours = barColours(labels);
  const relation = numericLabel(v.relationLabel, language);
  let description = wordsIn(language, comparing ? "session.board_comparison" : "session.board_part_whole", {
    parts: labels.join("; "), relation,
  });
  const left = 60, width = W - left * 2;
  const scale = comparing ? Math.max(...bars.map(b => b.value)) : bars.reduce((sum, b) => sum + b.value, 0);
  const lengths = bars.map(b => b.value / scale * width);
  const middle = top + (H - top) / 2;
  let body = "";
  let bracketStart = left;
  if (comparing) {
    const order = lengths[0] > lengths[1] ? "top" : lengths[0] < lengths[1] ? "bottom" : "equal";
    description += ". " + wordsIn(language, `session.board_length_${order}`);
    bars.forEach((_, i) => {
      const y = middle - 110 + i * 108;
      body += text(left, y - 12, labels[i], { size: 36, anchor: "start", room: width });
      body += rect(left, y, lengths[i], 42, "none", colours[i]);
    });
    bracketStart += Math.min(...lengths);
  } else {
    let x = left;
    lengths.forEach((length, i) => {
      const labelX = left + (i + 0.5) * width / bars.length;
      body += rect(x, middle - 15, length, 54, "none", colours[i]);
      body += line(x + length / 2, middle - 16, labelX, middle - 55);
      // A label longer than its part's share of the width takes two lines, the
      // second where one would stand, and the first above it.
      const room = width / bars.length - 12;
      const { size, lines } = fitLines(labels[i], { size: 36, room, most: 2, least: TYPE.floor });
      lines.forEach((words, k) => {
        body += text(labelX, middle - 66 - (lines.length - 1 - k) * size * SPACE.leading, words, { size, room });
      });
      x += length;
    });
  }
  const right = left + width, y = middle + 68;
  body += line(bracketStart, y - 11, bracketStart, y) + line(bracketStart, y, right, y) + line(right, y, right, y - 11);
  const midpoint = (bracketStart + right) / 2;
  // Keep a long difference label on the paper even for almost equal bars.
  const labelX = Math.min(midpoint, W - Math.min(255, relation.length * 12) - 12);
  body += line(midpoint, y, labelX, y + 12) + text(labelX, y + 55, relation, { size: 36, room: 510, weight: 600 });
  return { body, description };
}

function workedColumns(worked: number, columns: number) {
  if (!Number.isInteger(worked) || worked < 0 || worked > columns) throw new Error("Invalid number of worked columns");
}

export function columnOperation(v: Visual<"column_operation">, { top, language }: Frame) {
  const { operands, operator, worked = 0 } = v;
  if (!Array.isArray(operands) || operands.length !== 2 || !["+", "-"].includes(operator) ||
      operands.some(n => typeof n !== "string" || !/^(0|[1-9]\d{0,4})(\.\d{1,2})?$/.test(n))) {
    throw new Error("Invalid column operation");
  }
  const pairs = operands.map(n => n.split("."));
  const whole = Math.max(...pairs.map(p => p[0].length));
  const fraction = Math.max(...pairs.map(p => (p[1] ?? "").length));
  const columns = whole + fraction;
  workedColumns(worked, columns);
  const [a, b] = pairs.map(([integer, decimals = ""]) => integer.padStart(whole) + decimals.padEnd(fraction, "0"));
  if (operator === "-" && Number(a) < Number(b)) throw new Error("Subtraction requires a nonnegative result");

  const digits = [...a].map(Number);
  const notes = new Map<number, number>();
  const result = Array<string>(columns).fill("");
  let carry = 0;
  for (let i = columns - 1; i >= columns - worked; i--) {
    if (operator === "+") {
      const sum = digits[i] + Number(b[i]) + carry;
      result[i] = String(sum % 10);
      carry = Math.floor(sum / 10);
      if (carry) notes.set(i - 1, carry);
    } else {
      if (digits[i] < Number(b[i])) {
        let donor = i - 1;
        while (digits[donor] === 0) donor--;
        notes.set(donor, --digits[donor]);
        for (let j = donor + 1; j < i; j++) notes.set(j, digits[j] = 9);
        digits[i] += 10;
        notes.set(i, digits[i]);
      }
      result[i] = String(digits[i] - Number(b[i]));
    }
  }
  const complete = worked === columns;
  if (complete && !carry) {
    for (let i = 0; i < whole - 1 && result[i] === "0"; i++) result[i] = "";
  }
  const pitch = Math.min(86, (W - 100) / (columns + 2));
  const x = (i: number) => W / 2 + (i - (columns - 1) / 2 + 0.5) * pitch;
  const firstY = top + (H - top) / 2 - 35, secondY = firstY + 83, answerY = secondY + 100;
  const size = Math.min(68, pitch * 0.86);
  const digit = (i: number, y: number, value: string | number) => text(x(i), y, value, { size, weight: 600 });
  const separator = language === "en" ? "." : ",";
  const sign = operator === "-" ? "−" : "+";
  let body = digit(-1, secondY, sign);
  for (let i = 0; i < columns; i++) {
    if (a[i] !== " ") body += digit(i, firstY, a[i]);
    if (b[i] !== " ") body += digit(i, secondY, b[i]);
    if (operator === "-" && notes.has(i)) body += line(x(i) - size / 3, firstY - 6, x(i) + size / 3, firstY - size * 0.72);
    if (result[i]) body += digit(i, answerY, result[i]);
    else if (worked && !complete) body += digit(i, answerY, "?");
  }
  const description = [numericLabel(operands[0], language) + " " + sign + " " + numericLabel(operands[1], language)];
  for (const [i, value] of notes) {
    body += text(x(i), firstY - size - 6, value, { size: 36, weight: 600 });
    description.push(wordsIn(language, operator === "+" ? "session.board_carry" : "session.board_exchange", {
      place: columns - i, value,
    }));
  }
  body += line(x(-1) - pitch / 2, secondY + 18, x(columns - 1) + pitch / 2, secondY + 18, 4);
  if (!worked) body += digit(columns - 1, answerY, "?");
  if (complete && carry) body += digit(-1, answerY, carry);
  if (fraction) {
    for (const y of [firstY, secondY, ...(worked ? [answerY] : [])]) {
      body += text((x(whole - 1) + x(whole)) / 2, y, separator, { size: size * 0.8 });
    }
  }
  let visible = "";
  if (!worked) visible = "?";
  else {
    visible = (complete && carry ? String(carry) : "") + result.map((n, i) =>
      (i === whole && fraction ? separator : "") + (n || (!complete ? "?" : ""))).join("");
  }
  description.push(wordsIn(language, "session.board_result", { result: visible }));
  return { body, description: description.join(". ") };
}

export function longDivision(v: Visual<"long_division">, { top, language }: Frame) {
  const { dividend, divisor, worked = 0 } = v;
  if (!Number.isInteger(dividend) || dividend < 0 || dividend > 9999 ||
      !Number.isInteger(divisor) || divisor < 1 || divisor > 999) throw new Error("Invalid long division");
  const digits = String(dividend);
  const quotient = String(Math.floor(dividend / divisor));
  workedColumns(worked, quotient.length);
  const firstEnd = digits.length - quotient.length;
  let partial = Number(digits.slice(0, firstEnd + 1));
  const row = Math.min(72, (H - top - SPACE.edge) / (worked * 2 + 1));
  const size = Math.min(60, row * 0.8), pitch = Math.max(42, size * 0.83);
  const rightPlaces = Math.max(String(divisor).length, quotient.length);
  const corner = (W + (digits.length - rightPlaces) * pitch) / 2;
  const start = corner - pitch * (digits.length + 0.05);
  const x = (i: number) => start + i * pitch;
  const firstY = top + row * 0.86 + (H - top - (worked * 2 + 1) * row) * 0.38;
  const at = (value: string, left: number, y: number) => [...value].map((digit, i) =>
    text(left + i * pitch, y, digit, { size, weight: 600 })).join("");
  const edge = corner - 2;
  let body = at(digits, x(0), firstY) + at(String(divisor), corner + pitch * 0.65, firstY);
  body += line(edge, firstY - size, edge, firstY + row * 1.1, 3) +
    line(edge, firstY + row * 0.2, corner + (rightPlaces + 0.4) * pitch, firstY + row * 0.2, 3);
  const prefix = quotient.slice(0, worked) + (worked < quotient.length ? "?" : "");
  body += at(prefix, corner + pitch * 0.65, firstY + row);
  const description = [wordsIn(language, "session.board_division", { dividend, divisor, quotient: prefix })];
  for (let i = 0; i < worked; i++) {
    const end = firstEnd + i, product = Number(quotient[i]) * divisor;
    const remainder = partial - product;
    const left = end - String(partial).length + 1;
    const y = firstY + (2 * i + 1) * row;
    body += at(String(product), x(end - String(product).length + 1), y);
    body += text(x(left) - pitch, y, "−", { size });
    body += line(x(left) - pitch * 0.55, y + row * 0.16, x(end) + pitch * 0.55, y + row * 0.16, 2);
    description.push(`${partial} − ${product} = ${remainder}`);
    body += at(String(remainder), x(end - String(remainder).length + 1), y + row);
    if (i + 1 < worked) {
      body += at(digits[end + 1], x(end + 1), y + row);
      partial = remainder * 10 + Number(digits[end + 1]);
    }
  }
  return { body, description: description.join(". ") };
}
