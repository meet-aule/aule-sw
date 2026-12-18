// Roll up the platform's weekly counts by sign-up week and by link.

import es from "../../words/es.ts";

/**
 * What each line of the platform's answer counts, all of them families. A
 * number that takes time comes with the families whose time for it is over:
 * `repeated` and `paying` out of `week1_over`, `week4` out of `week4_over`.
 */
const OUTCOMES = ["trial_completed", "paid", "first_month_over", "renewed"] as const;
const COUNTS = ["families", "with_profile", "started", "week1_over", "repeated", "week4_over", "week4", "paying", ...OUTCOMES] as const;

type Count = (typeof COUNTS)[number];
export type Counts = Record<Count, number>;
/** A line of the platform's weekly answer: a week of sign-up and the link its families came by, with their counts. */
export type Cohort = { week?: unknown; source?: unknown } & Partial<Record<Count, unknown>>;
/** A link's counts, or the families' without one (null). */
export type SourceLine = { source: string | null } & Counts;
export type Week = { week: string; total: Counts; sources: SourceLine[] };

const zero = (): Counts => Object.fromEntries(COUNTS.map((name) => [name, 0])) as Counts;

/** The counts of a line, read as whole numbers: anything else counts as none. */
function counts(line: Cohort): Counts {
  return Object.fromEntries(COUNTS.map((name) => [name, whole(line?.[name])])) as Counts;
}

function add<T extends Counts>(total: T, line: Counts): T {
  for (const name of COUNTS) total[name] += line[name];
  return total;
}

/** Never substitute the older access proxy for a confirmed purchase. */
export function outcomeTotals(cohorts: readonly Cohort[]): Counts | null {
  if (!cohorts.length) return null;
  const total = zero();
  for (const line of cohorts) {
    if (typeof line?.week !== "string" || whole(line.families) !== line.families) return null;
    if (!OUTCOMES.every((key) => whole(line[key]) === line[key])) return null;
    const row = counts(line);
    if (row.trial_completed > row.families || row.paid > row.families || row.first_month_over > row.paid || row.renewed > row.first_month_over) return null;
    add(total, row);
  }
  return total;
}

/**
 * The weeks, newest first, each with its total and, when any of its families
 * came by a link, a line per link with the families without one last.
 */
export function byWeek(cohorts: readonly Cohort[] | null | undefined): Week[] {
  const weeks = new Map<string, Week>();
  for (const line of cohorts ?? []) {
    if (typeof line?.week !== "string") continue;
    const week = weeks.get(line.week) ?? { week: line.week, total: zero(), sources: [] };
    const own = counts(line);
    add(week.total, own);
    week.sources.push({ source: typeof line.source === "string" ? line.source : null, ...own });
    weeks.set(line.week, week);
  }
  return [...weeks.values()]
    .sort((a, b) => b.week.localeCompare(a.week))
    .map((week) => ({
      ...week,
      sources: week.sources.some((line) => line.source) ? week.sources.sort(bySourceName) : [],
    }));
}

function bySourceName(a: SourceLine, b: SourceLine): number {
  if (a.source === b.source) return 0;
  if (a.source === null) return 1;
  if (b.source === null) return -1;
  return a.source.localeCompare(b.source);
}

/** Every link over all the weeks shown, the one with most families first; the families without one last. */
export function bySource(cohorts: readonly Cohort[] | null | undefined): SourceLine[] {
  const sources = new Map<string | null, SourceLine>();
  for (const line of cohorts ?? []) {
    if (typeof line?.week !== "string") continue;
    const source = typeof line.source === "string" ? line.source : null;
    const kept = sources.get(source) ?? { source, ...zero() };
    sources.set(source, add(kept, counts(line)));
  }
  return [...sources.values()].sort((a, b) => {
    if ((a.source === null) !== (b.source === null)) return a.source === null ? 1 : -1;
    return b.families - a.families || bySourceName(a, b);
  });
}

const percent = (count: number, of: number, ui: typeof es) => ui.percentage(Math.round((count / of) * 100));

/** «3 (75 %)»: a count and its share of the families it is out of, or the count alone when there are none. */
export function share(count: number, of: number, ui = es): string {
  return of > 0 ? `${count} (${percent(count, of, ui)})` : String(count);
}

/**
 * «2 de 4 (50 %)»: a number that takes time, out of the families whose time
 * for it is over; a dash while none is, so a week still running does not read
 * as none.
 */
export function outOf(count: number, of: number, ui = es): string {
  return of > 0 ? ui.ratio(count, of, percent(count, of, ui)) : "—";
}

const whole = (value: unknown): number => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);

/** The platform's weekly answer, as far as the panel reads it. */
export type Weekly = {
  cohorts?: Cohort[] | null;
  timezone_offset_minutes?: unknown;
  children?: { with_a_session?: unknown; week1_over?: unknown; back_in_week1?: unknown; back_so_far?: unknown } | null;
  talk?: { median_child_turns_per_minute?: unknown; sessions?: unknown } | null;
  fraction_transfer?: Transfer | null;
};

/**
 * The pilot's two figures about the children, from the platform's weekly
 * answer (`children` and `talk`), each as [label, value]: the children back
 * within seven days of their first session, out of those whose seven days are
 * over, with all of them so far beside it; and the median of a child's turns
 * per minute in a session, with Peru's decimal comma and how many sessions it
 * is of. A dash while there is nothing to say yet.
 */
export function childFigures(weekly: Weekly | null | undefined, ui = es): [string, string][] {
  const children: NonNullable<Weekly["children"]> = weekly?.children ?? {};
  const talk: NonNullable<Weekly["talk"]> = weekly?.talk ?? {};
  const median = talk.median_child_turns_per_minute;
  const known = typeof median === "number" && Number.isFinite(median) && median >= 0;
  const sessions = whole(talk.sessions);
  return [
    [
      ui.childrenReturned(whole(children.back_so_far), whole(children.with_a_session)),
      outOf(whole(children.back_in_week1), whole(children.week1_over), ui),
    ],
    [
      known ? ui.medianTurns(sessions) : ui.medianTurnsLabel,
      known ? ui.median(median) : "—",
    ],
  ];
}

/** How the children's fractions went a week on (the platform's fraction_transfer). */
export type Transfer = { eligible: number; assessed: number; independent: number; without_followup: number; pending: number };

/** Students without a qualifying exercise by day nine have their own count. */
export function transferFigures(transfer: Transfer | null | undefined, ui = es): [string, string][] {
  if (!transfer) return [];
  return [
    [ui.independent, outOf(transfer.independent, transfer.assessed, ui)],
    [ui.assessed, outOf(transfer.assessed, transfer.eligible, ui)],
    [ui.withoutFollowUp, String(transfer.without_followup)],
    [ui.pending, String(transfer.pending)],
  ];
}

/** Where the platform's weeks start and end: Peru's time, or the offset it was set to. */
export function zoneLabel(offsetMinutes: unknown, ui = es): string {
  if (offsetMinutes === -300 || typeof offsetMinutes !== "number" || !Number.isInteger(offsetMinutes)) return ui.peruTime;
  const hours = Math.abs(offsetMinutes) / 60;
  return ui.utc(offsetMinutes < 0 ? "−" : "+", Number.isInteger(hours) ? hours : hours.toFixed(1));
}

/** «Semana del 23 nov.» for the Monday the platform names as 2026-11-23, read as that day wherever the panel is opened. */
export function weekLabel(week: unknown, ui = es): string {
  const [year, month, day] = String(week).split("-").map(Number);
  if (!year || !month || !day) return String(week);
  return ui.weekOf(new Date(year, month - 1, day).toLocaleDateString(ui.locale, { day: "numeric", month: "short" }));
}
