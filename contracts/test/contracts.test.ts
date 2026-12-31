// Every schema must compile, every event type must have an example, and every
// example must validate against the envelope and its event schema.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import formats from 'ajv-formats';

const Ajv2020 = Ajv.default;
const addFormats = formats.default;

const root = new URL('../', import.meta.url);
const read = <Shape>(path: string): Shape => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const schema = (path: string) => read<Record<string, unknown>>(path);

type MathCases = {
  forms: string[];
  verdicts: string[];
  notations: string[];
  cases: { id: string; form: string; said: string; verdict: string; answer: string; notation?: string; known?: Record<string, string> }[];
};

test('each Deepgram country maps to one regional speech locale', () => {
  const regions = read<Record<string, string[]>>('speech/deepgram-regions.json');
  const assigned = new Set();
  for (const [locale, countries] of Object.entries(regions)) {
    assert.match(locale, /^[a-z]{2}-(?:[A-Z]{2}|[0-9]{3})$/);
    assert.ok(Array.isArray(countries), locale);
    for (const country of countries) {
      assert.match(country, /^[A-Z]{2}$/);
      assert.ok(!assigned.has(country), `duplicate country ${country}`);
      assigned.add(country);
    }
  }
});

test('a family can be given only a speech recognition provider the agent can hear through', () => {
  const hearings = read<{ providers: string[]; family_choices: string[] }>('speech/hearings.json');
  assert.deepEqual(Object.keys(hearings), ['providers', 'family_choices']);
  for (const names of Object.values(hearings)) {
    assert.ok(Array.isArray(names) && names.length > 0);
    assert.equal(new Set(names).size, names.length, 'each provider is named once');
    for (const name of names) assert.match(name, /^[a-z][a-z0-9]{1,23}$/);
  }
  for (const choice of hearings.family_choices) assert.ok(hearings.providers.includes(choice), choice);
});

test('every surface a session runs on says yes or no to the same capabilities, and the web is one', () => {
  const contract = read<{ surfaces: Record<string, Record<string, unknown>> }>('session/surfaces.json');
  assert.deepEqual(Object.keys(contract), ['surfaces']);
  // A dispatch that names no surface is the web's.
  assert.ok('web' in contract.surfaces);
  const capabilities = Object.keys(contract.surfaces.web).sort();
  assert.ok(capabilities.length > 0);
  for (const [surface, can] of Object.entries(contract.surfaces)) {
    assert.match(surface, /^[a-z]{2,16}$/);
    // Whoever reads a capability finds it on every surface.
    assert.deepEqual(Object.keys(can).sort(), capabilities, surface);
    for (const [capability, value] of Object.entries(can)) {
      assert.match(capability, /^[a-z][a-z_]{1,23}$/);
      assert.equal(typeof value, 'boolean', `${surface}: ${capability}`);
    }
  }
});

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validateEnvelope = ajv.compile(schema('envelope.schema.json'));

test('every math answer case names a known form, verdict and checker, once', () => {
  const corpus = read<MathCases>('math-answers/cases.json');
  const ids = new Set();
  for (const item of corpus.cases) {
    assert.match(item.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(item.id), `duplicate case ${item.id}`);
    ids.add(item.id);
    assert.match(item.answer, /^-?\d+(?:\/\d+)?$/, item.id);
    assert.ok(corpus.forms.includes(item.form), item.id);
    assert.equal(typeof item.said, 'string', item.id);
    assert.ok(corpus.verdicts.includes(item.verdict), item.id);
    assert.ok(item.notation === undefined || corpus.notations.includes(item.notation), item.id);
    for (const [checker, verdict] of Object.entries(item.known ?? {})) {
      assert.ok(['aule-core', 'math-check', 'platform-es', 'platform-en', 'platform-engine'].includes(checker), `${item.id}: ${checker}`);
      assert.ok(corpus.verdicts.includes(verdict) || verdict === 'unsupported', `${item.id}: ${verdict}`);
      assert.notEqual(verdict, item.verdict, `${item.id}: ${checker} already agrees`);
    }
  }
});

test('progressive steps and acknowledged views match the shared lesson examples', () => {
  ajv.addSchema(schema('board/diagram-item.v1.schema.json'));
  ajv.addSchema(schema('board/answer.v1.schema.json'));
  const step = ajv.compile(schema('board/step.v1.schema.json'));
  const view = ajv.compile(schema('board/view.v1.schema.json'));
  const revision = 'bb5afa6e-ce3c-482e-8512-b7e8c79fb60f';
  for (const lesson of Object.values(read<Record<string, { step: unknown; scene: unknown }[]>>('board/lesson.v1.example.json'))) {
    for (const item of lesson) {
      assert.ok(step(item.step), JSON.stringify(step.errors));
      assert.ok(view({ revision, scene: item.scene, point: null }), JSON.stringify(view.errors));
    }
  }
  assert.equal(step({ action: 'mark', part: 'not a part' }), false);
  assert.equal(step({ action: 'add_bar', numerator: 1, denominator: 2, part: 'top' }), false);
  assert.equal(view({ revision, scene: null, point: null, words: 'text' }), false);
});

const types = readdirSync(new URL('events/', root))
  .filter((file) => file.endsWith('.schema.json'))
  .map((file) => file.replace('.schema.json', ''));

test('there is at least one event type', () => {
  assert.ok(types.length > 0);
});

for (const type of types) {
  test(type, () => {
    const eventSchema = schema(`events/${type}.schema.json`);
    assert.equal(eventSchema.title, type, 'schema title must be the event type');
    assert.equal(eventSchema.additionalProperties, false, 'event data must not allow unknown fields');
    const validateData = ajv.compile(eventSchema);

    const example = read<{ type: string; data: Record<string, unknown> }>(`examples/${type}.json`);
    assert.equal(example.type, type);
    assert.ok(validateEnvelope(example), JSON.stringify(validateEnvelope.errors));
    assert.ok(validateData(example.data), JSON.stringify(validateData.errors));

    assert.equal(validateData({ ...example.data, unexpected: true }), false, 'unknown fields must be rejected');
  });
}

test('every example has a schema', () => {
  const examples = readdirSync(new URL('examples/', root)).map((file) => file.replace('.json', ''));
  assert.deepEqual(examples.sort(), [...types].sort());
});

// What the tutor shows on a screen: one schema, an example per kind (<kind>.json)
// and one per variant of a kind (<kind>.<variant>.json).
const visual = read<{ properties: { kind: { enum: string[] } } }>('visuals/visual.v1.schema.json');
const validateVisual = new Ajv2020({ allErrors: true, strict: false }).compile(visual);
const visualExamples = readdirSync(new URL('visuals/examples/', root)).map((file) => file.replace(/\.json$/, ''));

test('every kind of visual has an example, and every example validates as its kind', () => {
  assert.deepEqual(visualExamples.filter((name) => !name.includes('.')).sort(), [...visual.properties.kind.enum].sort());
  for (const name of visualExamples) {
    const example = read<{ kind: string }>(`visuals/examples/${name}.json`);
    assert.equal(example.kind, name.split('.')[0]);
    assert.ok(validateVisual(example), `${name}: ${JSON.stringify(validateVisual.errors)}`);
  }
});

test('a visual without what its kind needs, or with unknown fields, is rejected', () => {
  assert.equal(validateVisual({ kind: 'fraction_bars' }), false);
  assert.equal(validateVisual({ kind: 'dot_array', rows: 3 }), false);
  assert.equal(validateVisual({ kind: 'dot_array', rows: 3, columns: 40 }), false);
  assert.equal(validateVisual({ kind: 'exercise', lines: ['2 + 2 = ?'], html: '<b>x</b>' }), false);
  assert.equal(validateVisual({ kind: 'hologram' }), false);
  // A number line's label style is for a number line, and one of four.
  assert.equal(validateVisual({ kind: 'number_line', from: 0, to: 1, step: 0.25, labelStyle: 'fraction' }), false);
  assert.equal(validateVisual({ kind: 'dot_array', rows: 3, columns: 4, labelStyle: 'mixed' }), false);
});

test('method drawings reject ambiguous fields, excessive steps and invalid geometry', () => {
  const bar = { label: '?', value: 4 };
  const compare = { kind: 'bar_model', model: 'comparison', bars: [bar, bar], relationLabel: '?' };
  assert.ok(validateVisual(compare));
  for (const visual of [
    { ...compare, bars: [bar, bar, bar] }, { ...compare, bars: [bar, { label: '?', value: 0 }] },
    { ...compare, worked: 1 }, { ...compare, relationLabel: ' ' },
    { kind: 'column_operation', operator: '+', operands: ['2,1', '3'] },
    { kind: 'column_operation', operator: '*', operands: ['2', '3'] },
    { kind: 'long_division', dividend: 36, divisor: 0 }, { kind: 'long_division', dividend: 36, divisor: 2, worked: 5 },
    { kind: 'table', headers: ['x'], cells: [['2']], worked: 1 },
  ]) assert.equal(validateVisual(visual), false, JSON.stringify(visual));
});

test('a bar chart of two series has a value of each for every bar, and one of a single series as before', () => {
  const chart = { kind: 'bar_chart', series: ['A', 'B'], bars: [{ label: 'x', values: [1, 2] }] };
  assert.ok(validateVisual(chart));
  assert.ok(validateVisual({ kind: 'bar_chart', bars: [{ label: 'x', value: 1 }] }));
  for (const visual of [
    { ...chart, series: ['A'] }, { ...chart, series: ['A', 'B', 'C'] }, { ...chart, series: ['A', 'A'] },
    { ...chart, bars: [{ label: 'x', value: 1 }] }, { ...chart, bars: [{ label: 'x', value: 1, values: [1, 2] }] },
    { ...chart, bars: [{ label: 'x', values: [1] }] }, { ...chart, bars: [{ label: 'x', values: [1, 2, 3] }] },
    { ...chart, bars: Array(6).fill(chart.bars[0]) },
    { kind: 'bar_chart', bars: chart.bars }, { kind: 'bar_chart', bars: [{ label: 'x' }] },
    { kind: 'table', headers: ['x'], cells: [['2']], series: ['A', 'B'] },
  ]) assert.equal(validateVisual(visual), false, JSON.stringify(visual));
});

test('a fraction can be drawn with nothing written next to it', () => {
  const fraction = { numerator: 3, denominator: 8 };
  assert.ok(validateVisual({ kind: 'fraction_circle', fractions: [{ ...fraction, labelled: false }] }));
  assert.ok(validateVisual({ kind: 'fraction_bars', fractions: [{ ...fraction, label: '3/8', labelled: true }] }));
  assert.equal(validateVisual({ kind: 'fraction_bars', fractions: [{ ...fraction, labelled: 'no' }] }), false);
});

test('an exercise can offer two to four distinct answers alongside its question', () => {
  const question = { kind: 'exercise', lines: ['How should the class decide?'] };
  const options = ['Hear everyone', 'One person decides'];
  assert.ok(validateVisual(question));
  assert.ok(validateVisual({ ...question, options }));
  for (const invalid of [['Only one'], ['', 'B'], ['A', '  '], ['A', 'A'], ['A', 'B', 'C', 'D', 'E']]) {
    assert.equal(validateVisual({ ...question, options: invalid }), false);
  }
  assert.equal(validateVisual({ ...question, kind: 'code', options }), false);
});

test('the invented maps follow the format of a content package\'s maps', () => {
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(read('content/maps.v1.schema.json'));
  assert.ok(validate(read('content/examples/maps/maps.json')), JSON.stringify(validate.errors));
});

// What the student can tap under the tutor's question: one schema and its examples.
const choices = schema('choices/choices.v1.schema.json');
const validateChoices = new Ajv2020({ allErrors: true, strict: true }).compile(choices);
const choiceExamples = readdirSync(new URL('choices/examples/', root));

test('every example of choices validates, a single tap and several marked', () => {
  assert.ok(choiceExamples.length > 0);
  const examples = choiceExamples.map((file) => read<{ multiple?: boolean; skip?: number }>(`choices/examples/${file}`));
  for (const [i, example] of examples.entries()) {
    assert.ok(validateChoices(example), `${choiceExamples[i]}: ${JSON.stringify(validateChoices.errors)}`);
  }
  assert.ok(examples.some((example) => example.multiple === true), 'an example marks several');
  assert.ok(examples.some((example) => example.multiple !== true), 'an example is answered with one tap');
  assert.ok(examples.some((example) => example.skip !== undefined), 'an example has an option that skips the question');
});

test('the option that skips the question is a place in the options, whatever else they say', () => {
  const four = ['a', 'b', 'c', 'd'];
  // Any place of the options offered, with one tap or with several to mark.
  for (let count = 1; count <= 4; count++) {
    for (let skip = 0; skip < count; skip++) assert.ok(validateChoices({ options: four.slice(0, count), skip }), `${skip} of ${count}`);
    assert.equal(validateChoices({ options: four.slice(0, count), skip: count }), false, `${count} of ${count}`);
  }
  assert.ok(validateChoices({ options: four, multiple: true, skip: 3 }));
  // Not a place: under the first, between two, or said in another way.
  for (const skip of [-1, 0.5, '1', true, null, [1], 'Prefiero otra']) {
    assert.equal(validateChoices({ options: ['Sí', 'No'], skip }), false, JSON.stringify(skip));
  }
  assert.equal(validateChoices({ skip: 0 }), false);
});

test('choices without options, with too many, repeated, blank or with unknown fields are rejected', () => {
  assert.equal(validateChoices({}), false);
  assert.equal(validateChoices({ options: [] }), false);
  assert.equal(validateChoices({ options: ['a', 'b', 'c', 'd', 'e'] }), false);
  assert.equal(validateChoices({ options: ['Sí', 'Sí'] }), false);
  assert.equal(validateChoices({ options: ['Sí', ''] }), false);
  assert.equal(validateChoices({ options: ['Sí', '   '] }), false);
  assert.equal(validateChoices({ options: ['x'.repeat(41)] }), false);
  assert.equal(validateChoices({ options: ['Sí', 'No'], multiple: 'yes' }), false);
  assert.equal(validateChoices({ options: ['Sí', 'No'], html: '<b>Sí</b>' }), false);
  assert.equal(validateChoices({ options: [1, 2] }), false);
});

// A standing notice the tutor says in a first meeting: its words, and nothing else. The examples are invented.
const notice = schema('notice/notice.v1.schema.json');
const validateNotice = new Ajv2020({ allErrors: true, strict: true }).compile(notice);
const noticeExamples = readdirSync(new URL('notice/examples/', root));

test('every example of a notice validates, and a notice is its words alone', () => {
  assert.ok(noticeExamples.length > 0);
  for (const file of noticeExamples) {
    assert.ok(validateNotice(read(`notice/examples/${file}`)), `${file}: ${JSON.stringify(validateNotice.errors)}`);
  }
  assert.equal(validateNotice({}), false);
  assert.equal(validateNotice({ text: '' }), false);
  assert.equal(validateNotice({ text: '   ' }), false);
  assert.equal(validateNotice({ text: 7 }), false);
  assert.equal(validateNotice({ text: 'x'.repeat(1201) }), false);
  assert.ok(validateNotice({ text: 'x'.repeat(1200) }));
  assert.equal(validateNotice({ text: 'Synthetic notice.', html: '<b>Synthetic</b>' }), false);
  assert.equal(validateNotice({ text: 'Synthetic notice.', said: 'tres cuartos' }), false);
});

// The tutor telling a screen that an answer was checked and found right: an id, and `light` for a probe.
const rightAnswer = schema('right-answer/right-answer.v1.schema.json');
const validateRight = new Ajv2020({ allErrors: true, strict: true }).compile(rightAnswer);
const rightExamples = readdirSync(new URL('right-answer/examples/', root));

test('every example of a right answer validates, and it says nothing but its id and whether it is light', () => {
  assert.ok(rightExamples.length > 0);
  for (const file of rightExamples) {
    const example = read<Record<string, unknown>>(`right-answer/examples/${file}`);
    assert.ok(validateRight(example), `${file}: ${JSON.stringify(validateRight.errors)}`);
    assert.ok(['id', 'id,light'].includes(Object.keys(example).join(',')), file);
  }
  assert.deepEqual(rightAnswer.required, ['id']);
  assert.equal(rightAnswer.additionalProperties, false);
});

test('a right answer without an id, with words in it, or said to be wrong is rejected', () => {
  assert.equal(validateRight({}), false);
  assert.equal(validateRight({ id: '' }), false);
  assert.equal(validateRight({ id: 'short' }), false);
  assert.equal(validateRight({ id: 'tres cuartos' }), false, 'an id is never what was said');
  assert.equal(validateRight({ id: 'x'.repeat(65) }), false);
  assert.equal(validateRight({ id: 42 }), false);
  // Only "right" exists: there is no way to send a wrong answer, a verdict or the answer itself.
  assert.equal(validateRight({ id: 'right_4f1c0b9a7d2e', right: false }), false);
  assert.equal(validateRight({ id: 'right_4f1c0b9a7d2e', verdict: 'incorrect' }), false);
  assert.equal(validateRight({ id: 'right_4f1c0b9a7d2e', said: '3/4' }), false);
  // A light mark is only ever true.
  assert.equal(validateRight({ id: 'right_4f1c0b9a7d2e', light: false }), false);
});

// The tutor telling a screen that an answer was checked and is not right yet: an id, and nothing else.
const notYet = schema('not-yet/not-yet.v1.schema.json');
const validateNotYet = new Ajv2020({ allErrors: true, strict: true }).compile(notYet);
const notYetExamples = readdirSync(new URL('not-yet/examples/', root));

test('every example of an answer not right yet validates, and it says nothing but its id', () => {
  assert.ok(notYetExamples.length > 0);
  for (const file of notYetExamples) {
    const example = read<Record<string, unknown>>(`not-yet/examples/${file}`);
    assert.ok(validateNotYet(example), `${file}: ${JSON.stringify(validateNotYet.errors)}`);
    assert.deepEqual(Object.keys(example), ['id'], file);
  }
  assert.deepEqual(notYet.required, ['id']);
  assert.equal(notYet.additionalProperties, false);
  // Its id is read as a right answer's is.
  assert.deepEqual(notYet.properties, { id: (rightAnswer.properties as Record<string, unknown>).id });
});

test('an answer not right yet without an id, with words, a verdict or how wrong it was is rejected', () => {
  assert.equal(validateNotYet({}), false);
  assert.equal(validateNotYet({ id: '' }), false);
  assert.equal(validateNotYet({ id: 'short' }), false);
  assert.equal(validateNotYet({ id: 'tres cuartos' }), false, 'an id is never what was said');
  assert.equal(validateNotYet({ id: 'x'.repeat(65) }), false);
  assert.equal(validateNotYet({ id: 42 }), false);
  for (const more of [{ said: '5/8' }, { answer: '7/8' }, { verdict: 'incorrect' }, { light: true }, { tries: 2 }]) {
    assert.equal(validateNotYet({ id: 'not_yet_61507f4b8e3a', ...more }), false, JSON.stringify(more));
  }
});

// A photo the student chose: its size as the byte stream's attributes, and nothing else.
const photo = schema('photo/photo.v1.schema.json');
const validatePhoto = new Ajv2020({ allErrors: true, strict: true }).compile(photo);

test('every example of a photo validates, and a size beyond 1024 or of another kind is rejected', () => {
  const examples = readdirSync(new URL('photo/examples/', root));
  assert.ok(examples.length > 0);
  for (const file of examples) assert.ok(validatePhoto(read(`photo/examples/${file}`)), file);
  assert.equal(validatePhoto({ width: '1024', height: '1024' }), true);
  for (const bad of [{ width: '0', height: '10' }, { width: '10' }, { width: 10, height: 10 }, { width: '10', height: '10', name: 'tarea.jpg' }]) {
    assert.equal(validatePhoto(bad), false, JSON.stringify(bad));
  }
});

// The device routes: what the firmware sends the platform and what it gets back.
const deviceAjv = new Ajv2020({ allErrors: true, strict: true });
addFormats(deviceAjv);
const device = Object.fromEntries(
  ['check-in.response', 'activate.request', 'session.request', 'session.response'].map((name) => [
    name,
    deviceAjv.compile(schema(`device/${name}.v1.schema.json`)),
  ]),
);
const deviceExamples = readdirSync(new URL('device/examples/', root));

test('every device example validates against the schema its name gives', () => {
  for (const name of Object.keys(device)) {
    assert.ok(deviceExamples.some((file) => file.startsWith(name.split('.')[0])), name);
  }
  for (const file of deviceExamples) {
    const name = file.startsWith('check-in.') ? 'check-in.response' : file.replace('.json', '');
    const validate = device[name];
    assert.ok(validate, file);
    assert.ok(validate(read(`device/examples/${file}`)), `${file}: ${JSON.stringify(validate.errors)}`);
  }
});

test('the device examples are signed as the platform checks them, with the test key 00 01 .. 1f', async () => {
  const { createHmac } = await import('node:crypto');
  const key = Buffer.from([...Array(32).keys()]);
  const sign = (message: string) => createHmac('sha256', key).update(message, 'utf8').digest('hex');
  const activate = read<{ hmac: string; challenge: string }>('device/examples/activate.request.json');
  assert.equal(activate.hmac, sign(activate.challenge));
  const session = read<{ hmac: string; serial_number: string; timestamp: number }>('device/examples/session.request.json');
  assert.equal(session.hmac, sign(`session:${session.serial_number}:${session.timestamp}`));
});

test('a check-in never sends a clock offset, MQTT, a saved token or a plain-text bridge', () => {
  const checkIn = device['check-in.response'];
  const linked = read<{ websocket: { url: string } }>('device/examples/check-in.linked.json');
  assert.equal(checkIn({ server_time: { timestamp: 1, timezone_offset: -300 } }), false);
  assert.equal(checkIn({ ...linked, mqtt: { endpoint: 'mqtt.example.org:8883' } }), false);
  assert.equal(checkIn({ ...linked, websocket: { ...linked.websocket, token: 'eyJ.x.y' } }), false);
  assert.equal(checkIn({ ...linked, websocket: { ...linked.websocket, url: 'ws://bridge.example.org/v1/' } }), false);
  assert.equal(checkIn({ ...linked, websocket: { ...linked.websocket, version: 2 } }), false);
});

test('a device request without its signature, with a timestamp as text or a bad serial is rejected', () => {
  const session = read<{ hmac: string; serial_number: string; timestamp: number }>('device/examples/session.request.json');
  assert.equal(device['session.request']({ ...session, hmac: undefined }), false);
  assert.equal(device['session.request']({ ...session, timestamp: String(session.timestamp) }), false);
  assert.equal(device['session.request']({ ...session, hmac: 'zz'.repeat(32) }), false);
  const activate = read<{ hmac: string; challenge: string }>('device/examples/activate.request.json');
  assert.equal(device['activate.request']({ ...activate, serial_number: 'a b' }), false);
  assert.equal(device['activate.request']({ ...activate, algorithm: 'md5' }), false);
  assert.equal(device['session.response']({ ...read('device/examples/session.response.json'), token: 'x' }), false);
});

// How a student answers on the board: one envelope, a variant of `state` for
// each kind and mode, and for each variant an example drawing with responses.
type AnswerExample = {
  visual: { kind: string; respond: { mode: string }; answer: Record<string, unknown> };
  responses: { revision: string; kind: string; mode: string; state: Record<string, unknown>; submitted: boolean }[];
};
const answerSchema = read<{ oneOf: { $ref: string }[] } & Record<string, unknown>>('board/answer.v1.schema.json');
const validateAnswer = new Ajv2020({ allErrors: true, strict: true }).compile(answerSchema);
const answerVariants = answerSchema.oneOf.map(({ $ref }) => $ref.replace('#/$defs/', ''));
// These answers are Perseus's rubric (answers tried in order, with statuses and
// messages), not a state the child could send; visual.v1 validates them.
const RUBRICS = ['expression.typed', 'numeric_input.typed'];

test('every kind of answer on the board has an example drawing and responses that validate', () => {
  const files = readdirSync(new URL('board/answers/', root)).map((file) => file.replace('.json', ''));
  assert.deepEqual(files.sort(), [...answerVariants].sort());
  for (const name of answerVariants) {
    const [kind, mode] = name.split('.');
    const { visual, responses } = read<AnswerExample>(`board/answers/${name}.json`);
    assert.ok(validateVisual(visual), `${name}: ${JSON.stringify(validateVisual.errors)}`);
    assert.deepEqual([visual.kind, visual.respond.mode], [kind, mode]);
    assert.ok(responses.length > 0, name);
    for (const response of responses) {
      assert.ok(validateAnswer(response), `${name}: ${JSON.stringify(validateAnswer.errors)}`);
      assert.deepEqual([response.kind, response.mode], [kind, mode]);
    }
    // The hidden answer is shaped as the state that is right.
    if (!RUBRICS.includes(name)) assert.ok(validateAnswer({ ...responses[0], state: visual.answer }), `${name}: the answer is no state`);
  }
});

test('an answer of another variant, with unknown fields, no revision or an unknown mode is rejected', () => {
  const { responses: [line] } = read<AnswerExample>('board/answers/number_line.point.json');
  const { responses: [choice] } = read<AnswerExample>('board/answers/exercise.choice.json');
  for (const bad of [
    { ...line, state: { chosen: [1] } },
    { ...choice, state: { value: 1 } },
    { ...choice, state: { chosen: [0, 1] } },
    { ...choice, state: { chosen: [] } },
    { ...choice, state: { chosen: [4] } },
    { ...choice, mode: 'choices', state: { chosen: [1, 1] } },
    { ...line, state: { value: '3/4' } },
    { ...line, state: { value: 0.5, words: 'aquí' } },
    { ...line, said: 'ya lo puse' },
    { ...line, revision: 'r1' },
    { ...line, mode: 'points' },
    { ...line, kind: 'clock' },
    { ...line, submitted: 'yes' },
  ]) assert.equal(validateAnswer(bad), false, JSON.stringify(bad));
  const view = new Ajv2020({ allErrors: true, strict: true })
    .addSchema(schema('board/diagram-item.v1.schema.json'))
    .addSchema(answerSchema)
    .compile(schema('board/view.v1.schema.json'));
  const seen = { revision: line.revision, scene: null, point: null };
  assert.ok(view({ ...seen, answer: line }), JSON.stringify(view.errors));
  assert.ok(view({ ...seen, answer: null }));
  assert.equal(view({ ...seen, answer: { ...line, state: {} } }), false);
});

test('the refresh button asks with the drawing the screen has, and is answered what became of the board', () => {
  const refresh = new Ajv2020({ allErrors: true, strict: true }).compile(schema('board/refresh.v1.schema.json'));
  for (const example of schema('board/refresh.v1.schema.json').examples as unknown[]) assert.ok(refresh(example), JSON.stringify(example));
  for (const bad of [
    {}, { revision: null }, { revision: 'r1' }, { revision: '', said: 'ya' }, { board: 'done' }, { board: '' },
    { revision: '', board: 'sent' },
  ]) assert.equal(refresh(bad), false, JSON.stringify(bad));
});

test('a drawing takes answers only with both respond and answer, each of its own kind', () => {
  const line = { kind: 'number_line', from: 0, to: 1, step: 0.25 };
  const question = { kind: 'exercise', lines: ['¿Cuál es mayor?'], options: ['1/2', '1/3'] };
  assert.ok(validateVisual({ ...line, respond: { mode: 'point' }, answer: { value: 0.5 } }));
  assert.ok(validateVisual({ ...question, respond: { mode: 'choices' }, answer: { chosen: [0, 1] } }));
  for (const bad of [
    { ...line, respond: { mode: 'point' } },
    { ...line, answer: { value: 0.5 } },
    { ...line, respond: { mode: 'choice' }, answer: { value: 0.5 } },
    { ...line, respond: { mode: 'point' }, answer: { chosen: [0] } },
    { ...line, respond: { mode: 'point' }, answer: { value: 0.5, chosen: [0] } },
    { ...line, respond: { mode: 'point', snapDivisions: 0 }, answer: { value: 0.5 } },
    { ...line, respond: { mode: 'point', snapDivisions: 13 }, answer: { value: 0.5 } },
    { ...question, respond: { mode: 'point' }, answer: { chosen: [0] } },
    { ...question, respond: { mode: 'choice', snapDivisions: 2 }, answer: { chosen: [0] } },
    { ...question, respond: { mode: 'choice' }, answer: { chosen: [0, 1] } },
    { ...question, respond: { mode: 'choice' }, answer: { value: 1 } },
    { kind: 'exercise', lines: ['2 + 2'], respond: { mode: 'choice' }, answer: { chosen: [0] } },
    { kind: 'clock', hour: 3, respond: { mode: 'point' }, answer: { value: 3 } },
  ]) assert.equal(validateVisual(bad), false, JSON.stringify(bad));
  // Why each option is right or not, kept by the tutor until the answer is right.
  const answered = { ...question, respond: { mode: 'choice' }, answer: { chosen: [0] } };
  assert.ok(validateVisual({ ...answered, rationales: ['Half is more.', 'A third is less.'] }));
  for (const bad of [
    { ...question, rationales: ['Half is more.', 'A third is less.'] },
    { ...line, respond: { mode: 'point' }, answer: { value: 0.5 }, rationales: ['a', 'b'] },
    { ...answered, rationales: ['Only one.'] },
    { ...answered, rationales: ['Half is more.', ' '] },
    { ...answered, rationales: ['Half is more.', 'x'.repeat(121)] },
  ]) assert.equal(validateVisual(bad), false, JSON.stringify(bad));
});

test('a number line takes an inequality and a tick controller, each only where it belongs', () => {
  const line = { kind: 'number_line', from: 0, to: 2, step: 1 };
  for (const good of [
    { ...line, respond: { mode: 'inequality' }, answer: { value: 0.5, rel: 'le' } },
    { ...line, respond: { mode: 'point', divisionRange: [1, 8], initialX: 1, showTooltips: true }, answer: { value: 0.75 } },
    { ...line, inequality: { value: 1, rel: 'gt' }, labelRange: [0, 1], labelTicks: false },
  ]) assert.ok(validateVisual(good), `${JSON.stringify(good)}: ${JSON.stringify(validateVisual.errors)}`);
  for (const bad of [
    { ...line, respond: { mode: 'inequality' }, answer: { value: 0.5 } },
    { ...line, respond: { mode: 'inequality' }, answer: { value: 0.5, rel: 'eq' } },
    { ...line, respond: { mode: 'point' }, answer: { value: 0.5, rel: 'gt' } },
    { ...line, respond: { mode: 'point', divisionRange: [0, 4] }, answer: { value: 0.5 } },
    { ...line, respond: { mode: 'point', divisionRange: [2, 21] }, answer: { value: 0.5 } },
    { ...line, respond: { mode: 'point', divisionRange: [2] }, answer: { value: 0.5 } },
    { ...line, inequality: { value: 1, rel: 'eq' } },
    { kind: 'exercise', lines: ['1 < 2'], options: ['sí', 'no'], respond: { mode: 'choice', initialX: 1 }, answer: { chosen: [0] } },
    { kind: 'exercise', lines: ['1 < 2'], options: ['sí', 'no'], respond: { mode: 'inequality' }, answer: { chosen: [0] } },
    { kind: 'clock', hour: 3, labelTicks: false },
  ]) assert.equal(validateVisual(bad), false, JSON.stringify(bad));
  const { responses: [drawn] } = read<AnswerExample>('board/answers/number_line.inequality.json');
  for (const bad of [
    { ...drawn, state: { value: 0.75 } },
    { ...drawn, state: { value: 0.75, rel: 'eq' } },
    { ...drawn, state: { value: 0.75, rel: 'gt', divisions: 0 } },
    { ...drawn, state: { value: 0.75, rel: 'gt', divisions: 2.5 } },
    { ...drawn, mode: 'point' },
  ]) assert.equal(validateAnswer(bad), false, JSON.stringify(bad));
});

// Choices on the board (Khan Academy's Perseus radio, dropdown and fill-in-the-blank).
test('an exercise takes gaps or options, and its answer has the shape of its mode', () => {
  const gaps = { kind: 'exercise', lines: ['3 [[1]] 4 y [[2]] + 1 = 3 y [[3]]'], blanks: [{ choices: ['<', '>'] }, { typed: 'number' }, {}], tiles: ['a', 'b'] };
  const question = { kind: 'exercise', lines: ['¿Cuáles?'], options: ['1/2', '2/4', '1/3'] };
  assert.ok(validateVisual({ ...gaps, respond: { mode: 'blanks' }, answer: { filled: ['<', '2', 'a'] } }));
  assert.ok(validateVisual({ ...question, noneOfTheAbove: true, respond: { mode: 'choice' }, answer: { chosen: [3] } }));
  assert.ok(validateVisual({ ...question, respond: { mode: 'choices', choose: 2 }, answer: { chosen: [0, 1] } }));
  assert.ok(validateVisual({
    ...question, noneOfTheAbove: true, rationales: ['Es igual.', 'Es igual.', 'Es menos.', 'Hay dos iguales.'],
    respond: { mode: 'choices', choose: 2 }, answer: { chosen: [0, 1] },
  }));
  for (const bad of [
    { ...gaps, options: ['a', 'b'] },
    { ...gaps, respond: { mode: 'blanks' }, answer: { chosen: [0] } },
    { ...gaps, respond: { mode: 'blanks', choose: 2 }, answer: { filled: ['<', '2', 'a'] } },
    { ...gaps, respond: { mode: 'choice' }, answer: { chosen: [0] } },
    { ...gaps, respond: { mode: 'blanks' }, answer: { filled: ['<', '2', 'x'.repeat(25)] } },
    { ...gaps, blanks: [{ choices: ['<', '<'] }] },
    { ...gaps, blanks: [{ typed: 'fraction' }] },
    { ...gaps, blanks: [{ choices: ['<', '>'], placeholder: 'elige' }] },
    { ...gaps, tiles: ['a'] },
    { kind: 'exercise', lines: ['x'], tiles: ['a', 'b'] },
    { ...question, respond: { mode: 'blanks' }, answer: { filled: ['a'] } },
    { ...question, respond: { mode: 'choice', choose: 2 }, answer: { chosen: [0] } },
    { ...question, respond: { mode: 'choices', choose: 1 }, answer: { chosen: [0] } },
    { ...question, options: ['a', 'b', 'c', 'd'], noneOfTheAbove: true },
    { kind: 'exercise', lines: ['¿Cuál?'], noneOfTheAbove: true },
    { kind: 'exercise', lines: ['¿Cuál?'], rationales: ['a', 'b'] },
    { ...question, rationales: ['a', 'b', 'c'] },
    { ...question, rationales: ['a', '', 'c'], respond: { mode: 'choice' }, answer: { chosen: [0] } },
  ]) assert.equal(validateVisual(bad), false, JSON.stringify(bad));
  const { responses: [filled] } = read<AnswerExample>('board/answers/exercise.blanks.json');
  for (const bad of [
    { ...filled, state: { filled: [] } },
    { ...filled, state: { filled: [1, 2, 3] } },
    { ...filled, state: { filled: ['a'], chosen: [0] } },
    { ...filled, state: { chosen: [0] } },
  ]) assert.equal(validateAnswer(bad), false, JSON.stringify(bad));
});
