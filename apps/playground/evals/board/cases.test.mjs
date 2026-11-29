import assert from 'node:assert/strict';
import test from 'node:test';
import {cases, matches} from './cases.mjs';

test('the requested expression must be visible as a whole line', () => {
  const turn = cases[0].turns[0];
  assert.ok(matches([{text:turn.code.replaceAll("'", '"')}], turn));
  assert.ok(!matches([{text:'Python'}, {text:"print('igual')"}], turn));
  assert.ok(!matches([{text:turn.code.replace('>', '>=')}], turn));
  assert.ok(!matches([{text:turn.code.replace('if', 'i f')}], turn));
  assert.ok(!matches([{text:turn.code.replace('igual', 'i gual')}], turn));
});
test('a corrected board needs a visibly indented body below the header in the same SVG', () => {
  const [wrong, corrected] = cases[2].turns;
  const header = {text:'if True:', x:10, y:0, group:1, charWidth:8};
  const body = {text:'print(7)', x:10, y:20, group:1};
  assert.ok(matches([header,body], wrong));
  assert.ok(!matches([header,body], corrected));
  assert.ok(matches([header,{...body,x:42}], corrected));
  assert.ok(!matches([header,{...body,x:42,y:-20}], corrected));
  assert.ok(!matches([header,{...body,x:42,group:2}], corrected));
});
