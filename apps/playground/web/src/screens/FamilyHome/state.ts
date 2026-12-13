import type { SessionFacts } from "../../contracts/student.ts";
import type { Plan, Student } from "../../account.ts";
import { store } from "../../store.ts";

type Home = {
  signedIn: boolean;
  name: string;
  plan?: Plan | null;
  students: Student[];
  sessions: ReadonlyMap<string, SessionFacts[]>;
};
export const familyHome = store<Home>({ signedIn: false, name: "", students: [], sessions: new Map() });
