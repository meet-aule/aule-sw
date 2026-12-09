import styles from "../../Playground.module.css";
import { describe, edit, openSummaries, study } from "../../home.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { sessionLine } from "../../summaries.ts";
import type { SessionFacts } from "../../contracts/student.ts";
import type { Student } from "../../account.ts";

export function StudentRow({ student, open, sessions }: { student: Student; open: boolean; sessions: SessionFacts[] }) {
  const t = useT();
  const language = useLanguage();
  const named = { name: student.name };
  return (
    <li className={styles.studentRow} data-student={student.id}>
      <button type="button" className="student-go" aria-disabled={!open || undefined} onClick={() => { if (open) study(student.id); }}>
        <b>{t("summary.start_with", named)}</b><small>{describe(student) || t("home.unconfigured")}</small>
      </button>
      <button type="button" className="small" aria-label={t("home.configure_of", named)} onClick={() => edit(student)}>{t("home.configure")}</button>
      <ul className="student-sessions" aria-label={t("summary.list", named)} hidden={!sessions.length}>
        {sessions.map((facts, index) => {
          const { when, what } = sessionLine(facts, { language });
          return <li key={index}><b>{when}</b>{" "}<span>{what}</span></li>;
        })}
      </ul>
      <button type="button" className="link student-summaries" aria-label={t("summary.see_summaries_of", named)}
        onClick={() => openSummaries(student)}>{t("summary.see_summaries")}</button>
      {!student.interests?.length && !student.note &&
        <button type="button" className="link student-interview" data-interview={student.id}>{t("home.interview", named)}</button>}
    </li>
  );
}
