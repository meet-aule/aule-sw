// Offline positive and negative controls for the browser-side evaluator.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { cases, matches } from './cases.ts';
import { readTurn } from './observe.ts';

const browser = await chromium.launch({executablePath: process.env.AULE_EVAL_BROWSER});
try {
  const page = await browser.newPage();
  const [wrong, corrected] = cases[2].turns;
  await page.setContent(`
    <ul id="transcript"><li data-who="tutor">Earlier reply</li><li data-who="you">test</li></ul>
    <div id="board"><svg width="300" height="100" font-family="monospace">
      <text x="10" y="25">if True:</text><text x="10" y="50">    print(7)</text>
    </svg></div>
  `);
  const inspect = () => page.evaluate(readTurn, 'test');
  const initial = await inspect();
  assert.equal(initial.reply, false);
  assert.equal(matches(initial.lines, wrong), true);
  assert.equal(matches(initial.lines, corrected), false);
  await page.evaluate(() => {
    document.querySelector<SVGTextElement>('text:last-child')!.style.whiteSpace = 'pre';
    const row = document.createElement('li');
    row.dataset.who = 'tutor';
    row.textContent = 'Current reply';
    document.querySelector('ul')!.append(row);
  });
  const changed = await inspect();
  assert.equal(changed.reply, true);
  assert.equal(changed.answer, 'Current reply');
  assert.equal(matches(changed.lines, corrected), true);
  await page.locator('#board').evaluate(el => el.insertAdjacentHTML('beforeend',
    '<div id="board-drawing"><button class="choice-option">First</button><button class="choice-option" hidden>Second</button></div>'));
  assert.deepEqual((await inspect()).options, ['First']);
  await page.locator('#board').evaluate(el => { el.setAttribute('hidden', ''); });
  assert.deepEqual((await inspect()).lines, []);
  assert.deepEqual((await inspect()).options, []);
  console.log('Browser controls passed');
} finally {
  await browser.close();
}
