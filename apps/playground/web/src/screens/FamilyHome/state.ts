import type { SessionFacts } from "../../contracts/student.ts";
import type { Plan, Student } from "../../account.ts";
import { store } from "../../store.ts";

type Home = {
  signedIn: boolean;
  name: string;
  canResume: boolean;
  plan?: Plan | null;
  students: Student[];
  sessions: ReadonlyMap<string, SessionFacts[]>;
};
export const familyHome = store<Home>({ signedIn: false, name: "", canResume: false, students: [], sessions: new Map() });
