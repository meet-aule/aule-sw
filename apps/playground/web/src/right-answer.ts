// The tutor telling the page that an answer was checked and found right
// (contracts/right-answer). It sends one message on its own topic when code
// has checked the answer the student has just given and found it right: the
// platform's checker, the student's own arithmetic verified exactly, the
// homework verifier, or the session engine's own check. It comes after the
// turn passed the tutor's input gates and before the tutor says so, so the
// page can mark the moment first (app.js plays a short sound) and the voice
// follows.
//
// Only "right" exists: nothing arrives for a wrong answer, a hint or an answer
// nothing could check, nor for the engine's screening and practice exam, which
// say nothing of right or wrong. The tutor's own question to find the level,
// answered right, is told as `light`, and the page marks it more softly: a
// child who solved every one heard nothing. The tutor decides that, not the
// page: the page plays for what it is told and for nothing else, never for the tutor's words or for a
// card that moved on. The message is an id and nothing of what was said.

import type { Room } from "livekit-client";

export const TOPIC = "aule.right_answer";

// The contract's id: opaque, and never words.
const ID = /^[A-Za-z0-9_-]{8,64}$/;
// The ids a session keeps, to tell an answer it was already told of.
const KEPT = 256;

/** The id of a message that follows the contract, or null: an id, and `light` only ever true. */
export function rightAnswerOf(message: unknown) {
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  const id = "id" in message ? message.id : undefined;
  const light = "light" in message ? message.light : undefined;
  if (Object.keys(message).some(key => key !== "id" && key !== "light") || (light !== undefined && light !== true)) return null;
  if (typeof id !== "string" || !ID.test(id)) return null;
  return id;
}

/**
 * Has `told` called once for each answer the tutor says was found right, with
 * true for a light one (a question that found the level), for
 * as long as `room` lasts. Only the tutor's messages count (`isTutor`, by the
 * sender's identity, asked again once the message is read: the session may
 * have ended meanwhile), and an id this room already had does nothing. A
 * message this page cannot read is skipped: the voice still says it.
 */
export function hearRightAnswers(room: Pick<Room, "registerTextStreamHandler">, isTutor: (id: string) => boolean, told: (light: boolean) => void) {
  const had = new Set<string>();
  room.registerTextStreamHandler(TOPIC, async (reader, participant) => {
    if (!isTutor(participant?.identity)) return;
    let id = null;
    let light = false;
    try {
      const message: unknown = JSON.parse(await reader.readAll());
      id = rightAnswerOf(message);
      light = typeof message === "object" && message !== null && "light" in message && message.light === true;
    } catch {
      return;
    }
    if (!id || had.has(id) || !isTutor(participant.identity)) return;
    had.add(id);
    if (had.size > KEPT) {
      const oldest = had.values().next();
      if (!oldest.done) had.delete(oldest.value);
    }
    told(light);
  });
}
