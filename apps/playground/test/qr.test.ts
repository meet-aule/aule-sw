// The QR code a session's screen shows for the phone's page (web/src/qr.ts):
// the same modules two reference encoders make of the same texts
// (test/support/qr-cases.ts), and what ISO/IEC 18004 fixes in every symbol, at
// every version the encoder makes: the finder, timing and alignment patterns,
// the format and version information, the size, and the most a version holds.
// The path is the modules and nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";

import { qrModules, qrPath } from "../web/src/qr.ts";
import { QR_CASES } from "./support/qr-cases.ts";

const drawn = (modules: boolean[][]) => modules.map((row) => row.map((dark) => (dark ? "#" : ".")).join(""));
// The most bytes each version holds in byte mode at level M (ISO/IEC 18004, table 7).
const HOLDS = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
// Where each version's alignment patterns are centred (annex E).
const ALIGNMENT = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
// A symbol of each version, filled to the brim, and the reference cases with the mask each has.
const SYMBOLS: { version: number; mask?: number; modules: boolean[][] }[] = [
  ...HOLDS.map((bytes, index) => ({ version: index + 1, modules: qrModules("a".repeat(bytes)) })),
  ...QR_CASES.map(({ text, version, mask }) => ({ version, mask, modules: qrModules(text) })),
];

/** The remainder of `value` divided by `generator` in GF(2): zero for a valid BCH codeword. */
function bchRemainder(value: number, generator: number) {
  const degree = Math.floor(Math.log2(generator));
  let rest = value;
  for (let bit = Math.floor(Math.log2(Math.max(rest, 1))); bit >= degree; bit--) {
    if ((rest >>> bit) & 1) rest ^= generator << (bit - degree);
  }
  return rest;
}

test("each case is the symbol the reference encoders make of its text, its mask among them", () => {
  for (const { text, version, rows } of QR_CASES) {
    const modules = qrModules(text);
    assert.equal(modules.length, 17 + 4 * version, text);
    assert.deepEqual(drawn(modules), rows, text);
  }
  // The cases end with each of the eight masks: each pattern is drawn, and chosen, as the references do.
  assert.deepEqual([...new Set(QR_CASES.map(({ mask }) => mask))].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test("a text takes the smallest version that holds its UTF-8, and a byte more takes the next", () => {
  HOLDS.forEach((bytes, index) => {
    assert.equal(qrModules("a".repeat(bytes)).length, 21 + 4 * index, `${bytes} bytes`);
    if (index + 1 < HOLDS.length) assert.equal(qrModules("a".repeat(bytes + 1)).length, 25 + 4 * index, `${bytes + 1} bytes`);
  });
  // Bytes, not characters: «ñ» is two.
  assert.equal(qrModules("ñ".repeat(7)).length, 21);
  assert.equal(qrModules("ñ".repeat(8)).length, 25);
  assert.equal(qrModules("").length, 21);
});

test("a text longer than version 10 holds is refused", () => {
  assert.throws(() => qrModules("a".repeat(214)), RangeError);
  assert.throws(() => qrModules("ñ".repeat(107)), RangeError);
  assert.equal(qrModules(`${"ñ".repeat(106)}a`).length, 57);
});

test("three finder patterns in their light separators, and the timing patterns between them", () => {
  for (const { version, modules } of SYMBOLS) {
    const size = modules.length;
    for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
          assert.equal(modules[top + r][left + c], ring !== 2, `version ${version}, finder at ${top},${left}: ${r},${c}`);
        }
      }
    }
    for (let i = 0; i < 8; i++) {
      for (const [row, column] of [[7, i], [i, 7], [7, size - 1 - i], [i, size - 8], [size - 8, i], [size - 1 - i, 7]]) {
        assert.equal(modules[row][column], false, `version ${version}: separator at ${row},${column}`);
      }
    }
    for (let i = 8; i < size - 8; i++) {
      assert.equal(modules[6][i], i % 2 === 0, `version ${version}: timing row at ${i}`);
      assert.equal(modules[i][6], i % 2 === 0, `version ${version}: timing column at ${i}`);
    }
  }
});

test("the dark module, and alignment patterns where the standard centres them", () => {
  for (const { version, modules } of SYMBOLS) {
    const size = modules.length;
    assert.equal(modules[size - 8][8], true, `version ${version}: the dark module`);
    const centres = ALIGNMENT[version - 1];
    const last = centres.at(-1);
    for (const row of centres) {
      for (const column of centres) {
        if ((row === 6 && (column === 6 || column === last)) || (row === last && column === 6)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            assert.equal(modules[row + dy][column + dx], Math.max(Math.abs(dy), Math.abs(dx)) !== 1, `version ${version}: alignment at ${row},${column}`);
          }
        }
      }
    }
  }
});

test("the format says level M and the mask, the same in both copies, and from version 7 the version is written twice", () => {
  for (const { version, mask, modules } of SYMBOLS) {
    const size = modules.length;
    const read = (places: [number, number][]) => places.reduce((bits, [row, column], i) => bits | (Number(modules[row][column]) << i), 0);
    const first = read([0, 1, 2, 3, 4, 5, 7, 8].map((row): [number, number] => [row, 8]).concat([7, 5, 4, 3, 2, 1, 0].map((column): [number, number] => [8, column])));
    const second = read([0, 1, 2, 3, 4, 5, 6, 7].map((i): [number, number] => [8, size - 1 - i]).concat([8, 9, 10, 11, 12, 13, 14].map((i): [number, number] => [size - 15 + i, 8])));
    assert.equal(first, second, `version ${version}: both copies`);
    const format = first ^ 0x5412;
    assert.equal(bchRemainder(format, 0x537), 0, `version ${version}: BCH(15, 5)`);
    assert.equal(format >>> 13, 0b00, `version ${version}: level M`);
    if (mask !== undefined) assert.equal((format >>> 10) & 0b111, mask, `version ${version}: mask`);
    if (version < 7) continue;
    const places = Array.from({ length: 18 }, (_, i): [number, number] => [Math.floor(i / 3), size - 11 + (i % 3)]);
    const above = read(places);
    const beside = read(places.map(([row, column]): [number, number] => [column, row]));
    assert.equal(above, beside, `version ${version}: both copies of the version`);
    assert.equal(above >>> 12, version);
    assert.equal(bchRemainder(above, 0x1f25), 0, `version ${version}: BCH(18, 6)`);
  }
});

test("the path is one rectangle per run of dark modules in a row, inside four modules of quiet zone, and nothing else", () => {
  for (const { text } of QR_CASES) {
    const modules = qrModules(text);
    const { size, d } = qrPath(text);
    assert.equal(size, modules.length + 8);
    // Only commands and numbers: nothing a screen could take for markup.
    assert.match(d, /^(M\d+ \d+h\d+v1h-\d+z)+$/);
    const painted = new Set<string>();
    let previous = { row: -1, end: -1 };
    for (const [, x, y, run, back] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
      const [left, row, width] = [Number(x), Number(y), Number(run)];
      assert.equal(run, back);
      // A run is whole: the next one in its row starts after a light module.
      assert.ok(row > previous.row || left > previous.end, `${text}: ${left},${row} is a run of its own`);
      previous = { row, end: left + width };
      for (let i = 0; i < width; i++) painted.add(`${left + i},${row}`);
    }
    const dark = new Set(modules.flatMap((line, r) => line.flatMap((on, c) => (on ? [`${c + 4},${r + 4}`] : []))));
    assert.deepEqual(painted, dark, text);
  }
});
