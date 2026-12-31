import type { Account, Tier } from "./account.ts";
import type { ClassPlan } from "./contracts/class-plan.ts";
import type { ExamPage, ExamResult, ExamSheet } from "./contracts/exam.ts";
import type { Known, SessionFacts, Student, SummaryPage } from "./contracts/student.ts";

export type SaleTier = Tier & { name: string };
export type Billing = {
  tiers?: SaleTier[];
  price_cents?: number;
  subscription?: { status: string; amount_cents?: number; cancelled_at?: string | null; trial_days?: number | null } | null;
  /** The free days buying now would carry: before a card's first charge, or to have a month's money back. */
  trial_days?: number | null;
  /** Until when the month paid at once can be given back; null once it was asked for. */
  refund_until?: string | null;
  /** The money was asked back in time and has not been given back yet. */
  refund_pending?: boolean;
  included_until?: string | null;
  paid_until?: string | null;
  waitlist?: boolean;
  free_access?: boolean;
  available?: boolean;
  payments?: { status: string; currency: string; amount_cents: number; approved_at?: string | null }[];
  devices?: { id: string; activated_at?: string | null; included_months: number }[];
};

type Replies = {
  "api/account": Account;
  "api/signin": Account;
  "api/signin/email/verify": Account;
  "api/student": Pick<Student, "id" | "name">;
  "api/student/read": Student;
  "api/student/save": Student;
  "api/student/known": Known;
  "api/student/memories": Pick<Known, "memories" | "memoryNext">;
  "api/student/sessions": { sessions: SessionFacts[] };
  "api/student/days": { classPlan: ClassPlan | null };
  "api/student/days/sign": { classPlan: ClassPlan | null };
  "api/student/exam": ExamPage;
  "api/student/exam/start": ExamSheet;
  "api/student/exam/finish": ExamResult;
  "api/session/recovery": { available: false } | { available: true; student_id: string; session_id: string };
  "api/billing": Billing;
  "api/billing/refresh": Billing;
};

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** What the page's server answers, as it comes: `call` reads it as JSON, a recording is its sound. */
export const ask = (path: string, body?: unknown) => fetch(path, {
  method: body === undefined ? "GET" : "POST",
  headers: body === undefined ? {} : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

// The server constructs the student profile and session facts. Check the response
// envelope here so an invalid success cannot become a fresh family account.
export function call(path: "api/student/known", body: { student_id: string; scope: "summaries" }): Promise<SummaryPage>;
export function call<Path extends keyof Replies>(path: Path, body?: unknown): Promise<Replies[Path]>;
export function call(path: string, body?: unknown): Promise<Record<string, unknown>>;
export async function call(path: string, body?: unknown): Promise<unknown> {
  const response = await ask(path, body);
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(record(answer) && typeof answer.error === "string" ? answer.error : "failed");
  if (!record(answer)) throw new Error("failed");
  if (path === "api/account" || path === "api/signin" || path === "api/signin/email/verify") {
    if (typeof answer.signed_in !== "boolean") throw new Error("failed");
  }
  return answer;
}

/** Writes the message line: an error unless `tone` is "info"; nothing hides it. */
export function say(text: string, tone = "error") {
  const message = document.getElementById("message");
  if (!message) return;
  message.textContent = text;
  message.hidden = !text;
  message.dataset.tone = tone;
}
