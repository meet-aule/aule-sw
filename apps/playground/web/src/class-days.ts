// A student's week of classes in dates and words. Pure: the day is always passed in, and is read in the
// browser's own calendar, as the platform writes a plan's dates in the family's.

import { WEEKDAYS, type ClassPlan } from "./contracts/class-plan.ts";
import { localeOf, wordsIn } from "./i18n.ts";

/** `done`: the student had a class; `plan`: one is to come; `rest`: neither, a class day that passed included. */
export type Mark = "done" | "plan" | "rest";

/** The ISO weekday of a date, from 1 for Monday to 7 for Sunday. */
const weekdayOf = (at: Date) => at.getDay() || 7;

/** The date `days` after `at`, as the platform writes one. */
function dateAfter(at: Date, days = 0) {
  // At noon, a change of clocks does not take it to another day.
  const date = new Date(at.getFullYear(), at.getMonth(), at.getDate() + days, 12);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

/** Each day of the week `now` is in, from Monday to Sunday. */
export function weekOf(plan: ClassPlan, now: Date): { day: number; mark: Mark; today: boolean }[] {
  const today = weekdayOf(now);
  return WEEKDAYS.map((day) => ({
    day,
    today: day === today,
    mark: plan.studied.includes(dateAfter(now, day - today)) ? "done" : day >= today && plan.days.includes(day) ? "plan" : "rest",
  }));
}

/**
 * The student's next class: its weekday, and how many days from `now`. Today's counts until the day is
 * over, unless they already had it; with `later`, a class has just ended and today's is never the next.
 */
export function nextClass(plan: ClassPlan, now: Date, later = plan.studied.includes(dateAfter(now))) {
  for (let away = later ? 1 : 0; away <= 7; away++) {
    const day = ((weekdayOf(now) - 1 + away) % 7) + 1;
    if (plan.days.includes(day)) return { day, away };
  }
  return null;
}

/** `17:00` as a person reads it, «5:00 p. m.», with no line break inside. */
export function clock(time: string, language: unknown) {
  const hour = Number(time.slice(0, 2));
  const half = wordsIn(language, hour < 12 ? "days.am" : "days.pm");
  return `${hour % 12 || 12}${time.slice(2)} ${half}`.replace(/ /g, "\u00a0");
}

export const dayName = (day: number, language: unknown) => wordsIn(language, `days.day_${day}`);

const list = (words: string[], language: unknown) => new Intl.ListFormat(localeOf(language), { type: "conjunction" }).format(words);

/** «Hoy, 5:00 p. m.» or «Viernes, 5:00 p. m.»: the next class, on the student's card. */
export function nextLine(plan: ClassPlan, now: Date, language: unknown) {
  const next = nextClass(plan, now);
  if (!next) return "";
  const time = clock(plan.time, language);
  if (!next.away) return wordsIn(language, "days.today", { time });
  const day = dayName(next.day, language);
  return wordsIn(language, "days.on", { day: day[0].toUpperCase() + day.slice(1), time });
}

/** What the card's week shows, in words, for who does not see it. */
export function weekWords(name: string, plan: ClassPlan, now: Date, language: unknown) {
  const week = weekOf(plan, now);
  const named = (mark: Mark) => list(week.filter((one) => one.mark === mark).map((one) => dayName(one.day, language)), language);
  const [studied, coming] = [named("done"), named("plan")];
  return [
    wordsIn(language, "days.of", { name }),
    studied && wordsIn(language, "days.studied", { days: studied }),
    coming && wordsIn(language, "days.coming", { days: coming }),
    nextLine(plan, now, language),
  ].filter(Boolean).join(" ");
}

/** «Nos vemos el viernes a las 5:00 p. m.», as a class ends; nothing for a student with no days. */
export function seeYou(plan: ClassPlan | null | undefined, now: Date, language: unknown) {
  const next = plan && nextClass(plan, now, true);
  if (!next) return "";
  const time = clock(plan.time, language);
  // Spanish says one o'clock in the singular: «a la 1:00 p. m.».
  const at = wordsIn(language, time.startsWith("1:") ? "days.at_1" : "days.at", { time });
  return wordsIn(language, next.away === 1 ? "days.see_tomorrow" : "days.see_on", { day: dayName(next.day, language), at });
}

/** What the student signs: «Voy a estudiar con Aule los lunes, miércoles y viernes.». */
export const promise = (days: readonly number[], language: unknown) =>
  wordsIn(language, "days.promise", { days: list(days.map((day) => wordsIn(language, `days.every_${day}`)), language) });
