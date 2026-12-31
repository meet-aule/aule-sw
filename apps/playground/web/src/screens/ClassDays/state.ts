import type { Mascot } from "../../contracts/student.ts";
import type { ClassPlan } from "../../contracts/class-plan.ts";
import { UNSIGNED, type Signature } from "../../signature.ts";
import { store } from "../../store.ts";

/** The hour a family with no plan yet starts from. */
export const USUAL_TIME = "17:00";

type Days = {
  /** Whose days they are; null while neither screen can show. */
  student: { id: string; name: string; mascot?: Mascot } | null;
  /** The days as the platform has them, or null for none. */
  plan: ClassPlan | null;
  /** The screen the days were opened from, which they go back to. */
  from: "home" | "schedule" | "plan" | "exam-result";
  // What is on the days screen, until «Guardar».
  days: readonly number[];
  time: string;
  /** Whether the guardian is written to on those days; absent where the platform does not say. */
  reminders?: boolean;
  /** Whether this browser says when a class is about to start; absent where it cannot. Kept at once, without «Guardar». */
  notify?: boolean;
  /** What is on the promise's line, until «Firmar» and after it. */
  signature: Signature;
  signed: boolean;
  /** A save or a signature is on its way. */
  busy: boolean;
};
export const classDays = store<Days>({ student: null, plan: null, from: "home", days: [], time: USUAL_TIME, reminders: undefined, notify: undefined, signature: UNSIGNED, signed: false, busy: false });
