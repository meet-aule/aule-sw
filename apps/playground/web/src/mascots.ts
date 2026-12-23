// The tutor's mascots (AUL-11, FIGMA.md D53): the animals a student can have
// Aule look like in a session, chosen on A05. The cuy is Aule's own character
// and comes first by default. The characters are drawn in pixels and
// hop when tapped.

import { MASCOTS as studentMascots, type Mascot } from "./contracts/student.ts";

/** The mascots in A05's order: the platform's TUTOR_MASCOTS and src/students.ts MASCOTS. */
export const MASCOTS = Object.freeze(studentMascots);
export type MascotId = Mascot;

/** The mascots whose names the engine knows: its own cat, bunny and panda stand in until Aule's (characters/) are installed. */
export const STOCK_MASCOTS: readonly Mascot[] = Object.freeze(["miso", "hop", "bao"]);

/** The engine starts a custom character on a stock element until its model is installed. */
export function tileCharacter(id: Mascot): string {
  return STOCK_MASCOTS.includes(id) ? id : "mochi";
}

/** The mascot a student has before choosing one. */
export const DEFAULT_MASCOT = MASCOTS[0];

/** `id` when it is one of the mascots, else the cuy: what the page shows for anything it cannot draw. */
export function mascotOr(id: unknown): MascotId {
  return MASCOTS.find(mascot => mascot === id) ?? DEFAULT_MASCOT;
}

/**
 * The mascot A05 offers first: the one the student's latest session had, as
 * the platform keeps it, unless one was chosen on this page since (`changed`,
 * by student id, "" for a session that is no student's), as the account is
 * read again only on the home.
 */
export function offeredMascot(student?: { id?: string; mascot?: unknown } | null, changed: ReadonlyMap<string, string> = new Map()) {
  return mascotOr(changed.get(student?.id ?? "") ?? student?.mascot);
}
