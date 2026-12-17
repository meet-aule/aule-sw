// Only submitted permission authorizes the name screen to create the profile.
// Before sign-in a registration draft can survive a reload (child-draft.ts).
import { NO_DRAFT, type Draft } from "./child-draft.ts";
import { store } from "./store.ts";

export const consent = store<Draft>(NO_DRAFT);
