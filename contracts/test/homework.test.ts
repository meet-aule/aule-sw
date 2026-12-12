// A photo of the homework as the tutor read it (homework/): the sheet, what a
// screen asks about it and where its reading stands. Every schema must compile
// in strict mode, every example must validate against the schema its name
// gives, and what the contract exists to keep out must be rejected.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv from 'ajv/dist/2020.js';

const Ajv2020 = Ajv.default;

const root = new URL('../homework/', import.meta.url);
const read = <Shape>(path: string): Shape => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

type Item = { label: string; read: string; text?: string; expression?: string; figure?: boolean };
type Sheet = { revision: number; photo: { source: string; width: number; height: number }; title?: string; items: Item[] };
type State = { state: string; revision?: number; reason?: string; sheet?: Sheet };
type Variants = { oneOf: { properties: Record<string, { const?: string; enum?: string[] }> }[] };
type SheetSchema = {
  properties: { title: { maxLength: number }; items: { maxItems: number } };
  $defs: { read_item: { properties: { text: { maxLength: number } } } };
};

const schema = (name: string) => read<Record<string, unknown>>(`${name}.v1.schema.json`);
const ajv = new Ajv2020({ allErrors: true, strict: true });
// The state refers to the sheet by its file's name, so the sheet is known first.
const validate = {
  sheet: ajv.compile(schema('sheet')),
  request: ajv.compile(schema('request')),
  state: ajv.compile(schema('state')),
};
const sheetSchema = read<SheetSchema>('sheet.v1.schema.json');
type Kind = keyof typeof validate;

const examples = readdirSync(new URL('examples/', root)).sort();
const kindOf = (file: string) => file.split('.')[0] as Kind;
const example = <Shape>(file: string) => read<Shape>(`examples/${file}`);
const constants = (schema: Variants, field: string) =>
  schema.oneOf.map((variant) => variant.properties[field]?.const).filter((value) => value !== undefined);

const sheet = example<Sheet>('sheet.fractions.json');
const readItem: Item = { label: '1', read: 'clear', text: '1/2 + 1/4 =' };
const withItems = (items: unknown[]) => ({ ...sheet, items });

test('every homework example validates against the schema its name gives', () => {
  assert.ok(examples.length > 0);
  for (const file of examples) {
    const kind = kindOf(file);
    assert.ok(kind in validate, `${file} names no schema`);
    assert.ok(validate[kind](example(file)), `${file}: ${JSON.stringify(validate[kind].errors)}`);
  }
});

test('every action a screen can ask for and every state it can be told has an example', () => {
  const actions = examples.filter((file) => kindOf(file) === 'request').map((file) => example<{ action: string }>(file).action);
  const states = examples.filter((file) => kindOf(file) === 'state').map((file) => example<State>(file).state);
  assert.deepEqual([...new Set(actions)].sort(), constants(read<Variants>('request.v1.schema.json'), 'action').sort());
  assert.deepEqual([...new Set(states)].sort(), constants(read<Variants>('state.v1.schema.json'), 'state').sort());
});

test('the examples show a clear item, an unsure one, an illegible one, a computation and a figure', () => {
  const items = examples.filter((file) => kindOf(file) === 'sheet').flatMap((file) => example<Sheet>(file).items);
  for (const mark of ['clear', 'unsure', 'illegible']) assert.ok(items.some((item) => item.read === mark), mark);
  assert.ok(items.some((item) => item.expression !== undefined));
  assert.ok(items.some((item) => item.figure === true));
  assert.ok(items.some((item) => item.read !== 'illegible' && item.expression === undefined), 'an exercise that is not a computation');
});

test('a sheet in a state is the reading the state names', () => {
  for (const file of examples.filter((name) => kindOf(name) === 'state')) {
    const state = example<State>(file);
    if (state.sheet) assert.equal(state.sheet.revision, state.revision, file);
  }
});

test('what could not be read has no text, and what was read has some', () => {
  assert.ok(validate.sheet(withItems([{ label: '4', read: 'illegible' }])));
  assert.ok(validate.sheet(withItems([{ label: '4', read: 'illegible', figure: true }])));
  for (const item of [
    { label: '4', read: 'illegible', text: '3/4 + 1/8 =' },
    { label: '4', read: 'illegible', text: '' },
    { label: '4', read: 'illegible', expression: '3/4 + 1/8' },
    { label: '1', read: 'clear' },
    { label: '1', read: 'clear', text: '' },
    { label: '1', read: 'clear', text: '   ' },
    { label: '1', read: 'unsure' },
    { label: '1', read: 'guessed', text: '1/2 + 1/4 =' },
    { read: 'clear', text: '1/2 + 1/4 =' },
  ]) assert.equal(validate.sheet(withItems([item])), false, JSON.stringify(item));
});

test('a sheet carries text and nothing a screen could run or draw as markup', () => {
  // Markup in a text is still text: the contract has no field that says how to draw it.
  assert.ok(validate.sheet(withItems([{ ...readItem, text: '<b>1/2</b> + 1/4 =' }])));
  for (const item of [
    { ...readItem, html: '<b>1/2</b>' },
    { ...readItem, markdown: '**1/2**' },
    { ...readItem, answer: '3/4' },
    { ...readItem, confidence: 0.9 },
    { ...readItem, text: 'uno\ndos' },
    { ...readItem, text: 'uno\u0000dos' },
    { ...readItem, text: 'uno\u007fdos' },
    { ...readItem, text: 'x'.repeat(241) },
    { ...readItem, text: ['1/2 + 1/4 ='] },
    { ...readItem, expression: 'x'.repeat(61) },
    { ...readItem, expression: '' },
    { ...readItem, figure: 'yes' },
    { ...readItem, label: '' },
    { ...readItem, label: '1.' },
    { ...readItem, label: '1234' },
    { ...readItem, label: 1 },
  ]) assert.equal(validate.sheet(withItems([item])), false, JSON.stringify(item));
  assert.equal(validate.sheet({ ...sheet, html: '<p></p>' }), false);
  assert.equal(validate.sheet({ ...sheet, title: 'x'.repeat(81) }), false);
  assert.equal(validate.sheet({ ...sheet, title: 'Tarea\nde hoy' }), false);
  assert.equal(validate.sheet({ ...sheet, title: '' }), false);
});

test('a sheet has one to twelve items, a reading number and the photo it came from', () => {
  assert.ok(validate.sheet(withItems(Array.from({ length: 12 }, (_, i) => ({ ...readItem, label: String(i + 1) })))));
  assert.equal(validate.sheet(withItems(Array.from({ length: 13 }, (_, i) => ({ ...readItem, label: String(i + 1) })))), false);
  assert.equal(validate.sheet(withItems([])), false);
  for (const revision of [0, 100, 1.5, '1']) assert.equal(validate.sheet({ ...sheet, revision }), false, String(revision));
  for (const photo of [
    { source: 'scanner', width: 768, height: 1024 },
    { source: 'phone', width: 1025, height: 1024 },
    { source: 'phone', width: 0, height: 1024 },
    { source: 'phone', width: '768', height: '1024' },
    { source: 'phone', width: 768 },
    { source: 'phone', width: 768, height: 1024, url: 'https://example.com/tarea.jpg' },
    { source: 'phone', width: 768, height: 1024, name: 'tarea.jpg' },
  ]) assert.equal(validate.sheet({ ...sheet, photo }), false, JSON.stringify(photo));
  const { photo: _photo, ...withoutPhoto } = sheet;
  assert.equal(validate.sheet(withoutPhoto), false);
});

// The platform keeps at most this many characters of a turn (apps/platform/src/sessions.rs,
// MAX_TURN_CHARS). An approved sheet enters the conversation as one turn of the student's.
const TURN_CHARS = 4000;

test('the largest sheet fits one turn of the conversation, with room for its numbering', () => {
  const items = sheetSchema.properties.items.maxItems;
  const largest = sheetSchema.properties.title.maxLength + items * sheetSchema.$defs.read_item.properties.text.maxLength;
  // A label, its punctuation and a line break for each item, and a line that says what it is.
  assert.ok(largest + items * 8 + 200 <= TURN_CHARS, String(largest));
});

test('a request names a photo or a reading, and never carries words of the homework', () => {
  const stream = '0c9a61f2-7f0e-4c53-9f0d-2a6f6f1f3b10';
  for (const request of [
    {},
    { action: 'read' },
    { action: 'read', stream },
    { action: 'read', stream, source: 'scanner' },
    { action: 'read', stream: '', source: 'file' },
    { action: 'read', stream: 'x'.repeat(65), source: 'file' },
    { action: 'read', stream: '../photo', source: 'file' },
    { action: 'read', stream, source: 'file', revision: 1 },
    { action: 'approve' },
    { action: 'approve', revision: 0 },
    { action: 'approve', revision: '1' },
    { action: 'approve', revision: 1, sheet },
    { action: 'approve', revision: 1, text: '1/2 + 1/4 = 3/4' },
    { action: 'approve', revision: 1, items: sheet.items },
    { action: 'retake' },
    { action: 'retake', revision: 1, stream },
    { action: 'sync', revision: 1 },
    { action: 'edit', revision: 1 },
  ]) assert.equal(validate.request(request), false, JSON.stringify(request));
});

test('a state is one of the known ones, with what it needs and nothing else', () => {
  for (const state of [
    {},
    { state: 'done' },
    { state: 'none', revision: 1 },
    { state: 'reading' },
    { state: 'reading', revision: 1, sheet },
    { state: 'proposed', revision: 1 },
    { state: 'proposed', revision: 1, sheet: { ...sheet, items: [] } },
    { state: 'proposed', revision: 1, sheet, html: '<p></p>' },
    { state: 'approved' },
    { state: 'discarded' },
    { state: 'discarded', revision: 1, sheet },
    { state: 'failed' },
    { state: 'failed', reason: 'because' },
    { state: 'failed', reason: 'unreadable', detail: 'la letra es pequeña' },
    { state: 'failed', reason: 'declined', categories: ['violence'] },
    { state: 'failed', reason: 'unreadable', sheet },
  ]) assert.equal(validate.state(state), false, JSON.stringify(state));
});
