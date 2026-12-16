import { call, say } from "../../api.ts";
import { t } from "../../i18n.ts";
import { interview } from "../../interview.ts";
import { current, go, setAccount } from "../../screens.ts";

/**
 * Saves the interview to the student's profile: their note, grade and likes.
 * Everything else is sent as the platform has it now, read first, the
 * consents above all: sent as read, they are answers that did not change, and
 * nothing is recorded for them (src/students.ts saveStudent).
 */
export async function saveInterview(interests: string[]) {
  const draft = interview.current;
  if (!draft) return;
  const { id, name, note, grade } = draft;
  const active = () => interview.current === draft && current() === "p07";
  say("");
  try {
    const student = await call("api/student/read", { student_id: id });
    if (!active()) return;
    await call("api/student/save", {
      student_id: id,
      name: student.name,
      grade,
      language: student.language,
      interests,
      tone: student.tone,
      note,
      ...(student.subjects ? { subjects: student.subjects } : {}),
      remembers: student.remembers,
      keeps_transcripts: student.keepsTranscripts,
      relationship: student.relationship,
    });
  } catch {
    if (active()) say(t("common.save_failed"));
    return;
  }
  // The home reads the account again as it shows; this only spares it a stale moment.
  if (!active()) return;
  const account = await call("api/account").catch(() => null);
  if (!active()) return;
  if (account?.signed_in) setAccount(account);
  go("home", { message: t("interview.thanks", { name }), tone: "info" });
}
