// The tutor telling the page that an answer was checked and is not right yet
// (contracts/not-yet), the counterpart of right-answer.ts and heard the same
// way: from the tutor only, and once an answer. Code sends it, never a model's
// words: the platform's checker found the answer incorrect, or the board's
// check found wrong an answer the student sent. It comes after the turn passed
// the tutor's input gates and before the tutor says so, so the page marks the
// moment first (app.js plays a soft sound) and the voice follows.
//
// Nothing arrives for "I don't know", a hint, a skip, the right amount in
// another form, an answer nothing could check, a question that finds the level
// or a first meeting: the tutor decides that, not the page. The message is an
// id and nothing of what was said.

import type { Room } from "livekit-client";

import { ANSWER_ID, hearOnce } from "./right-answer.ts";

export const TOPIC = "aule.not_yet";

/** The id of a message that follows the contract, or null: an id and nothing else. */
export function notYetOf(message: unknown) {
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  const id = "id" in message ? message.id : undefined;
  if (Object.keys(message).some((key) => key !== "id")) return null;
  return typeof id === "string" && ANSWER_ID.test(id) ? id : null;
}

/** Has `told` called once for each answer the tutor says is not right yet, for as long as `room` lasts, as a right one is heard. */
export function hearNotYet(room: Pick<Room, "registerTextStreamHandler">, isTutor: (id: string) => boolean, told: () => void) {
  hearOnce(room, TOPIC, (message) => {
    const id = notYetOf(message);
    return id ? { id, what: null } : null;
  }, isTutor, () => told());
}
