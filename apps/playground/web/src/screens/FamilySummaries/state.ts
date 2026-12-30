import { store } from "../../store.ts";

// `session_id`: which session the summary is of, for a report of it (ai-report.ts).
type Review = { day: string; summary: string; next?: string; session_id?: string };
type Summaries = {
  name: string;
  phase: "idle" | "loading" | "ready" | "failed";
  notice: "" | "summaries_pending" | "summaries_delayed" | "summaries_updated";
  sessions: Review[];
  reinforce: string[];
  revisit: string[];
  ongoing: string[];
};
export const summaries = store<Summaries>({
  name: "", phase: "idle", notice: "", sessions: [], reinforce: [], revisit: [], ongoing: [],
});
