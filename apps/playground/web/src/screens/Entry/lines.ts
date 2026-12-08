// The eyebrow over the entry's title is a splash line (FIGMA.md D47): on each
// load one line of this pool is picked at random, by weight, among those whose
// conditions hold for the visitor and by their own clock. Nothing is seeded
// and nothing is kept: two loads in a row may differ. A line may say who it is
// for ("new" or "returning"; either, when it does not say), the hours it holds
// in (from `from` up to, not including, `to`; round midnight when `from` is
// the later), the days of the week (0 is Sunday) and its weight (1 when it
// does not say). Its words are the page's, by `key` (words/es.js `lines`): none
// is longer than 40 characters in any language, so the eyebrow keeps to one
// line on a phone.

export type Line = { key: string; who?: "new" | "returning"; from?: number; to?: number; days?: number[]; weight?: number };

// A line tied to the hour or the day weighs three general ones: there it shows
// most of the time, not always.
const TIMED = 3;
// A rare line weighs a tenth of a general one: one of the three shows on about one visit in forty.
const RARE = 0.1;
export const ENTRY_LINES: readonly Line[] = [
  // General, for anyone.
  { key: "welcome" },
  { key: "come_in" },
  { key: "pencil" },
  { key: "no_rush" },
  { key: "today" },
  // General, for a browser that has signed in before.
  { key: "back", who: "returning" },
  { key: "again", who: "returning" },
  { key: "cuy_waiting", who: "returning" },
  // The morning, 05:00 to 11:59.
  { key: "morning", from: 5, to: 12, weight: TIMED },
  { key: "breakfast", from: 5, to: 12, weight: TIMED },
  // The afternoon, 12:00 to 18:59.
  { key: "afternoon", from: 12, to: 19, weight: TIMED },
  { key: "after_school", from: 12, to: 19, weight: TIMED },
  // The evening, 19:00 to 22:59.
  { key: "evening", from: 19, to: 23, weight: TIMED },
  { key: "before_bed", from: 19, to: 23, weight: TIMED },
  // Late at night, 23:00 to 04:59.
  { key: "awake", from: 23, to: 5, weight: TIMED },
  { key: "asleep", from: 23, to: 5, weight: TIMED },
  { key: "tomorrow", from: 23, to: 5, weight: TIMED },
  // The day of the week.
  { key: "monday", days: [1], weight: TIMED },
  { key: "friday", days: [5], weight: TIMED },
  { key: "weekend", days: [6, 0], weight: TIMED },
  { key: "sunday", days: [0], weight: TIMED },
  // Rare, for anyone.
  { key: "cuy_hello", weight: RARE },
  { key: "two_plus_two", weight: RARE },
  { key: "lima", weight: RARE },
];

/** Whether a line's conditions hold for a new or a returning visitor, at `now` by the visitor's clock. */
export function lineHolds(line: Line, returning: boolean, now: Date): boolean {
  if (line.who && line.who !== (returning ? "returning" : "new")) return false;
  if (line.days && !line.days.includes(now.getDay())) return false;
  if (line.from === undefined || line.to === undefined) return true;
  const hour = now.getHours();
  return line.from < line.to ? hour >= line.from && hour < line.to : hour >= line.from || hour < line.to;
}

/**
 * One of the `lines` whose conditions hold, at random by weight; null when none holds. `random` gives a
 * number from 0 up to 1 and `now` is the visitor's clock: both are handed in, so a test can fix them.
 */
export function pickLine(lines: readonly Line[], returning: boolean, now: Date, random: () => number): Line | null {
  const holding = lines.filter((line) => lineHolds(line, returning, now));
  const total = holding.reduce((sum, line) => sum + (line.weight ?? 1), 0);
  let left = random() * total;
  for (const line of holding) {
    left -= line.weight ?? 1;
    if (left < 0) return line;
  }
  return holding[holding.length - 1] ?? null;
}

/** The words for a key in the page's language. */
type Say = (key: string) => string;

/**
 * The eyebrow's words, from `pick` (pickLine, or a test's): this load's line for a new or a `returning`
 * visitor, picked with Math.random and the visitor's clock, in the page's language (`t`); or one of the two
 * lines it always had when none can be picked. Nothing is kept: the line lasts as long as the page.
 */
export function greeter(pick: typeof pickLine = pickLine) {
  // This load's line and whom it was picked for. Signing in or erasing the account makes the
  // visitor another, and a line is picked again; coming back from the code step keeps it.
  let entryLine: { returning: boolean; line: Line | null } | null = null;
  return function greeting(returning: boolean, t: Say): string {
    try {
      if (entryLine?.returning !== returning) entryLine = { returning, line: pick(ENTRY_LINES, returning, new Date(), Math.random) };
      const words = entryLine.line ? t(`lines.${entryLine.line.key}`) : "";
      if (words) return words;
    } catch {
      // Whatever went wrong, the eyebrow still greets.
    }
    return t(returning ? "lines.back" : "lines.welcome");
  };
}

/** The entry's eyebrow, this load's. */
export const greeting = greeter();
