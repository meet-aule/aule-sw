import { teachingResource, type TeachingSource } from "./teaching-resources.ts";

// Only the public sheet ID crosses sign-in, never the student or an edited topic.
const KEY = "aule.practice";

interface PracticeTab {
  location: Pick<Location, "href">;
  history: Pick<History, "state" | "replaceState">;
  sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

/** A sheet selected in this tab is offered to the first student the family chooses. */
export function linkedPractice(page: PracticeTab, resources: readonly TeachingSource[]) {
  const address = new URL(page.location.href);
  const linked = address.searchParams.getAll("practice");
  let id = linked.length === 1 ? linked[0] : null;
  try {
    if (!linked.length) id = page.sessionStorage.getItem(KEY);
    if (id !== null && teachingResource(resources, id, "es")) page.sessionStorage.setItem(KEY, id);
    else page.sessionStorage.removeItem(KEY);
  } catch {
    // A blocked store still allows a sheet to be used in this visit.
  }
  if (linked.length) {
    address.searchParams.delete("practice");
    page.history.replaceState(page.history.state, "", address);
  }
  return (language?: string) => {
    const sheet = teachingResource(resources, id, language);
    id = null;
    try {
      page.sessionStorage.removeItem(KEY);
    } catch {
      // Nothing in this tab's memory can offer it again.
    }
    return sheet;
  };
}

/** Only the authored question may select guided practice in place of the generic fractions bank. */
export function matchesPractice(
  resources: readonly TeachingSource[],
  id: unknown,
  language: string,
  objective?: { kind: string; subject: string; due: string | null; topic: string },
) {
  if (objective?.kind !== "explore" || objective.subject !== "matematica" || objective.due !== null) return false;
  const sheet = teachingResource(resources, id, language);
  return sheet !== null && objective.topic === sheet.practiceTopic;
}
