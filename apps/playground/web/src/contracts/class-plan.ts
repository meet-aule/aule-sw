// The days and the hour a family chose for a student's class, as the page and its server exchange them.

/** The days of a week as ISO numbers them: 1 is Monday and 7 is Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** The first and the last hour a class can be at. Times written this way compare as text. */
export const EARLIEST = "05:00";
export const LATEST = "22:00";

export type ClassPlan = {
  /** The weekdays with a class, sorted, at least one. */
  days: number[];
  /** `HH:MM`, 24 h, the family's local time. */
  time: string;
  /** The local dates of this week on which the student had a class, as the platform counts one. */
  studied: string[];
  /** The local date the student signed these days, or null. Their drawing stays in the browser (signature.ts). */
  signedOn: string | null;
};

/** Whether `time` is an hour a class can be at. */
export const inHours = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && time >= EARLIEST && time <= LATEST;
