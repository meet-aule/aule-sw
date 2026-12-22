import { call, say } from "../../api.ts";
import { FAMILY_ANSWERS } from "../../contracts/family-words.ts";
import { t } from "../../i18n.ts";
import { finishInterview, interview } from "../../interview.ts";
import { playClip } from "../../question-voice.ts";
import { current, getAccount, setAccount } from "../../screens.ts";

/** Only the final button writes: nothing said or typed is kept before it. */
export async function saveInterview() {
  const { current: draft, saving } = interview.get();
  if (!draft || saving) return;
  const active = () => interview.get().current === draft && current() === "family-care";
  interview.set({ saving: true });
  say("");
  try {
    const { id, about, hopes, care } = draft;
    await call("api/student/words", { student_id: id, about, hopes, care });
    if (!active()) return;
    const told = FAMILY_ANSWERS.some(question => draft[question].trim());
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
