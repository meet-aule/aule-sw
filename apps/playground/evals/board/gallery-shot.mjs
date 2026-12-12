// A picture of each kind of the board gallery (gallery.mjs), one PNG per kind.
//
//   AULE_EVAL_BROWSER=<chromium> node gallery-shot.mjs <gallery.html> <folder>
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { chromium } from 'playwright-core';

const [gallery, folder] = process.argv.slice(2);
if (!gallery || !folder) throw Error('usage: node gallery-shot.mjs <gallery.html> <folder>');
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.AULE_EVAL_BROWSER });
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1000 }, deviceScaleFactor: 1, colorScheme: 'light' });
  await page.goto(pathToFileURL(resolve(gallery)).href);
  await page.evaluate(() => document.fonts.ready);
  const kinds = await page.$$eval('section.gallery-kind', (sections) => sections.map((section) => section.id));
  for (const kind of kinds) await page.locator(`section#${kind}`).screenshot({ path: resolve(folder, `${kind}.png`) });
  console.log(JSON.stringify({ folder, pictures: kinds.length }));
} finally {
  await browser.close();
}
