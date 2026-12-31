import { store } from "../../store.ts";

/**
 * `done`: it ended well, and Aule celebrates; `next`: when the student's next class is, for one with class days;
 * `practised`: the skills of the session, or nothing.
 */
type End = { title: string; next: string; line: string; practised: string; done: boolean; action: string; onward: boolean; language?: string };
// The store merges changes. Reset every field when a new ending replaces the last one.
export const farewell = store<End>({
  title: "", line: "", next: "", practised: "", done: false, action: "", onward: false, language: undefined,
});
