import { call, say } from "../../api.ts";
import { t } from "../../i18n.ts";
import { finishInterview, interview } from "../../interview.ts";
import { playClip } from "../../question-voice.ts";
import { current, getAccount, setAccount } from "../../screens.ts";

/** Only the final button writes. The server keeps the rest of the current profile. */
export async function saveInterview() {
  const { current: draft, saving } = interview.get();
  if (!draft || saving) return;
  const active = () => interview.get().current === draft && current() === "family-tone";
  interview.set({ saving: true });
  say("");
  try {
    const saved = await call("api/student/save", {
      student_id: draft.id,
      scope: "preferences",
      interests: draft.interests,
      note: draft.goals.map(goal => `${t(`goal.${goal}`)}.`).join(" "),
      tone: draft.tone,
    });
    if (!active()) return;
    const account = getAccount();
    setAccount({ ...account, students: account.students?.map(student => student.id === draft.id ? saved : student) });
    await finishInterview();
    // The session history can take a moment. Play only on the resulting screen.
    if (["a02", "a04", "a05"].includes(current() ?? "")) playClip("thanks");
  } catch {
    if (active()) say(t("common.save_failed"));
  } finally {
    if (interview.get().current === draft) interview.set({ saving: false });
  }
}
