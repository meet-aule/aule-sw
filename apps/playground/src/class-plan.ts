// The days a student has class with Aule: what the page sends, checked, and what the platform keeps, as
// the page draws it. The student's signature is only a date here. Their drawing never leaves the browser,
// so nothing in this file has a place for one.

import { PlatformError, platform } from "./session.ts";
import type { Settings } from "./config.ts";
import { WEEKDAYS, inHours, type ClassPlan } from "../web/src/contracts/class-plan.ts";

// The time zones in use, in minutes east of UTC.
const FURTHEST_WEST = -12 * 60;
const FURTHEST_EAST = 14 * 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Choice = { days: number[]; time?: string; utc_offset_minutes?: number };

/** Weekdays in `value`, sorted; null when any of it is not one or comes twice. */
function weekdays(value: unknown): number[] | null {
  if (!Array.isArray(value) || new Set(value).size !== value.length) return null;
  return value.every((day) => WEEKDAYS.includes(day)) ? [...value].sort((a, b) => a - b) : null;
}

/** The days and the hour in what the page sent, or null when it is not that. No days removes the plan. */
export function choiceFrom(body: Record<string, unknown>): Choice | null {
  const days = weekdays(body.days);
  if (!days?.length) return days && { days };
  const { time, utc_offset_minutes: offset } = body;
  if (typeof time !== "string" || !inHours(time)) return null;
  if (typeof offset !== "number" || !Number.isInteger(offset) || offset < FURTHEST_WEST || offset > FURTHEST_EAST) return null;
  return { days, time, utc_offset_minutes: offset };
}

/** The plan in what the platform said: null for none, and undefined from a platform that keeps no plans. */
export function planOf(value: unknown): ClassPlan | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const { days: sent, time, studied, signed_on: signed } = value as Record<string, unknown>;
  const days = weekdays(sent);
  if (!days?.length || typeof time !== "string" || !inHours(time)) return undefined;
  const isDate = (one: unknown): one is string => typeof one === "string" && DATE.test(one);
  return { days, time, studied: Array.isArray(studied) ? studied.filter(isDate) : [], signedOn: isDate(signed) ? signed : null };
}

const pathOf = (id: string) => `/v1/children/${encodeURIComponent(id)}/class_plan`;

/** The plan as the platform confirms it. One the page did not remove must come back whole. */
function confirmed(answer: unknown, removed = false) {
  const classPlan = planOf(answer) ?? null;
  if (!classPlan && !removed) throw new PlatformError("the platform sent no class plan");
  return { classPlan };
}

/** Keeps a student's days and hour, and with `reminders` whether the guardian is written to on those days. */
export async function savePlan(settings: Settings, token: string, id: string, choice: Choice, reminders?: boolean) {
  const kept = confirmed(await platform(settings, pathOf(id), choice, token, "PUT"), !choice.days.length);
  if (reminders !== undefined) await platform(settings, "/v1/me", { class_reminders: reminders }, token, "PUT");
  return kept;
}

/** Whether the platform wakes this browser of the guardian's on a day of class (web/src/class-notices.ts). */
export async function tellBrowser(settings: Settings, token: string, endpoint: string, on: boolean) {
  await platform(settings, "/v1/push/tokens", on ? { token: endpoint, platform: "web" } : { token: endpoint }, token, on ? "PUT" : "DELETE");
  return { on };
}

/** The student signed the days they have now: the platform keeps the date, and is sent nothing else. */
export async function signPlan(settings: Settings, token: string, id: string) {
  return confirmed(await platform(settings, `${pathOf(id)}/signature`, {}, token, "PUT"));
}
