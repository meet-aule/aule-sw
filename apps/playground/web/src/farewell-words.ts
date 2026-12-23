// What Aule says when a session ends well, as a friend does on the way out of an exam (FIGMA.md D23): a title,
// one short joke with what they did, and what they practised. How many were right is never said to the child.
import type { SessionFacts } from "./contracts/student.ts";
import { countIn, languageOf, wordsIn } from "./i18n.ts";

/** The endings Aule is in the mood to joke about: the others went wrong or were not the child's. */
export const GOOD_ENDINGS: ReadonlySet<unknown> = new Set(["child_ended", "budget_reached"]);
const WAYS = ["a", "b", "c"];
const LONGEST_MS = 3 * 60 * 60 * 1000;

export const farewellTitle = (language: unknown, pick: number) => wordsIn(language, `farewell.title_${WAYS[pick % WAYS.length]}`);

/** The line and the skills for the session that just ended; the plain line when its facts are not known. Pure. */
export function farewellLines(sessions: readonly SessionFacts[], language: unknown, pick: number, now: number) {
  const last = sessions[0];
  const facts = last && now - Date.parse(last.day) < LONGEST_MS ? last : null;
  const line = facts?.tried
    ? countIn(language, `farewell.tried_${WAYS[pick % WAYS.length]}`, facts.tried)
    : wordsIn(language, "farewell.talked");
  // The catalogue's names are in Spanish.
  const practised = facts?.skills.length && languageOf(language) === "es"
    ? wordsIn(language, "farewell.practised", { skills: facts.skills.join(", ") })
    : "";
  return { line, practised };
}
