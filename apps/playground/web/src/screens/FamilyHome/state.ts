import type { SessionFacts } from "../../contracts/student.ts";
import type { Plan, Student } from "../../account.ts";
import { store } from "../../store.ts";
import type { Heading } from "./heading.ts";

type Home = {
  signedIn: boolean;
  name: string;
  heading?: Heading;
  plan?: Plan | null;
  students: Student[];
  sessions: ReadonlyMap<string, SessionFacts[]>;
};
export const familyHome = store<Home>({ signedIn: false, name: "", heading: undefined, students: [], sessions: new Map() });
