import type { Room } from "livekit-client";
import type { Board } from "./board.ts";

export const BOARD_RPC = "aule.board.v1";

export function registerBoard(room: Room, board: Board, isTutor: (id: string) => boolean, { exerciseOptions }: { exerciseOptions: boolean }) {
  room.localParticipant.registerRpcMethod(BOARD_RPC, async ({ callerIdentity, payload }) => {
    if (!isTutor(callerIdentity) || payload.length > 8192) return "{}";
    return JSON.stringify({ ...board.handle(JSON.parse(payload)), diagrams: true, perimeter: true, counterIcons: true, methodVisuals: true, exerciseOptions });
  });
}
