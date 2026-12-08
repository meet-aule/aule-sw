import { store } from "../../store.ts";

export type HomeStudent = { id: string; name: string; interests?: string[]; note?: string };
type Home = {
  signedIn: boolean;
  name: string;
  team: boolean;
  plan?: unknown;
  students: HomeStudent[];
  sessions: ReadonlyMap<string, object[]>;
};
export const familyHome = store<Home>({ signedIn: false, name: "", team: false, students: [], sessions: new Map() });
