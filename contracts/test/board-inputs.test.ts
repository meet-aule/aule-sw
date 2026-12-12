// The drawings a student types an answer into (numeric_input, expression,
// matrix, and a table's ? cells): each takes only its own fields, its answers
// are written as content writes numbers, and the expression cases that every
// checker runs are well formed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv from 'ajv/dist/2020.js';

const Ajv2020 = Ajv.default;
const root = new URL('../', import.meta.url);
const read = <Shape>(path: string): Shape => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(read('visuals/visual.v1.schema.json'));

const number = { kind: 'numeric_input', lines: ['1/2 + 1/4'], respond: { mode: 'typed' }, answer: { answers: [{ value: '3/4' }] } };
const expression = { kind: 'expression', lines: ['(x + 1)(x + 2)'], respond: { mode: 'typed' }, answer: { forms: [{ value: 'x^2 + 3x + 2' }] } };
const matrix = { kind: 'matrix', matrixBoardSize: [2, 2], respond: { mode: 'cells' }, answer: { cells: [['1', '0'], ['0', '1']] } };
const table = { kind: 'table', headers: ['a', 'b'], cells: [['1', '?']], respond: { mode: 'cells' }, answer: { blanks: ['2'] } };

test('each drawing to type into validates with its own answer', () => {
  for (const visual of [number, expression, matrix, table, { ...table, respond: { mode: 'rows' } }]) {
    assert.ok(validate(visual), `${JSON.stringify(visual)}: ${JSON.stringify(validate.errors)}`);
  }
  // Drawn alone, they are a question to answer by voice.
  for (const visual of [{ kind: 'numeric_input', lines: ['2 + 2'] }, { kind: 'expression', lines: ['2x + x'], prefix: 'y =' }, { kind: 'matrix', matrixBoardSize: [1, 3] }]) {
    assert.ok(validate(visual), JSON.stringify(validate.errors));
  }
});

test('a field of one drawing to type into is refused on another, and its answer on another mode', () => {
  for (const bad of [
    { kind: 'fraction_bars', fractions: [{ numerator: 1, denominator: 2 }], size: 'small' },
    { kind: 'exercise', lines: ['2 + 2'], prefix: '=' },
    { kind: 'table', headers: ['a'], cells: [['?']], labelText: 'a' },
    { ...number, times: true },
    { ...number, extraKeys: ['x'] },
    { ...expression, coefficient: true },
    { ...matrix, size: 'small' },
    { ...matrix, labelText: 'la suma' },
    { kind: 'matrix' },
    { kind: 'numeric_input' },
    { kind: 'expression', prefix: 'y =' },
    { ...matrix, matrixBoardSize: [7, 2] },
    { ...number, respond: { mode: 'cells' } },
    { ...number, answer: { forms: [{ value: 'x' }] } },
    { ...expression, answer: { answers: [{ value: '1' }] } },
    { ...matrix, answer: { blanks: ['1'] } },
    { ...table, answer: { cells: [['2']] } },
    { ...table, respond: { mode: 'typed' } },
    { ...number, respond: { mode: 'typed', snapDivisions: 2 } },
    { ...number, answer: { answers: [] } },
    { ...expression, extraKeys: ['xy'] },
    { ...expression, buttonSets: ['trig'] },
  ]) assert.equal(validate(bad), false, JSON.stringify(bad));
});

test('an answer is a number as content writes it, exact', () => {
  const answer = (value: string) => validate({ ...number, answer: { answers: [{ value }] } });
  for (const value of ['8', '-2.5', '3/4', '-7/4', '1 1/2', '0.125']) assert.ok(answer(value), value);
  for (const value of ['2,5', '1/3.0', '½', 'tres', '1e3', ' 3', '3/', '', '0.1234567']) assert.equal(answer(value), false, value);
  assert.ok(validate({ ...number, answer: { answers: [{ value: '2.45', maxError: '0.15', strict: true, answerForms: ['decimal'] }] } }));
  assert.equal(validate({ ...number, answer: { answers: [{ value: '1', status: 'almost' }] } }), false);
  assert.equal(validate({ ...matrix, answer: { cells: [['1', 'uno']] } }), false);
  assert.equal(validate({ ...table, answer: { blanks: ['?'] } }), false);
});

type ExpressionCases = {
  verdicts: string[];
  reasons: string[];
  cases: { id: string; forms: { value: string; considered?: string }[]; keys: string[]; typed: string; verdict: string; reason?: string; comma?: boolean }[];
};

test('the expression cases are well formed and their ids are unique', () => {
  const corpus = read<ExpressionCases>('math-answers/expressions.json');
  const ids = corpus.cases.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const item of corpus.cases) {
    assert.match(item.id, /^(perseus|kas|school|peru)-[a-z-]+$/);
    assert.ok(corpus.verdicts.includes(item.verdict), item.id);
    if (item.reason !== undefined) assert.ok(corpus.reasons.includes(item.reason), item.id);
    assert.ok(item.forms.length > 0, item.id);
    for (const key of item.keys) assert.match(key, /^[a-z]$/, item.id);
    assert.ok(item.forms.some((form) => (form.considered ?? 'correct') === 'correct'), `${item.id}: no correct form`);
  }
});
