// Standing notices of a first meeting, on Aule's card (contracts/notice, FIGMA.md D79). In a
// first meeting Aule says who it is (an artificial intelligence), what is kept and that the
// family gets a summary, and what the student may say at any time. Those lines are notices,
// not conversation: just before it says one, the tutor sends its words on a topic of their
// own, and the page writes them on Aule's card, in the two lines under its title, in place of
// the card's own introduction (app.ts `showIntro`). The line that says a notice then stays out
// of the conversation's list, so the notice is written once.
//
// Aule says every notice aloud all the same: this only decides where the page writes it. With
// no message (a tutor that sends none, one that failed on its way), a third notice with no place
// left, or a card with no room for it on a short phone, the line is in the conversation, as
// every line was. Nothing here reaches the network by itself, and nothing is kept after the
// session.

import type { Room } from "livekit-client";

export const TOPIC = "aule.notice";

// The contract's limit: a notice is at most as long as a line that is said.
const LONGEST = 1200;
// The card has two lines under its title (D28): the notices take them in the order they come.
export const PLACES = 2;

/** The words of a message that follows the contract, or null: `text`, and nothing else. */
export function noticeOf(message: unknown): string | null {
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  if (Object.keys(message).some((key) => key !== "text")) return null;
  const text: unknown = "text" in message ? message.text : undefined;
  if (typeof text !== "string" || text.trim() === "" || [...text].length > LONGEST) return null;
  return text;
}

/**
 * Has `told` called with the words of each notice the tutor sends, for as long as `room`
 * lasts. Only the tutor's messages count (`isTutor`, by the sender's identity, asked again once
 * the message is read: the session may have ended meanwhile). A message this page cannot read
 * is skipped: the line is then in the conversation.
 */
export function hearNotices(room: Pick<Room, "registerTextStreamHandler">, isTutor: (id: string) => boolean, told: (text: string) => void) {
  room.registerTextStreamHandler(TOPIC, async (reader, participant) => {
    if (!isTutor(participant?.identity)) return;
    let text: string | null = null;
    try {
      text = noticeOf(JSON.parse(await reader.readAll()));
    } catch {
      return;
    }
    if (text !== null && isTutor(participant.identity)) told(text);
  });
}

// What tells one line from another whatever its spaces, capitals and marks: the voice's words
// reach the page in pieces, and one sentence can come against the next (app.ts `spaced`).
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** A session's notices: those on the card, and the one Aule is saying now. */
export function cardNotices() {
  // The notices on the card, in the order they came.
  let shown: string[] = [];
  // Those the tutor said it is about to say, until their line is over.
  const awaited = new Set<string>();
  return {
    /** The notices on the card, first to last. */
    shown: (): readonly string[] => shown,
    /**
     * The tutor is about to say this notice. True when it takes a place on the card. One that
     * is there already (said again after it was cut off) takes none, and its line stays out of
     * the conversation again. One the card has no place for, or cannot hold with those before
     * it (`holds`, asked with all of them), is left to the conversation.
     */
    told(text: string, holds: (lines: readonly string[]) => boolean = () => true) {
      const key = plain(text);
      if (!key) return false;
      const there = shown.some((one) => plain(one) === key);
      if (!there && (shown.length >= PLACES || !holds([...shown, text]))) return false;
      awaited.add(key);
      if (!there) shown = [...shown, text];
      return !there;
    },
    /** Whether a line of the tutor's, as far as it has come, is a notice being said: it is on the card. */
    saying(text: string) {
      const sofar = plain(text);
      return sofar !== "" && [...awaited].some((key) => key.startsWith(sofar));
    },
    /** A line of the tutor's is over: the notice it said, whole or cut off, is no longer awaited. */
    said(text: string) {
      const whole = plain(text);
      if (!whole) return;
      for (const key of awaited) if (key.startsWith(whole)) awaited.delete(key);
    },
    /** A new session: the card's own lines, and every line conversation. */
    clear() {
      shown = [];
      awaited.clear();
    },
  };
}
