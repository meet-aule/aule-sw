import { store } from "../../store.ts";

/**
 * `done`: it ended well, and Aule celebrates; `line`: when the next class is, for a student with class days;
 * `practised`: the skills of the session, or nothing.
 */
type End = { title: string; line: string; practised?: string; done?: boolean; action: string; onward: boolean; language?: string };
export const farewell = store<End>({ title: "", line: "", action: "", onward: false });
