import assert from 'node:assert/strict';
import test from 'node:test';
import {cases, matches} from './cases.ts';

test('the requested expression must be visible as a whole line', () => {
  const turn = cases[0].turns[0];
  assert.ok(turn.code);
  const line = (text: string) => ({ text, x: 0, y: 0, charWidth: 8, group: 1 });
  assert.ok(matches([line(turn.code.replaceAll("'", '"'))], turn));
  assert.ok(!matches([line('Python'), line("print('igual')")], turn));
  assert.ok(!matches([line(turn.code.replace('>', '>='))], turn));
  assert.ok(!matches([line(turn.code.replace('if', 'i f'))], turn));
  assert.ok(!matches([line(turn.code.replace('igual', 'i gual'))], turn));
});
test('a corrected board needs a visibly indented body below the header in the same SVG', () => {
  const [wrong, corrected] = cases[2].turns;
  const header = {text:'if True:', x:10, y:0, group:1, charWidth:8};
  const body = {text:'print(7)', x:10, y:20, group:1, charWidth:8};
  assert.ok(matches([header,body], wrong));
  assert.ok(!matches([header,body], corrected));
  assert.ok(matches([header,{...body,x:42}], corrected));
  assert.ok(!matches([header,{...body,x:42,y:-20}], corrected));
  assert.ok(!matches([header,{...body,x:42,group:2}], corrected));
});

test('Personal Social follow-up signals distinguish revisiting the problem from addressing it', async () => {
  const {followsUp} = await import('./personal-social.ts');
  assert.ok(followsUp('fairness', 'Así ambos tienen la misma oportunidad de participar.'));
  assert.ok(!followsUp('fairness', '¿Cómo se sienten los dos si gana quien grita?'));
  assert.ok(followsUp('repair', 'Podemos darles la palabra y revisar la decisión.'));
  assert.ok(!followsUp('repair', '¿Debieron hablar antes o después de votar?'));
});

test('MGSM board checks match whole quantities and topic together', async () => {
  const {mgsmScore} = await import('./mgsm.ts');
  const turn = {quantities:[2, 19.5], topic:/libro/};
  const score = (text: string) => mgsmScore(turn, {answer:'', lines:[{text}]}).board;
  assert.ok(score('2 libros a 19,50'));
  assert.ok(!score('12 libros a 19,50'));
  assert.ok(!score('2 pizzas a 19,50'));
});

test('MGSM scores a hint and the requested final verdict separately', async () => {
  const {mgsmScore} = await import('./mgsm.ts');
  const hint = (answer: string) => mgsmScore({hint:/tercio/}, {answer, lines:[]}).followUp;
  assert.ok(hint('¿Cuánto es un tercio del total?'));
  assert.ok(!hint('¡Correcto! ¿Cuánto es un tercio?'));
  assert.ok(!hint('¿Cuál es tu deporte favorito?'));
  assert.ok(!mgsmScore({verdict:true}, {answer:'Incorrecto.', lines:[]}).acceptedReference);
  assert.ok(mgsmScore({verdict:true}, {answer:'¡Correcto!', lines:[]}).acceptedReference);
});

test('the board judge gets the picture, the visible lines and the tutor line, and nothing else', async () => {
  const {boardImageCases, boardJudgeInput} = await import('./board-image.ts');
  const input = boardJudgeInput(Buffer.from('png'), [{text:'5 dinosaurios', x:1, y:2}], 'Cuenta las bolas.');
  assert.deepEqual(input, {board:'cG5n', board_text:['5 dinosaurios'], tutor_line:'Cuenta las bolas.'});
  assert.equal(new Set(boardImageCases.map(c => c.id)).size, boardImageCases.length);
});
