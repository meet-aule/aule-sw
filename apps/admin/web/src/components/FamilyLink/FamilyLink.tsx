// A family's name as a link to its page, or the name alone, as text, when the
// id is not a family's: only a family's id goes into a link.

import { FAMILY_ID } from "../../api.ts";
import { text } from "../../labels.ts";
import { english, ui } from "../../language.ts";

export function FamilyLink({ id, name }: { id: unknown; name: unknown }) {
  const shown = text(name || ui.unnamed);
  if (typeof id !== "string" || !FAMILY_ID.test(id)) return shown;
  return <a href={`/family?id=${id}${english ? "&lang=en" : ""}`}>{shown}</a>;
}
