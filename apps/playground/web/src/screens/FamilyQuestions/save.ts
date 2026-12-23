import { call, say } from "../../api.ts";
import { FAMILY_ANSWERS, type FamilyAnswer } from "../../contracts/family-words.ts";
import { t } from "../../i18n.ts";
import { finishInterview, interview } from "../../interview.ts";
import { playClip } from "../../question-voice.ts";
import { current, getAccount, setAccount } from "../../screens.ts";

/**
 * Leaves the questions at `question`. What the family told in the others is
 * kept, never what is in the one it skips; changing what it told before, it
 * leaves everything as it was.
 */
export async function skipInterview(question: FamilyAnswer) {
  const { current: draft, again } = interview.get();
  const others = FAMILY_ANSWERS.some(one => one !== question && draft?.[one].trim());
  return others && !again ? saveInterview(question) : finishInterview();
}

/** Writes the answers, but the one skipped: nothing said or typed is kept before this. */
export async function saveInterview(skipped?: FamilyAnswer) {
  const { current: draft, saving } = interview.get();
  if (!draft || saving) return;
  const active = () => interview.get().current === draft && (current() ?? "").startsWith("family-");
  interview.set({ saving: true });
  say("");
  try {
    const { id } = draft;
    const kept = { about: draft.about, hopes: draft.hopes, care: draft.care, ...(skipped ? { [skipped]: "" } : {}) };
    await call("api/student/words", { student_id: id, ...kept });
    if (!active()) return;
    const told = FAMILY_ANSWERS.some(question => kept[question].trim());
    const account = getAccount();
    setAccount({ ...account, students: account.students?.map(student => student.id === id ? { ...student, told } : student) });
    await finishInterview();
    // The session history can take a moment. Play only on the resulting screen.
    if (["a04", "a05"].includes(current() ?? "")) playClip("thanks");
  } catch {
    if (active()) say(t("common.save_failed"));
  } finally {
    if (interview.get().current === draft) interview.set({ saving: false });
  }
}
