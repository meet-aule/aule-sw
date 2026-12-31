// What Aule says when a session ends well, as a friend does on the way out of an exam (FIGMA.md D23): a title,
// how much they did, and what they practised. How many were right is never said to the child.
import type { SessionFacts } from "./contracts/student.ts";
import { countIn, languageOf, wordsIn } from "./i18n.ts";

/** The endings to celebrate. A lost connection or an interrupted session has its own way back. */
export const GOOD_ENDINGS: ReadonlySet<unknown> = new Set(["child_ended", "budget_reached"]);
const WAYS = ["a", "b", "c"];
const LONGEST_MS = 3 * 60 * 60 * 1000;

export const farewellTitle = (language: unknown, pick = Math.floor(Math.random() * WAYS.length)) =>
  wordsIn(language, `farewell.title_${WAYS[pick]}`);

/** The line and the skills for the session that just ended; the plain line when its facts are not known. Pure. */
export function farewellLines(sessions: readonly SessionFacts[], language: unknown, now: number) {
  const last = sessions[0];
  const facts = last && now - Date.parse(last.day) < LONGEST_MS ? last : null;
  const line = facts?.tried
    ? countIn(language, "farewell.tried", facts.tried)
    : wordsIn(language, "farewell.talked");
  // The catalogue's names are in Spanish.
  const practised = facts?.skills.length && languageOf(language) === "es"
    ? wordsIn(language, "farewell.practised", { skills: facts.skills.join(", ") })
    : "";
  return { line, practised };
}
