import { store } from "../../store.ts";

type Review = { day: string; summary: string; next?: string };
type Summaries = { name: string; phase: "idle" | "loading" | "ready" | "failed"; sessions: Review[]; revisit: string[]; ongoing: string[] };
export const summaries = store<Summaries>({ name: "", phase: "idle", sessions: [], revisit: [], ongoing: [] });
