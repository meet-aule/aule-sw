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

test('a case that names a thing says which drawings stand for it, and only Spanish cases go to the browser', async () => {
  const {boardImageCases, spanishBoardImageCases} = await import('./board-image.ts');
  const named = boardImageCases.filter(c => c.stands);
  assert.ok(named.length >= 6 && named.some(c => c.language === 'en'));
  for (const c of named) assert.ok(c.stands?.length && c.turns.length, c.id);
  assert.ok(spanishBoardImageCases.length > 0);
  assert.deepEqual(spanishBoardImageCases, boardImageCases.filter(c => c.language !== 'en'));
});

test('a turn that keeps the board follows one that drew it, and the English cases stay out of the browser', async () => {
  const {boardImageCases, spanishBoardImageCases} = await import('./board-image.ts');
  assert.equal(new Set(boardImageCases.map(c => c.id)).size, boardImageCases.length);
  const keeping = boardImageCases.filter(c => c.turns.some(turn => turn.keeps));
  assert.ok(keeping.length >= 4);
  for (const c of boardImageCases) assert.ok(!c.turns[0].keeps, c.id);
  const english = boardImageCases.find(c => c.id === 'count-change-en');
  assert.ok(english && english.language === 'en' && !spanishBoardImageCases.includes(english));
});

test('the synthetic screen renders both a complete fraction and the next confirmed step', async () => {
  const {screen} = await import('./board-screen.ts');
  const page = screen('es');
  const {view} = JSON.parse(await page.rpc(JSON.stringify({read:true})));
  const pizza = {kind:'fraction_circle', title:'¿Qué fracción es?', fractions:[{numerator:1, denominator:4, labelled:false}]};
  const shown = JSON.parse(await page.rpc(JSON.stringify({expect:view.revision, replace:pizza})));
  assert.equal(shown.applied, true);
  assert.deepEqual(shown.view.scene, {kind:'circles', rows:[[1,4]]});
  assert.equal(page.drawing().kind, 'fraction_circle');
  assert.ok(page.drawing().markup.includes(pizza.title));
  const scene = {kind:'circles', rows:[[1,4],[2,4]]};
  const next = JSON.parse(await page.rpc(JSON.stringify({expect:shown.view.revision, scene, keepPoint:true})));
  assert.equal(next.applied, true);
  assert.deepEqual(next.view.scene, scene);
  assert.equal(page.drawing().kind, 'fraction_circle');
  const stale = JSON.parse(await page.rpc(JSON.stringify({expect:view.revision, replace:pizza})));
  assert.equal(stale.applied, false);
  assert.deepEqual(stale.view.scene, scene);
});

// Regression: #592, the stand-in screen drew every tap target in ink, so a fraction with one
// part shaded reached the judge all black.
test('the picture of an interactive drawing keeps its tap targets unpainted, as the page does', async () => {
  const {screen, boardRules, boardPage} = await import('./board-screen.ts');
  assert.match(boardRules, /\.board-hit\s*\{[^}]*fill:\s*transparent/);
  assert.match(boardRules, /\.board-outline,\s*\.board-trace\s*\{[^}]*fill:\s*none/);
  const page = screen('es');
  const {view} = JSON.parse(await page.rpc(JSON.stringify({read:true})));
  const half = {kind:'fraction_circle', fractions:[{numerator:1, denominator:2, labelled:false}]};
  await page.rpc(JSON.stringify({expect:view.revision, replace:half}));
  const html = boardPage(page.drawing().markup);
  // Every class the drawing gives a target has a rule on the page that holds its picture.
  const classes = new Set([...page.drawing().markup.matchAll(/class="(board-[a-z]+)"/g)].map(([, name]) => name));
  assert.ok(classes.has('board-hit') && classes.has('board-trace'));
  for (const name of classes) if (name !== 'board-paper') assert.ok(boardRules.includes('.' + name), name);
  assert.ok(html.includes('<div id="board" class="board">') && html.startsWith('<style>'));
});

test('known pairs set one line over a drawing that stands for its thing and over one that does not', async () => {
  const {boardImagePairs} = await import('./board-image.ts');
  assert.equal(new Set(boardImagePairs.map(pair => pair.id)).size, boardImagePairs.length);
  for (const verdict of ['consistent', 'mismatch']) {
    for (const language of [undefined, 'en']) {
      assert.ok(boardImagePairs.some(pair => pair.verdict === verdict && pair.language === language));
    }
  }
  for (const match of boardImagePairs.filter(pair => pair.verdict === 'consistent')) {
    const other = boardImagePairs.find(pair => pair.id === match.id + '-over-another');
    assert.ok(other && other.line === match.line && other.verdict === 'mismatch', match.id);
    assert.notDeepEqual(other.visual, match.visual);
  }
});
