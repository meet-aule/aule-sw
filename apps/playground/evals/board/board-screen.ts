// The page's own board with no tab and no room, for agent/evals/images/board_play.py, which
// plays the cases of board-image.ts through a tutor that is not deployed. It answers the
// tutor's board requests as the page does (web/src/board.ts, board-rpc.ts), draws with the
// page's renderVisual, and gives the judge what run.ts gives it: a picture of the board, its
// visible lines and the tutor's line. One JSON message a line on stdin, one answer on stdout.
//
//   AULE_EVAL_BROWSER=<chromium> node board-screen.ts
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Board } from '../../web/src/board.ts';
import { registerBoard } from '../../web/src/board-rpc.ts';
import { renderVisual } from '../../web/src/visuals.ts';
import { boardImageCases, boardImagePairs, boardJudgeInput } from './board-image.ts';
import { readTurn } from './observe.ts';
import type { Visual } from '../../web/src/board-types.ts';

const TUTOR = 'tutor';
type Room = Parameters<typeof registerBoard>[0];
type Handler = Parameters<Room['localParticipant']['registerRpcMethod']>[1];
type Message = { cases?: true; open?: string; rpc?: string; shows?: Visual; judge?: string };

// What the page's stylesheet says of a drawing's tap targets: they paint nothing until one is
// marked or pressed. An interactive drawing has one over every part, and without these rules
// each is filled with the drawing's ink: a circle with one slice shaded comes out all black,
// and the judge reads a picture no student sees.
const SESSION_CSS = new URL('../../web/src/screens/LiveSession/LiveSession.module.css', import.meta.url);
export const boardRules = [...readFileSync(SESSION_CSS, 'utf8')
  .matchAll(/^[^{}\n]*(?:\.board-(?:hit|outline|trace)|\[data-collapsed)[^{}\n]*\{[^{}]*\}/gm)]
  .map(([rule]) => rule).join('\n');

// The page that holds a drawing for its picture: the board's own element, with those rules.
export const boardPage = (markup: string) =>
  `<style>${boardRules}</style><body style="margin:0"><div id="board" class="board">${markup}</div></body>`;

// A board as a tab holds it, in sight and free to change, with the tutor's requests answered
// by the handler the page registers.
export function screen(language: string) {
  let markup = '';
  let kind: string | null = null;
  let handler: Handler | undefined;
  const board: Board = new Board({
    language: () => language, visible: () => true, canApply: () => true,
    paint: (visual, options) => { markup = renderVisual(visual, options); kind = visual.kind; },
    display: visual => board.replace(visual),
  });
  const room: Room = { localParticipant: { registerRpcMethod(_, registered) { handler = registered; } } };
  registerBoard(room, board, identity => identity === TUTOR, { exerciseOptions: true });
  return {
    async rpc(payload: string) {
      if (!handler) throw Error('no board registered');
      return handler({ callerIdentity: TUTOR, payload, requestId: 'play', responseTimeout: 1000 });
    },
    // A screen with no board of its own gets drawings whole, on the visual stream.
    shows: (visual: Visual) => board.replace(visual),
    drawing: () => ({ markup, kind }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.AULE_EVAL_BROWSER });
  const page = await browser.newPage({ viewport: { width: 800, height: 480 }, javaScriptEnabled: false });
  await page.route('**/*', route => route.abort());
  let open = screen('es');
  const answer = async (message: Message) => {
    if (message.cases) return { cases: boardImageCases, pairs: boardImagePairs };
    if (message.open) { open = screen(message.open); return {}; }
    if (message.rpc) return { reply: await open.rpc(message.rpc) };
    if (message.shows) { open.shows(message.shows); return {}; }
    if (typeof message.judge !== 'string') throw Error('unknown message');
    const { markup, kind } = open.drawing();
    if (!markup) return { kind, input: null };
    await page.setContent(boardPage(markup));
    const { lines } = await page.evaluate(readTurn, '');
    const picture = await page.locator('#board').screenshot({ type: 'png' });
    return { kind, input: boardJudgeInput(picture, lines, message.judge) };
  };
  try {
    for await (const line of createInterface({ input: process.stdin })) {
      let reply: object;
      try { reply = await answer(JSON.parse(line)); } catch { reply = { error: true }; }
      process.stdout.write(JSON.stringify(reply) + '\n');
    }
  } finally { await browser.close(); }
}
