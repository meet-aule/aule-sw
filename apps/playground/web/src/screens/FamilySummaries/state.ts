import { store } from "../../store.ts";

// `session_id`: which session the summary is of, for a report of it (ai-report.ts).
type Review = { day: string; summary: string; next?: string; session_id?: string };
type Summaries = { name: string; phase: "idle" | "loading" | "ready" | "failed"; sessions: Review[]; revisit: string[]; ongoing: string[] };
export const summaries = store<Summaries>({ name: "", phase: "idle", sessions: [], revisit: [], ongoing: [] });
