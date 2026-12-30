// The board gallery: every case of gallery-cases.ts drawn by the page's own
// renderer (web/src/visuals.ts) three ways, as a child sees it on a phone, on a
// laptop, and as the device's e-ink panel shows it (its four greys). The look
// is the page's: its built stylesheet (public/style.css, so run `vite build`
// first) and its four-greys filter from public/index.html, with the Source Serif 4 the
// page ships. Nothing leaves the machine and no model is called.
//
//   node gallery.ts [--out <file.html>] [--public <folder>] [--kind <kind>]
//
// --public draws with another build's stylesheet, for a before and after;
// --kind keeps one kind. gallery-shot.ts takes a picture of each kind.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { renderVisual } from '../../web/src/visuals.ts';
import { CASES } from './gallery-cases.ts';

const option = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const playground = fileURLToPath(new URL('../../', import.meta.url));
const out = option('--out') ?? join(tmpdir(), 'aule-board-gallery.html');
const pub = option('--public') ?? join(playground, 'public');
const only = option('--kind');

const serif = join(dirname(createRequire(join(playground, 'package.json')).resolve('@fontsource-variable/source-serif-4/package.json')), 'files', 'source-serif-4-latin-wght-normal.woff2');

let style;
let page;
try {
  style = readFileSync(join(pub, 'style.css'), 'utf8');
  page = readFileSync(join(pub, 'index.html'), 'utf8');
} catch {
  throw Error(`no built page in ${pub}: run \`pnpm --filter @aule/playground build\` first`);
}
const filter = page.match(/<filter id="four-greys"[\s\S]*?<\/filter>/)?.[0];
if (!filter) throw Error('public/index.html has no four-greys filter');

// As a child sees it: the width the board's drawing gets on a 360 × 740 phone
// (evals/board/session-layout.ts measured 0.396 of 800 × 480), a laptop's
// 800 px, and the device's panel at half its size.
const SIZES = [
  { name: 'teléfono 360', width: Math.round(800 * 0.396), device: false },
  { name: 'portátil', width: 800, device: false },
  { name: 'aparato (½)', width: 400, device: true },
];

const esc = (value: unknown) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const kinds = [...new Set(CASES.map((c) => c.kind))].filter((kind) => !only || kind === only);
const sections = kinds.map((kind) => {
  const rows = CASES.filter((c) => c.kind === kind).map(({ name, visual, language }) => {
    let svg;
    try {
      svg = renderVisual(visual, undefined, language ?? 'es');
    } catch (error) {
      svg = `<p class="gallery-error">${esc(error instanceof Error ? error.message : error)}</p>`;
    }
    const figures = SIZES.map(({ width, device }) =>
      `<figure class="board${device ? ' device' : ''}" style="width:${width}px">${svg}</figure>`).join('');
    return `<div class="gallery-row"><h3>${esc(name)}${language ? ` (${language})` : ''}</h3>${figures}</div>`;
  });
  return `<section id="${kind}" class="gallery-kind"><h2>${kind}</h2>${rows.join('')}</section>`;
});

// The page's stylesheet first, then only what lays the gallery out.
writeFileSync(out, `<!doctype html>
<html lang="es" data-screen="session"><head><meta charset="utf-8"><title>Board gallery</title>
<style>${style}</style>
<style>
@font-face { font-family: "Source Serif 4"; font-weight: 200 900; src: url("${pathToFileURL(serif).href}") format("woff2"); }
body { margin: 0; padding: 16px; display: block; height: auto; overflow: visible; font: 14px var(--serif); }
.gallery-kind { padding: 8px 0 24px; }
.gallery-kind h2 { font-size: 20px; margin: 0 0 8px; }
.gallery-row { display: flex; align-items: flex-start; gap: 16px; margin-bottom: 16px; }
.gallery-row h3 { flex: none; width: 120px; margin: 0; font-size: 13px; }
.gallery-row .board { flex: none; aspect-ratio: 800 / 480; border: 1px dashed var(--line); }
.gallery-error { color: #b00020; font-weight: 700; padding: 12px; }
</style></head><body>
<svg width="0" height="0" aria-hidden="true" focusable="false" style="position: absolute">${filter}</svg>
${sections.join('\n')}
</body></html>
`);
console.log(JSON.stringify({ out, kinds: kinds.length, cases: CASES.filter((c) => kinds.includes(c.kind)).length }));
