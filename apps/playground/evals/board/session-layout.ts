// The session screen at a phone's, a tablet's and a small laptop's size, with no server: the
// page's own files, a stand-in room (stand-in-room.ts) and fixed answers for the routes it
// calls. It puts the page in a session with a drawing on the board, a question card with its
// answer and explanation boxes, six lines of conversation, an answered choice and a superseded
// one; measures what a child can see and reach; and saves a picture of each size.
//
//   AULE_EVAL_BROWSER=<chromium> node session-layout.ts [--out <folder>] [--state card|face|drawing|camera]
//     [--words] [--open] [--returning] [--team] [--also] [--only <size>] [--webkit] [--public <folder>]
//
// --state: what the session shows. `card` (the default) is the engine's exercise with its
// drawing; `face` and `drawing` are a session with no exercise, Aule's face or a drawing on the
// board; `camera` is the exercise while the student aims the camera (opened from the board's
// tools). --words: the exercise has no drawing, so the board over its card is empty. --open: an open microphone, with its switch
// in place of the talk button. --returning: not a first run (no A16 lines, no coach). --team:
// «Modo tinta» on. --also: the sizes around the required ones too, --only <size>: one size by
// its name. --webkit: in Playwright's WebKit (AULE_EVAL_BROWSER is then not used). --public:
// another copy of public/, to compare with. Exits 1 when a required size fails a check.
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Visual } from '../../web/src/board-types.ts';
import { chromium, webkit, type Route, type Page, type Browser } from 'playwright-core';

const flag = (name: string) => process.argv.includes(name);
const option = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const out = option('--out');
const state = option('--state') ?? 'card';
if (!['card', 'face', 'drawing', 'camera'].includes(state)) throw Error('--state is card, face, drawing or camera');
const exercise = state === 'card' || state === 'camera';
const playground = fileURLToPath(new URL('../../', import.meta.url));
const pub = option('--public') ?? join(playground, 'public');
const packageDir = (name: string) => dirname(createRequire(join(playground, 'package.json')).resolve(`${name}/package.json`));
const ORIGIN = 'http://localhost';
const BASE = `${ORIGIN}/session/`;

// What the server serves from a package (src/server.ts); every other file is public/'s own.
const FROM_PACKAGES: Record<string, string> = {
  'wobnimo.js': join(packageDir('wobnimo'), 'dist', 'wobnimo.js'),
  'fonts/sans.woff2': join(packageDir('@fontsource-variable/inter'), 'files', 'inter-latin-wght-normal.woff2'),
  'fonts/sans-italic.woff2': join(packageDir('@fontsource-variable/inter'), 'files', 'inter-latin-wght-italic.woff2'),
  'fonts/serif.woff2': join(packageDir('@fontsource-variable/source-serif-4'), 'files', 'source-serif-4-latin-wght-normal.woff2'),
  'fonts/serif-italic.woff2': join(packageDir('@fontsource-variable/source-serif-4'), 'files', 'source-serif-4-latin-wght-italic.woff2'),
};
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };

const STATEMENT = 'Mira el círculo. ¿Qué fracción del círculo está pintada? Luego explica qué significa cada número de tu fracción.';
const STEP = {
  route: [{ name: 'Tamizaje', detail: '5 preguntas', state: 'current' }],
  card: {
    title: 'Tamizaje · Pregunta 1 de 5',
    statement: STATEMENT,
    asks_answer: true,
    asks_explanation: true,
    ...(flag('--words') ? {} : { visual: { kind: 'fraction_circle', fractions: [{ numerator: 3, denominator: 8, labelled: false }] } }),
  },
};
// What the stage shows once the scenario is played.
const shows = state === 'camera' ? 'camera' : state === 'face' || (state === 'card' && flag('--words')) ? 'face' : 'drawing';
const account = () => ({
  signed_in: true,
  team: flag('--team'),
  students: [{ id: 'synthetic', name: 'Prueba', language: 'es' }],
  // A trial that has not started is a first run: A16's lines and the talk button's coach.
  ...(flag('--returning') ? {} : { plan: { plan: 'trial' } }),
});
const SESSION = { session_id: '00000000-0000-4000-8000-000000000001', serverUrl: 'wss://stand-in.invalid', token: 'stand-in', engine: exercise, expiresInSeconds: 1200 };
const DRAWING: Visual = { kind: 'fraction_circle', title: 'Tres octavos', fractions: [{ numerator: 3, denominator: 8, labelled: false }] };

async function serve(route: Route) {
  const url = new URL(route.request().url());
  // What the browser makes for itself (a blob, a data address) is its own; nothing else leaves the machine.
  if (url.protocol !== 'http:') return url.protocol === 'https:' ? route.abort() : route.continue();
  if (url.origin !== ORIGIN) return route.abort();
  const path = url.pathname.replace(/^\/session\//, '');
  if (path.startsWith('api/')) {
    const answers: Record<string, unknown> = { 'api/account': account(), 'api/session': SESSION, 'api/step': STEP };
    // Only an engine's session has steps; any other is told so, as the server does.
    if (path === 'api/step' && !exercise) return route.fulfill({ status: 409, json: { error: 'not_engine' } });
    return route.fulfill({ json: answers[path] ?? { available: false } });
  }
  // The session's own address (D41) is the page too.
  const name = path === '' || /^[0-9a-f-]{36}$/.test(path) ? 'index.html' : path;
  try {
    // The server normally supplies this module. No guides are needed for a synthetic session.
    if (name === 'teaching-content.js') return route.fulfill({ body: 'export default [];', contentType: TYPES.js });
    const body = name === 'session-client.js' || name === 'livekit-client.js'
      ? stripTypeScriptTypes(await readFile(new URL('./stand-in-room.ts', import.meta.url), 'utf8'))
      : await readFile(FROM_PACKAGES[name] ?? join(pub, name));
    return route.fulfill({ body, contentType: TYPES[name.split('.').pop()!] ?? 'application/octet-stream' });
  } catch {
    return route.fulfill({ status: 404, body: '' });
  }
}

// What a student can see and reach, read in the page. Lengths are CSS pixels.
function measure() {
  const $ = (id: string) => document.getElementById(id)!;
  const view = { width: innerWidth, height: innerHeight };
  const box = (element: Element) => element.getBoundingClientRect();
  const shown = (element: Element | null): element is Element => element !== null && element.checkVisibility({ checkVisibilityCSS: true }) && box(element).height > 0;
  const fixed = (element: Element) => shown(element) && getComputedStyle(element).position === 'fixed';
  // What is fixed over the bottom of the page: the talk button, its coach and the shelf under them.
  const shelf = getComputedStyle(document.querySelector('.screen[data-screen="session"]')!, '::after');
  const floor = Math.min(
    view.height,
    ...[$('talk'), $('talk-coach')].filter(fixed).map((element) => box(element).top),
    shelf.position === 'fixed' && shelf.content !== 'none' ? view.height - parseFloat(shelf.height) + 16 : view.height,
  );
  /** The part of `element` that is drawn: its box, cut by every box that clips it. */
  const drawn = (element: Element) => {
    let { top, bottom, left, right } = box(element);
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowY === 'visible' && style.overflowX === 'visible') continue;
      const clip = box(parent);
      [top, bottom, left, right] = [Math.max(top, clip.top), Math.min(bottom, clip.bottom), Math.max(left, clip.left), Math.min(right, clip.right)];
    }
    return { top, bottom, left, right };
  };
  /** The part of `element` in sight: what is drawn of it, above the talk button and its shelf. */
  const inSight = (element: Element) => {
    const { top, bottom, left, right } = drawn(element);
    return {
      height: Math.max(0, Math.round(Math.min(bottom, floor) - Math.max(top, 0))),
      width: Math.max(0, Math.round(right - left)),
    };
  };
  const whole = (element: Element) => shown(element) && inSight(element).height >= Math.round(box(element).height) - 1;
  /** Whether a press on `element` reaches it: nothing lies over its middle or its corners. */
  const pressable = (element: Element) => {
    const { left, right, top, bottom } = box(element);
    const points = [[(left + right) / 2, (top + bottom) / 2], [left + 6, top + 6], [right - 6, bottom - 6]];
    return points.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (hit === element || element.contains(hit));
    });
  };
  const scrollers = () => [document.scrollingElement!, ...document.querySelectorAll('.screen[data-screen="session"] *')]
    .filter((element) => element.scrollHeight > element.clientHeight + 1 && (element === document.scrollingElement || /auto|scroll/.test(getComputedStyle(element).overflowY)));
  /** Brings `element` into sight as a Tab would, and says what had to scroll, how far, and in a box how tall. */
  const reach = (element: Element) => {
    // Every box, not only those made to scroll: a box that clips can be scrolled by this too.
    const before = [document.scrollingElement!, ...document.querySelectorAll('.screen[data-screen="session"] *')].map((scroller) => [scroller, scroller.scrollTop] as const);
    element.scrollIntoView({ block: 'nearest' });
    const moved = before
      .filter(([scroller, top]) => scroller.scrollTop !== top)
      .map(([scroller, top]) => ({
        box: scroller === document.scrollingElement ? 'document' : scroller.id || scroller.className,
        by: Math.round(scroller.scrollTop - top),
        room: scroller === document.scrollingElement ? Math.round(floor) : scroller.clientHeight,
      }));
    const result = { whole: whole(element), pressable: pressable(element), moved };
    for (const [scroller, top] of before) if (scroller.scrollTop !== top) scroller.scrollTop = top;
    return result;
  };
  const rect = (element: Element) => {
    const { left, top, width, height } = box(element);
    return { x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) };
  };
  const overlap = (a: Element, b: Element) => {
    if (!shown(a) || !shown(b)) return 0;
    const [p, q] = [drawn(a), drawn(b)];
    const width = Math.min(p.right, q.right) - Math.max(p.left, q.left);
    const height = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
    return width > 0 && height > 0 ? Math.round(width * height) : 0;
  };

  // A fixed control must work in place. A control in the flow is reached like the typing box.
  const talk = $('talk');
  const card = $('card');
  const face = document.querySelector('#tutor .mascot');
  const tutorLines = [...document.querySelectorAll('#transcript li[data-who="tutor"]')];
  const latest = tutorLines.at(-1);
  const stage = $('stage');
  // What a child taps on the board: the parts of its drawing, from the first to the last.
  const parts = [...document.querySelectorAll('#board-drawing svg [data-part]')].filter(shown).map(box);
  const drawing = parts.length
    ? { width: Math.round(Math.max(...parts.map((part) => part.right)) - Math.min(...parts.map((part) => part.left))),
        height: Math.round(Math.max(...parts.map((part) => part.bottom)) - Math.min(...parts.map((part) => part.top))) }
    : null;
  // The scale at which the board's 800 × 480 is drawn (PHONE_SCALE, web/src/visuals/design.ts).
  const svg = document.querySelector<SVGSVGElement>('#board-drawing svg');
  const scale = svg && shown(svg)
    ? Math.round(Math.min(box(svg).width / svg.viewBox.baseVal.width, box(svg).height / svg.viewBox.baseVal.height) * 1000) / 1000
    : null;
  const choiceButtons = [...document.querySelectorAll<HTMLButtonElement>('#transcript .choice-option')];
  const pressTargets = [$('answer-text'), $('explanation-text'), $('answer-send'), $('typed'), $('type-send'), $('cam'), $('cam-send'), $('cam-cancel'), $('tools-tab')].filter(shown);
  // The talk button and its coach lie over nothing a child presses, wherever the page is scrolled to.
  const covered = [];
  for (const target of pressTargets) {
    const reached = reach(target);
    if (!reached.pressable || !reached.whole) covered.push({ id: target.id, ...reached });
  }

  return {
    view,
    document: { height: document.scrollingElement!.scrollHeight, scrolls: document.scrollingElement!.scrollHeight > view.height + 1 },
    // What scrolls as a page inside the session, its room and how much of it is out of sight.
    pages: scrollers().filter((scroller) => scroller.id !== 'transcript' && scroller !== document.scrollingElement)
      .map((scroller) => ({ box: scroller.id || scroller.className, room: scroller.clientHeight, more: scroller.scrollHeight - scroller.clientHeight })),
    card: shown(card)
      ? {
          height: Math.round(box(card).height),
          inSight: inSight(card).height,
          clippedInside: Math.max(0, card.scrollHeight - card.clientHeight),
          statement: { height: Math.round(box($('card-statement')).height), inSight: inSight($('card-statement')).height, reach: reach($('card-statement')) },
          answer: reach($('answer-text')),
          explanation: reach($('explanation-text')),
          send: reach($('answer-send')),
        }
      : null,
    conversation: {
      height: Math.round(box($('transcript')).height),
      inSight: inSight($('transcript')).height,
      latest: latest ? { height: Math.round(box(latest).height), inSight: inSight(latest).height, reach: reach(latest) } : null,
    },
    talk: shown(talk) ? {
      ...rect(talk),
      ...(fixed(talk) ? { fixed: true as const, pressable: pressable(talk) } : { fixed: false as const, ...reach(talk) }),
    } : null,
    typed: { ...rect($('typed')), ...reach($('typed')) },
    covered,
    overlaps: {
      talkOverTyping: overlap($('talk'), $('type')),
      coachOverTyping: overlap($('talk-coach'), $('type')),
      talkOverCoach: overlap($('talk'), $('talk-coach')),
      conversationOverTyping: overlap($('transcript'), $('type')),
    },
    // The board's tab is the way to «Salir», which is how a session is left (FIGMA.md D58); «Terminar» shows nowhere.
    bar: {
      tab: { ...rect($('tools-tab')), whole: whole($('tools-tab')), pressable: pressable($('tools-tab')) },
      end: shown($('end')),
      clock: { ...rect($('clock')), whole: whole($('clock')) },
    },
    board: { shows: stage.dataset.shows, stage: rect(stage), inSight: inSight(stage).height, drawing, scale, face: shown(face) ? Math.round(box(face).height) : null },
    camera: shown($('cam-send')) ? { send: reach($('cam-send')), cancel: reach($('cam-cancel')) } : null,
    choices: {
      buttons: choiceButtons.length,
      canBePressed: choiceButtons.filter((button) => !button.disabled).length,
      // By role and name, as a test or a screen reader's list of buttons finds them.
      namedSi: [...document.querySelectorAll('#transcript button')].filter((button) => button.textContent.trim() === 'Sí' && !button.closest('[aria-hidden="true"], [inert]')).length,
    },
  };
}

/** The board's tab and the clock after the page has gone to its end. */
function atTheEnd() {
  for (const scroller of [document.scrollingElement!, ...document.querySelectorAll('.screen[data-screen="session"] *')]) {
    if (scroller.scrollHeight > scroller.clientHeight + 1) scroller.scrollTop = scroller.scrollHeight;
  }
  const tab = document.getElementById('tools-tab')!.getBoundingClientRect();
  const clock = document.getElementById('clock')!.getBoundingClientRect();
  return { tabInSight: tab.top >= 0 && tab.bottom <= innerHeight, clockInSight: clock.top >= 0 && clock.bottom <= innerHeight };
}

/**
 * The conversation follows its newest words until the student goes up in it, and comes back
 * with its link. Driven with a wheel over the list; null where the browser has none to drive
 * (Playwright's mobile WebKit).
 */
async function follows(page: Page) {
  const short = () => page.evaluate(() => {
    const list = document.getElementById('transcript')!;
    return Math.round(list.scrollHeight - list.scrollTop - list.clientHeight);
  });
  const atFirst = await short();
  try {
    await page.locator('#transcript').hover();
    await page.mouse.wheel(0, -150);
  } catch {
    return null;
  }
  await page.waitForTimeout(300);
  const wentUp = await short();
  const linkShows = await page.locator('#chat-latest').isVisible();
  // Words that arrive while the student reads something earlier do not take the list away.
  await page.evaluate(() => window.standIn.says('Tómate tu tiempo.'));
  await page.waitForTimeout(300);
  const stayed = (await short()) >= wentUp;
  await page.locator('#chat-latest').click();
  await page.waitForTimeout(300);
  return { atFirst, wentUp, linkShows, stayed, back: await short() };
}

type Measurement = ReturnType<typeof measure>;
type Reach = NonNullable<Measurement['card']>['answer'];

/** What must hold at a required size; each failure is a sentence. */
function failures(m: Measurement, end: ReturnType<typeof atTheEnd>, following: Awaited<ReturnType<typeof follows>>) {
  const said: string[] = [];
  // Reached whole, under nothing, and never by scrolling a strip; `near`, within one scroll of the page.
  const far = (reached: Reach, what: string, near = false) => {
    if (!reached.whole) said.push(`${what} cannot be brought into sight`);
    if (!reached.pressable) said.push(`${what} is under something else`);
    for (const step of reached.moved) {
      if (step.room < m.view.height * 0.4) said.push(`${what} is inside a box ${step.room} px tall that scrolls (${step.box})`);
      if (near && Math.abs(step.by) > step.room) said.push(`${what} is more than one scroll away (${step.by} px in ${step.room})`);
    }
  };
  if (state === 'camera' && m.camera) {
    far(m.camera.send, '«Listo»', true);
    if (m.camera.send.moved.length) said.push('«Listo» is not in sight as the camera opens');
    if (m.board.inSight < m.board.stage.height) said.push(`the camera shows ${m.board.inSight} of its ${m.board.stage.height} px with «Listo» in sight`);
  }
  if (state === 'card') {
    if (!m.card) said.push('the card is not shown');
    else {
      if (m.card.clippedInside > 0) said.push(`the card hides ${m.card.clippedInside} px of itself in its own box`);
      far(m.card.statement.reach, 'the question', true);
      far(m.card.answer, 'the answer box', true);
      far(m.card.send, '«Responder»', true);
    }
  }
  if (!m.conversation.latest) said.push('no line of Aule in the conversation');
  else {
    far(m.conversation.latest.reach, "Aule's latest line");
    if (m.conversation.height < Math.min(m.conversation.latest.height, 120)) said.push(`the conversation is ${m.conversation.height} px tall`);
  }
  if (m.talk?.fixed) {
    if (!m.talk.pressable) said.push('the talk button is under something else');
  } else if (m.talk) far(m.talk, 'the talk button');
  far(m.typed, 'the typing box');
  for (const [name, area] of Object.entries(m.overlaps)) if (area > 0) said.push(`${name}: ${area} px² overlap`);
  for (const one of m.covered) said.push(`#${one.id} cannot be pressed once scrolled to`);
  if (!m.bar.tab.whole || !m.bar.tab.pressable) said.push("the board's tab, the way to «Salir», is not in sight");
  if (m.bar.end) said.push('«Terminar» shows, which only «Salir» should press');
  if (!m.bar.clock.whole) said.push('the clock is not in sight');
  if (!end.tabInSight || !end.clockInSight) said.push("the board's tab or the clock leave when the page scrolls");
  if (following) {
    if (following.atFirst > 2) said.push(`the conversation is ${following.atFirst} px short of its newest words`);
    if (following.wentUp < 48 || !following.linkShows) said.push('the conversation does not stop following when the student goes up in it');
    else if (!following.stayed) said.push('new words take the conversation away from what the student is reading');
    if (following.back > 2) said.push('«Ir al último mensaje» does not bring the newest words back');
  }
  // Aule's face is in its card at every size: 52 px where room is short, never less.
  if (m.board.face !== null && m.board.face < 52) said.push(`Aule's face is ${m.board.face} px`);
  // On a phone a drawing is never under the size its smallest words count on.
  if (m.view.width < 560 && m.board.scale !== null && m.board.scale < 0.396) said.push(`the board is drawn at ${m.board.scale} of its size`);
  if (m.board.shows !== shows) said.push(`the stage shows ${m.board.shows}`);
  else if (shows === 'face') {
    // An empty board: nothing to measure on it.
  } else if (shows === 'camera') {
    if (m.board.stage.height < 180) said.push(`the camera's stage is ${m.board.stage.height} px tall`);
  } else if (!m.board.drawing) said.push('the board shows no drawing');
  else if (Math.min(m.board.drawing.width, m.board.drawing.height) < 100) said.push(`the drawing is ${m.board.drawing.width} × ${m.board.drawing.height} px`);
  return said;
}

type Size = { name: string; width: number; height: number; phone?: boolean; required?: boolean };
const SIZES: Size[] = [
  { name: '360x740', width: 360, height: 740, phone: true, required: true },
  { name: '360x660-toolbar', width: 360, height: 660, phone: true, required: true },
  { name: '390x844', width: 390, height: 844, phone: true, required: true },
  { name: '390x764-toolbar', width: 390, height: 764, phone: true, required: true },
  { name: '768x1024', width: 768, height: 1024, phone: true, required: true },
  { name: '1024x768', width: 1024, height: 768, required: true },
  { name: '1366x768', width: 1366, height: 768, required: true },
  { name: '320x568', width: 320, height: 568, phone: true },
  { name: '844x390-on-its-side', width: 844, height: 390, phone: true },
  { name: '800x480-device', width: 800, height: 480 },
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

async function session(browser: Browser, size: Size) {
  let step = 'opening';
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.phone ? 2 : 1,
    hasTouch: Boolean(size.phone),
    isMobile: Boolean(size.phone),
    locale: 'es-PE',
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => console.error(`${size.name}: ${error.message}`));
    // A microphone that hears nothing, in place of the device's: A05 checks it and the session publishes it.
    await page.addInitScript(() => {
      Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: async () => new AudioContext().createMediaStreamDestination().stream });
    });
    await page.route('**/*', serve);
    step = 'the home';
    // Every module has run by `load`: A05 is then ready to ask for the microphone when it shows.
    await page.goto(BASE, { waitUntil: 'load' });
    // With the page's own fonts in: a line that wraps again later would move what is measured.
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.student-go').first().click();
    step = 'A05';
    await page.locator('#join:enabled').waitFor();
    // A05 ignores taps for 1.2 s after it shows (D20), and the microphone has to be given.
    await page.waitForFunction(() => document.getElementById('lobby-mic')?.getAttribute('aria-pressed') === 'true');
    await page.waitForTimeout(1300);
    await page.locator('#join').click();
    step = 'joining';
    await page.waitForFunction(() => document.documentElement.dataset.screen === 'session' && window.standIn);
    await page.evaluate((turns) => window.standIn.tutorJoins({ 'aule.turns': turns }), flag('--open') ? '' : 'manual');
    await page.locator(flag('--open') ? '#mic-group:not([hidden])' : '#talk:not([hidden])').waitFor();
    // A student's screen ignores taps for a moment after it shows (D20).
    await page.waitForTimeout(500);
    step = 'the conversation';
    // Six lines: Aule's question with one answer to tap, the tap, two lines of Aule's, a question
    // with answers that is answered by typing instead (so its buttons are superseded), and the
    // exercise's statement, which brings its card and its drawing.
    await page.evaluate(() => window.standIn.says('¡Hola, Prueba! Soy Aule. ¿Empezamos?'));
    await page.evaluate(() => window.standIn.offers({ options: ['Sí'] }));
    await page.locator('#transcript .choice-option').first().click();
    await page.locator('#transcript li[data-who="you"]').first().waitFor();
    await page.evaluate(() => window.standIn.says('Para ayudarte a resolver tu tarea de la mejor forma, vamos a hacer algunos ejercicios de calentamiento: son 5 preguntas, de la más fácil a la más difícil. En cada una dime tu respuesta y cómo lo pensaste.'));
    await page.evaluate(() => window.standIn.says('Aquí no hay pistas y equivocarse está bien: quiero ver cómo piensas. ¿Tienes tu cuaderno a la mano?'));
    await page.evaluate(() => window.standIn.offers({ options: ['Sí', 'No'] }));
    await page.locator('#typed').fill('sí, aquí está');
    await page.locator('#typed').press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#transcript li[data-who="you"]').length === 2);
    if (exercise) {
      step = 'the card';
      await page.evaluate((statement) => window.standIn.says(statement), STATEMENT);
      await page.locator('#card:not([hidden])').waitFor();
      await page.waitForFunction((drawn) => document.getElementById('stage')!.dataset.shows === (drawn ? 'drawing' : 'face'), !flag('--words'));
    } else {
      step = 'the stage';
      if (state === 'drawing') await page.evaluate((drawing) => window.standIn.shows(drawing), DRAWING);
      await page.evaluate(() => window.standIn.says('Tres de las ocho partes están pintadas: eso es tres octavos. ¿Cuál de los dos números dice en cuántas partes se cortó el círculo?'));
      await page.waitForFunction((shows) => document.getElementById('stage')!.dataset.shows === shows, state);
    }
    // «Modo tinta» and the camera are among the board's tools, which the tab opens (D55).
    if (flag('--team')) {
      await page.locator('#tools-tab').click();
      await page.locator('#device').click();
      await page.locator('#tools-tab').click();
    }
    if (state === 'camera') {
      step = 'the camera';
      await page.locator('#tools-tab').click();
      await page.locator('#tools [data-tool="camera"]').click();
      await page.locator('#cam-send:not([hidden])').waitFor();
    }
    // The keyboard's place goes back to the page, as after a tap elsewhere. The page is where the
    // session left it: at its top with a new exercise, at «Listo» with the camera.
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await page.waitForTimeout(600);
    const lines = await page.locator('#transcript li:not(.choices)').count();
    if (lines !== 6) throw Error(`expected six lines of conversation, found ${lines}`);
    const measured = await page.evaluate(measure);
    // Three pictures: where the session left the page, at «Responder», and at the page's end.
    const shot = (name: string) => (out ? page.screenshot({ path: join(out, `${size.name}-${name}.png`) }) : null);
    await shot('1-top');
    if (state === 'card') {
      await page.locator('#answer-send').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await shot('2-answer');
    }
    const end = await page.evaluate(atTheEnd);
    await page.waitForTimeout(200);
    await shot('3-end');
    const following = await follows(page);
    return { size: size.name, required: Boolean(size.required), ...measured, end, following, failures: failures(measured, end, following) };
  } catch (error) {
    throw Error(`at ${step}: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]}`);
  } finally {
    await context.close();
  }
}

const browser = flag('--webkit')
  ? await webkit.launch()
  : await chromium.launch({ executablePath: process.env.AULE_EVAL_BROWSER, args: ['--autoplay-policy=no-user-gesture-required'] });
const results = [];
try {
  if (out) await mkdir(out, { recursive: true });
  const only = option('--only');
  for (const size of SIZES.filter((one) => (only ? one.name === only : one.required || flag('--also')))) {
    try {
      results.push(await session(browser, size));
    } catch (error) {
      results.push({ size: size.name, required: Boolean(size.required), failures: [`the session could not be shown: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]}`] });
    }
  }
} finally {
  // The browser this script started, by its own handle.
  await browser.close();
}

const moved = (reached: Reach) => (reached.moved.length ? reached.moved.map((step) => `${step.by} px of ${step.box} (${step.room})`).join(' + ') : 'in sight');
for (const r of results) {
  if (!('view' in r)) {
    console.log(`\n${r.size}\n  ${r.failures.join('\n  ')}`);
    continue;
  }
  const pages = r.pages.map((one) => `${one.box} scrolls ${one.more} px in ${one.room}`).join(', ') || 'nothing scrolls but the conversation';
  console.log(`\n${r.size}  ${pages}${r.document.scrolls ? `; the document scrolls, ${r.document.height} px` : ''}`);
  if (r.card) {
    console.log(`  card          ${r.card.inSight} of ${r.card.height} px in sight, ${r.card.clippedInside} px hidden in its own box; question ${r.card.statement.inSight} of ${r.card.statement.height} px, ${moved(r.card.statement.reach)}`);
    console.log(`  answer box    ${moved(r.card.answer)};  «Responder» ${moved(r.card.send)}`);
  }
  console.log(`  conversation  ${r.conversation.inSight} of ${r.conversation.height} px in sight; Aule's latest line ${r.conversation.latest?.inSight} of ${r.conversation.latest?.height} px, ${r.conversation.latest ? moved(r.conversation.latest.reach) : ''}`);
  console.log(`  talk          ${r.talk ? `${r.talk.width} × ${r.talk.height} at y ${r.talk.y}${r.talk.fixed ? ', fixed' : ''}, pressable: ${r.talk.pressable}` : 'none'};  typing box ${moved(r.typed)}, pressable: ${r.typed.pressable}`);
  console.log(`  overlaps      ${Object.entries(r.overlaps).filter(([, area]) => area).map(([name, area]) => `${name} ${area} px²`).join(', ') || 'none'};  covered once reached: ${r.covered.map((one) => one.id).join(', ') || 'none'}`);
  console.log(`  way out       the board's tab whole: ${r.bar.tab.whole}, clock whole: ${r.bar.clock.whole}; at the page's end: ${r.end.tabInSight && r.end.clockInSight}`);
  console.log(`  stage         ${r.board.shows}, ${r.board.stage.width} × ${r.board.stage.height} (${r.board.inSight} px in sight)${r.board.drawing ? `, drawing ${r.board.drawing.width} × ${r.board.drawing.height}` : ''}${r.board.scale ? `, board at ${r.board.scale} of 800 × 480` : ''}${r.board.face ? `, face ${r.board.face} px` : ''}`);
  console.log(`  choices       ${r.choices.buttons} button(s) left in the conversation, ${r.choices.canBePressed} can be pressed, ${r.choices.namedSi} found as «Sí»`);
  console.log(`  following     ${r.following ? `a wheel turned up leaves it ${r.following.wentUp} px from its end, the link shows: ${r.following.linkShows}, new words leave it there: ${r.following.stayed}, the link brings it back: ${r.following.back <= 2}` : 'not driven in this browser'}`);
  console.log(r.failures.length ? `  FAILS${r.required ? '' : ' (not required)'}: ${r.failures.join('; ')}` : '  ok');
}
if (out) await writeFile(join(out, 'session-layout.json'), JSON.stringify(results, null, 2) + '\n');
if (results.some((r) => r.required && r.failures.length)) process.exitCode = 1;
