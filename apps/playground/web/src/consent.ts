// Per-tab answers for adding one child. Only submitting the checked permission
// authorizes the name screen to create the profile. The tab keeps a copy of
// them until the child is made (child-draft.ts, as onboarding.ts wires it).
import { NO_DRAFT, type Draft } from "./child-draft.ts";
import { store } from "./store.ts";

export const consent = store<Draft>(NO_DRAFT);
