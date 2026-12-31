// "Actualizar pizarra" asks the tutor for the board (contracts/board/refresh.v1): the page says which
// drawing it has, and the tutor sends its last one again, puts up what it asks now, or says the board
// is right. A tap is no turn of the student's.

export const REFRESH_RPC = "board_refresh";
/** How long the child waits for the answer: the tutor may take a moment to have its words. */
export const REFRESH_LIMIT_MS = 6000;

const FOUND = ["sent", "asked", "current", "unavailable"] as const;
export type Refreshed = (typeof FOUND)[number];

// livekit-client's RpcError.ErrorCode.UNSUPPORTED_METHOD: a tutor from before this call.
const UNSUPPORTED_METHOD = 1400;

/**
 * What became of the board, as the tutor answers to the drawing held ("" with none). Null when
 * this tutor does not know the call. No answer in time, or one that is not the contract's, is
 * "unavailable": sending the call can itself hang on a bad link, so the limit is kept here.
 */
export async function askForTheBoard(ask: (payload: string) => Promise<string>, held: string,
  limit = REFRESH_LIMIT_MS): Promise<Refreshed | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((resolve) => { timer = setTimeout(resolve, limit, ""); });
  try {
    const answer: unknown = JSON.parse(await Promise.race([ask(JSON.stringify({ revision: held })), late]));
    const board = answer && typeof answer === "object" ? (answer as { board?: unknown }).board : undefined;
    return FOUND.find((found) => found === board) ?? "unavailable";
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === UNSUPPORTED_METHOD ? null : "unavailable";
  } finally {
    clearTimeout(timer);
  }
}
