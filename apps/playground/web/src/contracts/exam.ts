// The diagnosis as an exam on the screen, as the page and its server exchange it (the platform's exams).
import type { Visual } from "../board-types.ts";

/** An option marked, from 0, or an answer typed. Neither one is «No lo sé». */
export type ExamReply = { choice?: number; typed?: string };

/**
 * How long a question was in front of the student since the page last sent it, in whole
 * milliseconds. It goes beside a reply, as `shown_ms`, and comes back in nothing the page reads.
 */
export type ExamShown = number;

export type ExamQuestion = {
  /** Its number on the sheet, from 1. */
  n: number;
  text: string;
  figure: Visual | null;
  /** Empty for a question whose answer is typed. */
  options: string[];
  unit: string;
  /** The keys a phone shows for an answer that is typed. */
  keys: "decimal" | "text";
  /** Whether there is a recording of it read aloud to ask for. */
  audio: boolean;
};

export type ExamSheet = { id: string; questions: ExamQuestion[]; answers: Record<string, ExamReply> };

/** The package's words for a family, in the two languages of the page. */
export type ExamWords = { es: string; en: string };

/** A topic of the plan a diagnosis leaves, by the catalog's name, and whether the student has learned it since. */
export type PlanTopic = { name: string; learned: boolean };

export type ExamResult = {
  id: string;
  grade: string;
  right: number;
  total: number;
  /** The place of its level in `levels`, from 0. */
  level: number;
  levels: ExamWords[];
  areas: { name: ExamWords; right: number; total: number }[];
  /** What the student's classes work on next, in order. */
  plan: PlanTopic[];
  /** The question to go over with Aule; null when all went right. */
  review: number | null;
  /** From when the other form can be taken. */
  againAt: string | null;
  /** How many were right in the exam before this one, if there was one. */
  before: { right: number; total: number } | null;
};

export type ExamPage = { open: ExamSheet | null; finished: ExamResult | null };

export const EXAM_STATUS = ["not_started", "in_progress", "finished"] as const;

/** How a student's exam stands: `due` when it is what they do first, `result` when one was handed in. */
export type ExamStanding = { status: (typeof EXAM_STATUS)[number]; due: boolean; result: boolean };
