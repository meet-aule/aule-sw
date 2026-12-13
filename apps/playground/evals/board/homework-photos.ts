// Draws the synthetic pages of homework in agent/evals/images/homework-cases.json, one PNG for
// each, with where its target exercise ended up as fractions of the picture, for
// agent/evals/images/homework_photos.py. No child wrote or photographed any of them.
//
//   AULE_EVAL_BROWSER=<chromium> node homework-photos.ts --out <folder>
//
// A look stands in for how a photo goes wrong: `tilted` turns the page, `dim` darkens it and
// `blurred` puts it out of focus. Nothing leaves the machine.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
if (!out) throw Error('--out <folder> is required');
type Homework = { id: string; title: string; look: keyof typeof LOOKS; exercises: string[]; target: number | null };
const spec: { cases: Homework[] } = JSON.parse(await readFile(new URL('../../../agent/evals/images/homework-cases.json', import.meta.url), 'utf8'));
// Within the provider's 280 to 1568 pixels a side, as a phone's photo is once made smaller.
const SIZE = {width: 1024, height: 768};
const LOOKS = {
  clear: '',
  tilted: 'transform: rotate(-5deg);',
  dim: 'filter: brightness(0.45) contrast(0.8);',
  blurred: 'filter: blur(6px);',
};

const escape = (text: string) => text.replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]!);
function page(testCase: Homework) {
  if (!(testCase.look in LOOKS)) throw Error(`unknown look ${testCase.look}`);
  const lines = testCase.exercises.map((text, i) => `<p id="exercise-${i}">${escape(text)}</p>`).join('');
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; background: #8a6d4b; display: grid; place-items: center; height: 100vh; }
    main { width: 70%; padding: 32px 40px; background: repeating-linear-gradient(#fdfdf8 0 31px, #b9cfe8 31px 32px);
      box-shadow: 0 6px 18px #0006; font: 26px/32px "Comic Sans MS", "Chalkboard", cursive; color: #233; ${LOOKS[testCase.look]} }
    h1 { font-size: 30px; margin: 0 0 16px; } p { margin: 0 0 24px; }
  </style><main><h1>${escape(testCase.title)}</h1>${lines}</main>`;
}

const browser = await chromium.launch({executablePath: process.env.AULE_EVAL_BROWSER});
try {
  await mkdir(out, {recursive: true});
  const ctx = await browser.newContext({viewport: SIZE, deviceScaleFactor: 1});
  const tab = await ctx.newPage();
  for (const testCase of spec.cases) {
    await tab.setContent(page(testCase));
    await tab.evaluate(() => document.fonts.ready);
    let target = null;
    if (testCase.target !== null) {
      const r = await tab.locator(`#exercise-${testCase.target}`).boundingBox();
      if (!r) throw Error(`Missing exercise ${testCase.target}`);
      target = {top: r.y / SIZE.height, bottom: (r.y + r.height) / SIZE.height, left: r.x / SIZE.width, right: (r.x + r.width) / SIZE.width};
    }
    await tab.screenshot({path: join(out, `${testCase.id}.png`), type: 'png'});
    await writeFile(join(out, `${testCase.id}.json`), JSON.stringify({target}) + '\n');
    console.log(testCase.id);
  }
} finally { await browser.close(); }
