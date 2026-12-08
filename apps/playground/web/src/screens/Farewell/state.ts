import { store } from "../../store.ts";

type End = { title: string; line: string; action: string; onward: boolean; language?: string };
export const farewell = store<End>({ title: "", line: "", action: "", onward: false });
