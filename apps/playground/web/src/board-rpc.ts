import type { Room } from "livekit-client";
import type { Board } from "./board.ts";

export const BOARD_RPC = "aule.board.v1";

// `answers` names the families of answers on the board this screen takes (board-answer.ts):
// the tutor draws any other to be answered by voice.
export function registerBoard(room: Room, board: Board, isTutor: (id: string) => boolean,
  { exerciseOptions, answers = [] }: { exerciseOptions: boolean; answers?: readonly string[] }) {
  room.localParticipant.registerRpcMethod(BOARD_RPC, async ({ callerIdentity, payload }) => {
    if (!isTutor(callerIdentity) || payload.length > 8192) return "{}";
    return JSON.stringify({ ...board.handle(JSON.parse(payload)), diagrams: true, perimeter: true, counterIcons: true, methodVisuals: true, exerciseOptions, answers });
  });
}
