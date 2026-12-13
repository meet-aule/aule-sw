import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { readTurn } from './observe.ts';
import { personalSocial, plain, followsUp } from './personal-social.ts';
import { cases, matches, type BoardCase, type Turn } from './cases.ts';
import { mgsmCases, mgsmScore } from './mgsm.ts';
import { spanishBoardImageCases, boardJudgeInput, VERDICTS } from './board-image.ts';

const mgsm = process.argv.includes('--mgsm');
const personal = process.argv.includes('--personal-social');
const boardImage = process.argv.includes('--board-image');
if ([mgsm, personal, boardImage].filter(Boolean).length > 1) throw Error('Choose a single suite');
let suite: BoardCase[] = cases;
if (personal) suite = personalSocial;
if (boardImage) suite = spanishBoardImageCases;
if (mgsm) {
  const path = process.env.AULE_EVAL_MGSM_TSV;
  if (!path) throw Error('--mgsm needs AULE_EVAL_MGSM_TSV');
  suite = mgsmCases(path);
}
const caseId = process.env.AULE_EVAL_CASE;
const queue = caseId ? suite.filter(testCase => testCase.id === caseId) : suite;
if (!queue.length) throw Error('Unknown case ID');
if (!process.argv.includes('--live')) {
  console.log('Dry run. Cases:', queue.map(c => c.id).join(', '));
  process.exit(0);
}
const env = process.env;
if (boardImage && !env.AULE_EVAL_BOARD_JUDGE) throw Error('--board-image needs AULE_EVAL_BOARD_JUDGE');
if (!env.AULE_EVAL_PLAYGROUND_URL) throw Error('--live needs AULE_EVAL_PLAYGROUND_URL');
const target = new URL(env.AULE_EVAL_PLAYGROUND_URL);
const startedAt = new Date().toISOString();
const output = env.AULE_EVAL_REPORT || 'board-' + Date.now() + '.json';
type Room = { session_id: string };
type Judgement = { verdict: string; answers: unknown; input_tokens: number };
type Observation = {
  reply: boolean;
  board?: boolean | null;
  tapped?: boolean;
  sawBoardText?: boolean;
  followUp?: boolean | null;
  requestedPrefix?: boolean;
  decision?: string;
  acceptedReference?: boolean;
  consistent?: boolean;
  verdict?: string | null;
  answers?: unknown;
  inputTokens?: number;
};
type Result = {
  id: string;
  status: 'error' | 'pass' | 'fail';
  turns: Observation[];
  closed: boolean;
  failedStage?: string;
  elapsedMs?: number;
};
const results: Result[] = [];
const execute = promisify(execFile);
function broker(action: 'create'): Promise<Room>;
function broker(action: 'end', id: string): Promise<void>;
async function broker(action: 'create' | 'end', id?: string): Promise<Room | void> {
  const command = env.AULE_EVAL_SESSION_BROKER || process.execPath;
  const args = env.AULE_EVAL_SESSION_BROKER ? [] : [fileURLToPath(new URL('./broker.ts', import.meta.url))];
  const { stdout } = await execute(command, [...args, action, ...(id ? [id] : [])], { timeout: 30000 });
  if (action === 'create') {
    const room: unknown = JSON.parse(stdout);
    if (!room || typeof room !== 'object' || !('session_id' in room) || typeof room.session_id !== 'string') {
      throw Error('Invalid broker response');
    }
    return { ...room, session_id: room.session_id };
  }
}
async function judgeReference(command: string, prompt: string, reply: string) {
  const child = spawn(command, [], {stdio:['pipe','pipe','ignore'], timeout:45000});
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const result = new Promise<string>((resolve, reject) => {
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => {
      const verdict = output.trim();
      if (code === 0 && ['correcto', 'incorrecto', 'unclear'].includes(verdict)) resolve(verdict);
      else reject(Error('MGSM judge unavailable'));
    });
  });
  child.stdin.end(JSON.stringify({prompt, reply}));
  return result;
}
async function judgeBoard(input: ReturnType<typeof boardJudgeInput>) {
  if (!env.AULE_EVAL_BOARD_JUDGE) throw Error('Missing board judge');
  const child = spawn(env.AULE_EVAL_BOARD_JUDGE, [], {stdio:['pipe','pipe','ignore'], timeout:60000});
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const result = new Promise<Judgement>((resolve, reject) => {
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => {
      try {
        const judged: Judgement = JSON.parse(output);
        if (code === 0 && VERDICTS.includes(judged.verdict)) return resolve(judged);
      } catch {}
      reject(Error('board judge unavailable'));
    });
  });
  child.stdin.end(JSON.stringify(input));
  return result;
}
async function observe(page: Page, turn: Turn, problem: string): Promise<Observation> {
  if (turn.tap !== undefined) {
    const option = page.locator('#board-drawing').getByRole('button', {name:turn.tap, exact:true});
    try {
      await option.tap({timeout:5000});
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
      return {reply:false, tapped:false, board:null, sawBoardText:false, followUp:null};
    }
  } else {
    await page.locator('#typed').fill(turn.prompt);
    await page.locator('#type-send').click();
  }
  const until = Date.now() + 35000;
  let criteria: Partial<ReturnType<typeof mgsmScore>> = {};
  let reply = false;
  let board: boolean | null = false;
  let sawBoardText = false;
  let followUp: boolean | null = null;
  let lastAnswer = '';
  let changedAt = Date.now();
  do {
    const state = await page.evaluate(readTurn, turn.tap ?? turn.prompt);
    reply ||= state.reply;
    sawBoardText ||= state.lines.length > 0 || state.options.length > 0;
    if (state.answer !== lastAnswer) {
      lastAnswer = state.answer;
      changedAt = Date.now();
    }
    const settled = reply && Date.now() - changedAt >= 3500;
    if (mgsm) {
      criteria = mgsmScore(turn, state);
      // The meaning-based judge can read any settled final reply, including a paraphrase.
      const readyToJudge = turn.verdict && env.AULE_EVAL_MGSM_JUDGE;
      if (settled && (readyToJudge || Object.values(criteria).every(Boolean))) break;
    } else if (boardImage) {
      if (settled && state.lines.length) break;
    } else if (personal) {
      const visible = plain([...state.lines.map(line => line.text), ...state.options].join(' ')).replace(/\s+/g, ' ');
      board = turn.labels ? turn.labels.every(label => visible.includes(plain(label))) : null;
      followUp = turn.followUp ? followsUp(turn.followUp, state.answer) : null;
      if (settled && board !== false && followUp !== false) break;
    } else {
      board = matches(state.lines, turn);
      if (reply && board) break;
    }
    await page.waitForTimeout(500);
  } while (Date.now() < until);
  if (mgsm && turn.verdict && env.AULE_EVAL_MGSM_JUDGE && lastAnswer) {
    const decision = await judgeReference(env.AULE_EVAL_MGSM_JUDGE, problem + ' ' + turn.prompt, lastAnswer);
    return {reply, requestedPrefix:criteria.acceptedReference, decision, acceptedReference:decision === 'correcto'};
  }
  if (mgsm) return {reply, ...criteria};
  if (boardImage) {
    const state = await page.evaluate(readTurn, turn.tap ?? turn.prompt);
    if (!reply || !state.lines.length) return {reply, consistent:false, verdict:null};
    // Only the verdict and the probabilities reach the report: no picture and no words.
    const picture = await page.locator('#board').screenshot({type:'png'});
    const judged = await judgeBoard(boardJudgeInput(picture, state.lines, state.answer));
    return {reply, consistent:judged.verdict === 'consistent', verdict:judged.verdict, answers:judged.answers, inputTokens:judged.input_tokens};
  }
  if (turn.tap) return {reply, tapped:true, board, sawBoardText, followUp};
  return personal ? {reply, board, sawBoardText, followUp} : {reply, board, sawBoardText};
}
const browser = await chromium.launch({
  executablePath: env.AULE_EVAL_BROWSER,
  args: ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required'],
});
try {
  for (const fixture of queue) {
    const result: Result = {id: fixture.id, status:'error', turns:[], closed:false};
    results.push(result);
    let room: Room | undefined;
    let ctx: BrowserContext | undefined;
    let stage = 'provision';
    const start = Date.now();
    try {
      room = await broker('create');
      stage = 'lobby';
      ctx = await browser.newContext({locale:'es-PE',hasTouch:personal,permissions:['microphone']});
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== target.origin) return route.continue();
        let data: unknown = {available:false};
        if (url.href === new URL('api/account', target).href) data = {signed_in:true,team:false,students:[{id:'synthetic',name:'Prueba',language:'es'}]};
        if (url.href === new URL('api/session', target).href && route.request().method() === 'POST') data = room;
        await route.fulfill({json:data});
      });
      await page.goto(target.href, {waitUntil:'domcontentloaded'});
      await page.locator('.student-go').first().click();
      await page.locator('#join:enabled').waitFor();
      await page.waitForTimeout(1300);
      if (await page.locator('#lobby-mic').getAttribute('aria-pressed') === 'true') await page.locator('#lobby-mic').click();
      await page.locator('#join').click();
      stage = 'connect';
      await page.waitForFunction(() => document.querySelector<HTMLElement>('#tutor')?.dataset.state === 'listening', null, {timeout:60000});
      await page.waitForTimeout(1200);
      stage = 'turn';
      const problem = fixture.turns[0].prompt ?? '';
      for (const turn of fixture.turns) {
        result.turns.push(await observe(page, turn, problem));
      }
      const passed = result.turns.every(turn =>
        turn.reply && turn.board !== false && turn.followUp !== false && turn.acceptedReference !== false && turn.consistent !== false
      );
      result.status = passed ? 'pass' : 'fail';
    } catch { result.failedStage = stage; }
    finally {
      if (room) {
        try { await broker('end', room.session_id); result.closed = true; }
        catch { result.status = 'error'; result.failedStage = 'cleanup'; }
      }
      await ctx?.close();
    }
    result.elapsedMs = Date.now() - start;
    await writeFile(output, JSON.stringify({startedAt, results}, null, 2) + '\n');
    console.log(result.id, result.status, JSON.stringify(result.turns));
    if (result.failedStage === 'cleanup') break;
  }
} finally { await browser.close(); }
if (results.some(r => r.status !== 'pass')) process.exitCode = 1;
