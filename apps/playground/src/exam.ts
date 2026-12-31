// The diagnosis as an exam on the screen: the platform's sheet and result as the page draws them.
// Every call is the signed-in guardian's own. What is not a sheet or a result is no answer.

import { PlatformError, platform, platformFile } from "./session.ts";
import type { Settings } from "./config.ts";
import type { Visual } from "../web/src/board-types.ts";
import {
  EXAM_STATUS,
  type ExamPage, type ExamQuestion, type ExamReply, type ExamResult, type ExamSheet, type ExamStanding, type ExamWords,
} from "../web/src/contracts/exam.ts";

const MAX_TYPED_CHARS = 20;
const MAX_QUESTIONS = 100;
export const RECORDING_TYPE = "audio/mpeg";

type Fields = Record<string, unknown>;
const record = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** How the student's exam stands, from a platform whose diagnosis is one for them. */
export function standingOf(value: unknown): { exam: ExamStanding } | Record<string, never> {
  if (!record(value)) return {};
  const status = EXAM_STATUS.find((one) => one === value.status);
  return status ? { exam: { status, due: value.due === true, result: value.result === true } } : {};
}

/** The reply in what was sent: an option, a short text or neither; null when it is none of them. */
export function replyFrom(value: unknown): ExamReply | null {
  if (!record(value)) return null;
  const { choice, typed } = value;
  if (choice !== undefined && typed !== undefined) return null;
  if (choice !== undefined) return count(choice) ? { choice } : null;
  if (typed === undefined) return {};
  const text = typeof typed === "string" ? typed.trim() : "";
  return text && text.length <= MAX_TYPED_CHARS ? { typed: text } : null;
}

/** The question's number in what was sent, or null. */
export const questionFrom = (value: unknown) => (count(value) && value >= 1 && value <= MAX_QUESTIONS ? value : null);

function questionOf(value: unknown): ExamQuestion | null {
  if (!record(value) || questionFrom(value.n) === null || typeof value.text !== "string") return null;
  const options = list(value.options);
  if (!options.every((option) => typeof option === "string")) return null;
  return {
    n: value.n as number,
    text: value.text,
    // The page's renderer checks its kind, and leaves out a drawing it cannot make.
    figure: record(value.figure) && typeof value.figure.kind === "string" ? (value.figure as Visual) : null,
    options: options as string[],
    unit: typeof value.unit === "string" ? value.unit : "",
    keys: value.keys === "decimal" ? "decimal" : "text",
    audio: value.audio === true,
  };
}

function sheetOf(value: unknown): ExamSheet | null {
  if (!record(value) || typeof value.id !== "string") return null;
  const questions = list(value.questions).map(questionOf);
  if (!questions.length || questions.some((question) => question === null)) return null;
  const answers: Record<string, ExamReply> = {};
  for (const [n, sent] of Object.entries(record(value.answers) ? value.answers : {})) {
    const reply = replyFrom(sent);
    if (reply) answers[n] = reply;
  }
  return { id: value.id, questions: questions as ExamQuestion[], answers };
}

const wordsOf = (value: unknown): ExamWords | null =>
  record(value) && typeof value.es === "string" && typeof value.en === "string" ? { es: value.es, en: value.en } : null;

function resultOf(value: unknown): ExamResult | null {
  if (!record(value) || typeof value.id !== "string" || !count(value.right) || !count(value.total) || !record(value.level)) return null;
  const level = value.level.position;
  const levels = list(value.levels).map(wordsOf);
  if (!count(level) || level >= levels.length || levels.some((name) => name === null)) return null;
  const areas = list(value.areas).flatMap((area) => {
    const name = record(area) ? wordsOf(area.name) : null;
    return record(area) && name && count(area.right) && count(area.total) ? [{ name, right: area.right, total: area.total }] : [];
  });
  const before = record(value.before) && count(value.before.right) && count(value.before.total)
    ? { right: value.before.right, total: value.before.total } : null;
  return {
    id: value.id,
    grade: typeof value.grade === "string" ? value.grade : "",
    right: value.right,
    total: value.total,
    level,
    levels: levels as ExamWords[],
    areas,
    plan: list(value.plan).flatMap((topic) =>
      record(topic) && typeof topic.name === "string" && topic.name.trim() ? [{ name: topic.name, learned: topic.learned === true }] : []),
    review: questionFrom(value.review),
    againAt: typeof value.again_at === "string" ? value.again_at : null,
    before,
  };
}

function known<T>(value: T | null): T {
  if (value === null) throw new PlatformError("the platform sent no exam");
  return value;
}

const pathOf = (id: string) => `/v1/children/${encodeURIComponent(id)}/exam`;

/** The sheet the student has open and the result of the latest handed in. */
export async function readExam(settings: Settings, token: string, id: string): Promise<ExamPage> {
  const answer = await platform(settings, pathOf(id), undefined, token);
  const { open, finished } = record(answer) ? answer : {};
  return { open: open ? known(sheetOf(open)) : null, finished: finished ? known(resultOf(finished)) : null };
}

/** A new sheet for the student, or the one they have open. */
export async function startExam(settings: Settings, token: string, id: string): Promise<ExamSheet> {
  return known(sheetOf(await platform(settings, pathOf(id), {}, token)));
}

/**
 * Keeps a reply. `shown` is what the page sent with it for how long the question was in front of the
 * student: a whole number of milliseconds goes on to the platform, which keeps it with the reply and
 * shows it to no one, and anything else is left out. It is the page's own count: no reply waits for it.
 */
export async function answerExam(settings: Settings, token: string, exam: string, question: number, reply: ExamReply, shown?: unknown): Promise<{ kept: number }> {
  const body = count(shown) ? { ...reply, shown_ms: shown } : reply;
  await platform(settings, `/v1/exams/${encodeURIComponent(exam)}/answers/${question}`, body, token, "PUT");
  return { kept: question };
}

/** A question read aloud, where the platform has it recorded: the sound as it keeps it. */
export async function examRecording(settings: Settings, token: string, exam: string, question: number): Promise<Buffer> {
  const { type, bytes } = await platformFile(settings, `/v1/exams/${encodeURIComponent(exam)}/questions/${question}/audio`, token);
  if (type !== RECORDING_TYPE) throw new PlatformError("the platform sent no recording");
  return bytes;
}

export async function finishExam(settings: Settings, token: string, exam: string): Promise<ExamResult> {
  return known(resultOf(await platform(settings, `/v1/exams/${encodeURIComponent(exam)}/finish`, {}, token)));
}
