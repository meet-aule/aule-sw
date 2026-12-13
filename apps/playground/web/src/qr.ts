// A QR code for a short text: the address a phone opens from a session's
// screen to send the homework's photo (README.md, «A photo from a phone»).
// The screen draws it as one SVG path, made with DOM calls and no markup.
//
// Written to ISO/IEC 18004 for what that address needs and no more: the
// text's UTF-8 in byte mode, error correction level M (about 15 % of the
// symbol can be lost and still read), versions 1 to 10, and of the eight
// masks the one the standard's penalty scores lowest, which leaves the fewest
// shapes a reader could take for a finder pattern. Byte mode names no
// character set: an address, being ASCII, reads the same in every reader,
// but a reader may take other UTF-8 for another set. A function does it, so
// no dependency is added (AGENTS.md). Pure: the tests import it as it is.

/** Each version's codewords in all, and level M's error correction: codewords per block and blocks (ISO/IEC 18004, table 9). */
const VERSIONS: readonly (readonly [total: number, perBlock: number, blocks: number])[] = [
  [26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2],
  [172, 16, 4], [196, 18, 4], [242, 22, 4], [292, 22, 5], [346, 26, 5],
];
/** Where each version's alignment patterns are centred, the same on both axes (annex E). */
const ALIGNMENT: readonly (readonly number[])[] = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];
/** The light margin a reader needs around the symbol, in modules. */
const QUIET = 4;
// What the standard charges for each kind of shape a mask leaves (section 7.8.3).
const SAME_IN_LINE = 3;
const SAME_SQUARE = 3;
const FINDER_LIKE = 40;
const UNBALANCED = 10;

/** The eight masks, by the modules of data each one turns (table 10). */
const MASKS: readonly ((row: number, column: number) => boolean)[] = [
  (row, column) => (row + column) % 2 === 0,
  (row) => row % 2 === 0,
  (_, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => ((row * column) % 2) + ((row * column) % 3) === 0,
  (row, column) => (((row * column) % 2) + ((row * column) % 3)) % 2 === 0,
  (row, column) => (((row + column) % 2) + ((row * column) % 3)) % 2 === 0,
];

type Grid = boolean[][];
/** A symbol being drawn: its modules, and which of them are fixed patterns no mask touches. */
type Draft = { size: number; dark: Grid; fixed: Grid };

/** The data codewords a version holds at level M. */
const dataCodewords = (version: number) => {
  const [total, perBlock, blocks] = VERSIONS[version - 1];
  return total - perBlock * blocks;
};
/** The bits of byte mode's character count: a byte up to version 9, two from version 10. */
const countBits = (version: number) => (version <= 9 ? 8 : 16);

/**
 * The modules of the QR code for `text`, row by row: `true` is a dark module.
 * The smallest version from 1 to 10 that holds the text's UTF-8 at level M,
 * without the quiet zone around it. Throws a RangeError for a text longer
 * than version 10 holds (213 bytes).
 */
export function qrModules(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = VERSIONS.findIndex((_, index) => 4 + countBits(index + 1) + 8 * bytes.length <= 8 * dataCodewords(index + 1)) + 1;
  if (version === 0) throw new RangeError(`a QR code of version 10 at level M holds 213 bytes, and this text has ${bytes.length}`);
  const symbol = unmasked(version, interleaved(version, codewords(version, bytes)));
  let best = { mask: 0, score: Infinity };
  // The lowest score wins, and the lower mask of two that tie.
  for (let mask = 0; mask < MASKS.length; mask++) {
    const score = penalty(masked(symbol, mask));
    if (score < best.score) best = { mask, score };
  }
  return masked(symbol, best.mask);
}

/**
 * The QR code for `text` as one SVG path for a viewBox of `0 0 size size`,
 * the quiet zone included: a rectangle for each run of dark modules in a row.
 * The path has only commands and numbers, so a screen sets it as the `d` of a
 * <path> it creates and never writes markup.
 */
export function qrPath(text: string): { size: number; d: string } {
  const modules = qrModules(text);
  let d = "";
  modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const start = x;
      while (row[x + 1]) x++;
      const run = x - start + 1;
      d += `M${start + QUIET} ${y + QUIET}h${run}v1h-${run}z`;
    }
  });
  return { size: modules.length + 2 * QUIET, d };
}

/** The data codewords: byte mode, the count, the bytes, then the terminator and the standard's padding up to what the version holds. */
function codewords(version: number, bytes: Uint8Array): number[] {
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, countBits(version));
  for (const byte of bytes) put(byte, 8);
  const capacity = dataCodewords(version);
  put(0, Math.min(4, 8 * capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  const result: number[] = [];
  for (let at = 0; at < bits.length; at += 8) result.push(bits.slice(at, at + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  for (let pad = 0xec; result.length < capacity; pad ^= 0xec ^ 0x11) result.push(pad);
  return result;
}

/** The data split into the version's blocks, each followed by its error correction, interleaved as the symbol carries them. */
function interleaved(version: number, data: readonly number[]): number[] {
  const [total, perBlock, blocks] = VERSIONS[version - 1];
  // Some versions have blocks of two lengths: the longer ones, a data codeword more, come last.
  const shortBlocks = blocks - (total % blocks);
  const shortData = Math.floor(total / blocks) - perBlock;
  const divisor = generator(perBlock);
  const split: { data: number[]; check: number[] }[] = [];
  for (let block = 0, at = 0; block < blocks; block++) {
    const length = shortData + (block < shortBlocks ? 0 : 1);
    const part = data.slice(at, at + length);
    at += length;
    split.push({ data: part, check: remainder(part, divisor) });
  }
  const result: number[] = [];
  for (let i = 0; i <= shortData; i++) for (const block of split) if (i < block.data.length) result.push(block.data[i]);
  for (let i = 0; i < perBlock; i++) for (const block of split) result.push(block.check[i]);
  return result;
}

/** Multiplication in GF(2⁸) modulo x⁸ + x⁴ + x³ + x² + 1, the field of QR's Reed–Solomon code. */
function times(x: number, y: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((y >>> bit) & 1) * x;
  }
  return product;
}

/** The Reed–Solomon generator of `degree`, (x − 1)(x − 2)(x − 2²)…, highest first and without its leading 1. */
function generator(degree: number): number[] {
  const coefficients = new Array<number>(degree).fill(0);
  coefficients[degree - 1] = 1;
  let root = 1;
  for (let step = 0; step < degree; step++) {
    for (let i = 0; i < degree; i++) {
      coefficients[i] = times(coefficients[i], root);
      if (i + 1 < degree) coefficients[i] ^= coefficients[i + 1];
    }
    root = times(root, 2);
  }
  return coefficients;
}

/** The error correction codewords of a block: what is left of its polynomial divided by the generator. */
function remainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ (result.shift() ?? 0);
    result.push(0);
    divisor.forEach((coefficient, i) => {
      result[i] ^= times(coefficient, factor);
    });
  }
  return result;
}

/** The symbol before any mask: its fixed patterns, room for its format, and the codewords in their zigzag. */
function unmasked(version: number, data: readonly number[]): Draft {
  const size = 17 + 4 * version;
  const symbol: Draft = { size, dark: grid(size), fixed: grid(size) };
  const set = (row: number, column: number, dark: boolean) => {
    symbol.dark[row][column] = dark;
    symbol.fixed[row][column] = true;
  };
  // The timing patterns, which the finders then cover at their ends.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // A finder pattern in three corners: rings of 7, 5 and 3 modules, inside a light separator.
  for (const [row, column] of [[3, 3], [3, size - 4], [size - 4, 3]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dy), Math.abs(dx));
        if (row + dy >= 0 && row + dy < size && column + dx >= 0 && column + dx < size) set(row + dy, column + dx, ring !== 2 && ring !== 4);
      }
    }
  }
  const centres = ALIGNMENT[version - 1];
  const last = centres[centres.length - 1];
  for (const row of centres) {
    for (const column of centres) {
      // None where a finder pattern is.
      if ((row === 6 && (column === 6 || column === last)) || (row === last && column === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(row + dy, column + dx, Math.max(Math.abs(dy), Math.abs(dx)) !== 1);
    }
  }
  // The format's modules are kept for it now and written with each mask.
  format(symbol, 0);
  if (version >= 7) {
    // The version, with its BCH(18, 6) check, in a block of 6 × 3 by two of the finders.
    let check = version;
    for (let i = 0; i < 12; i++) check = (check << 1) ^ ((check >>> 11) * 0x1f25);
    const bits = (version << 12) | check;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      set(Math.floor(i / 3), size - 11 + (i % 3), dark);
      set(size - 11 + (i % 3), Math.floor(i / 3), dark);
    }
  }
  // The codewords in columns two wide, from the bottom right, up then down,
  // around the fixed modules and past the vertical timing pattern. The few
  // modules left over stay light.
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const column of [right, right - 1]) {
        if (symbol.fixed[row][column] || bit >= data.length * 8) continue;
        symbol.dark[row][column] = ((data[bit >>> 3] >>> (7 - (bit & 7))) & 1) === 1;
        bit++;
      }
    }
  }
  return symbol;
}

/** Writes the level and the mask, with their BCH(15, 5) check, beside the finders, and the dark module the standard asks for. */
function format(symbol: Draft, mask: number) {
  const { size, dark, fixed } = symbol;
  // Level M is 00.
  const data = mask;
  let check = data;
  for (let i = 0; i < 10; i++) check = (check << 1) ^ ((check >>> 9) * 0x537);
  const bits = ((data << 10) | check) ^ 0x5412;
  const set = (row: number, column: number, i: number) => {
    dark[row][column] = ((bits >>> i) & 1) === 1;
    fixed[row][column] = true;
  };
  // Around the top-left finder…
  for (let i = 0; i <= 5; i++) set(i, 8, i);
  set(7, 8, 6);
  set(8, 8, 7);
  set(8, 7, 8);
  for (let i = 9; i < 15; i++) set(8, 14 - i, i);
  // …and again, split between the other two.
  for (let i = 0; i < 8; i++) set(8, size - 1 - i, i);
  for (let i = 8; i < 15; i++) set(size - 15 + i, 8, i);
  dark[size - 8][8] = true;
  fixed[size - 8][8] = true;
}

/** A copy of the symbol with `mask` over its data and the format that names it. */
function masked(symbol: Draft, mask: number): Grid {
  const copy: Draft = { size: symbol.size, dark: symbol.dark.map((row) => [...row]), fixed: symbol.fixed.map((row) => [...row]) };
  const flips = MASKS[mask];
  copy.dark.forEach((row, r) => row.forEach((dark, c) => {
    if (!copy.fixed[r][c] && flips(r, c)) row[c] = !dark;
  }));
  format(copy, mask);
  return copy.dark;
}

/** How much the standard charges for what a mask leaves (ISO/IEC 18004:2015, 7.8.3). */
function penalty(dark: Grid): number {
  const size = dark.length;
  let score = 0;
  const columns = dark.map((_, c) => dark.map((row) => row[c]));
  for (const line of [...dark, ...columns]) score += linePenalty(line);
  for (let r = 0; r + 1 < size; r++) {
    for (let c = 0; c + 1 < size; c++) {
      const colour = dark[r][c];
      if (colour === dark[r][c + 1] && colour === dark[r + 1][c] && colour === dark[r + 1][c + 1]) score += SAME_SQUARE;
    }
  }
  const darkModules = dark.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  const all = size * size;
  // Ten for each step of 5 % by which the dark modules' share strays from half, after the first.
  return score + (Math.ceil(Math.abs(darkModules * 20 - all * 10) / all) - 1) * UNBALANCED;
}

/**
 * Along one row or column: runs of five or more modules of one colour, and
 * shapes in a finder's proportions, dark 1 : light 1 : dark 3 : light 1 :
 * dark 1, with light four times as wide on one side. The light around the
 * symbol counts as light, so a shape at its edge is charged too.
 */
function linePenalty(line: readonly boolean[]): number {
  let score = 0;
  // The runs of one colour, light first and last: the quiet zone's light begins and ends the line.
  const runs: number[] = [0];
  let colour = false;
  for (const dark of line) {
    if (dark !== colour) {
      runs.push(0);
      colour = dark;
    }
    runs[runs.length - 1]++;
  }
  if (colour) runs.push(0);
  for (const run of runs) if (run >= 5) score += SAME_IN_LINE + run - 5;
  runs[0] += line.length;
  runs[runs.length - 1] += line.length;
  // Dark runs are at odd places.
  for (let i = 1; i + 5 < runs.length; i += 2) {
    const n = runs[i];
    if (runs[i + 1] !== n || runs[i + 2] !== 3 * n || runs[i + 3] !== n || runs[i + 4] !== n) continue;
    const before = runs[i - 1];
    const after = runs[i + 5];
    if (before >= 4 * n && after >= n) score += FINDER_LIKE;
    if (after >= 4 * n && before >= n) score += FINDER_LIKE;
  }
  return score;
}

function grid(size: number): Grid {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
}
