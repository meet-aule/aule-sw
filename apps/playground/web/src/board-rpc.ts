import type { Room } from "livekit-client";
import { TAKES } from "./board-answer.ts";
import { boardMaps } from "./visuals/maps.ts";

import type { Board } from "./board.ts";

type BoardRoom = { localParticipant: Pick<Room["localParticipant"], "registerRpcMethod"> };

export const BOARD_RPC = "aule.board.v1";

// `answers` names the families of answers on the board this screen takes (board-answer.ts):
// the tutor draws any other to be answered by voice. A board that takes the tutor's exercise
// options takes answers too; the session engine's takes neither, as its card has its own.
// `reviewing` says that the student has an earlier step in front of them, and `empty` that the page
// has no drawing, as when it was loaded again: the tutor then puts its last one back.
export function registerBoard(room: BoardRoom, board: Board, isTutor: (id: string) => boolean,
  options: { readonly exerciseOptions: boolean; readonly answers?: readonly string[] }) {
  room.localParticipant.registerRpcMethod(BOARD_RPC, async ({ callerIdentity, payload }) => {
    if (!isTutor(callerIdentity) || payload.length > 8192) return "{}";
    // Read at each call: practice the engine runs can hand the room back to the tutor.
    const { exerciseOptions, answers = exerciseOptions ? TAKES : [] } = options;
    return JSON.stringify({ ...board.handle(JSON.parse(payload)), reviewing: board.reviewed() !== null, empty: board.held === "", diagrams: true, perimeter: true, counterIcons: true, methodVisuals: true, maps: boardMaps() !== null, exerciseOptions, answers });
  });
}
