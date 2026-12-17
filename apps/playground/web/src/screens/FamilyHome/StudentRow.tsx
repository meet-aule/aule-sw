import styles from "../../Playground.module.css";
import { interestInk, StudentSketch } from "../../components/StudentSketch.tsx";
import { interestName } from "../../interests.ts";
import { FamilyIcon as Icon } from "../../components/FamilyIcon.tsx";
import { describe, edit, openSummaries, startStudy } from "../../home.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { sessionLine } from "../../summaries.ts";
import type { SessionFacts } from "../../contracts/student.ts";
import type { Student } from "../../account.ts";

export function StudentRow({ student, index, open, sessions }: { student: Student; index: number; open: boolean; sessions: SessionFacts[] }) {
  const t = useT();
  const language = useLanguage();
  const named = { name: student.name };
  const details = describe(student);
  const favorite = student.interests?.[0];
  return (
    <li className={styles.studentRow} data-student={student.id} data-ink={interestInk(favorite)}>
      <StudentSketch index={index} interest={favorite} />
      <h3>{student.name}</h3>
      {details && <small>{details}</small>}
      {favorite && <p className="student-favorite">
        <Icon><path d="m12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z" /></Icon>
        {interestName(favorite)}
      </p>}
      <ul className="student-sessions" aria-label={t("summary.list", named)} hidden={!sessions.length}>
        {sessions.map((facts, index) => {
          const { when, what } = sessionLine(facts, { language });
          return <li key={index}><b>{when}</b>{" "}<span>{what}</span></li>;
        })}
      </ul>
      <footer className="student-actions">
        <button type="button" className="student-go" aria-label={t("summary.start_with", named)}
          aria-disabled={!open || undefined} aria-describedby={open ? undefined : "plan-line"}
          onClick={() => { if (open) void startStudy(student.id); }}>
          <span>{t("home.start")}</span>
          <Icon><path d="M4 12h16m-6-6 6 6-6 6" /></Icon>
        </button>
        <button type="button" className="student-summaries" aria-label={t("summary.see_summaries_of", named)}
          onClick={() => openSummaries(student)}>
          <Icon><path d="M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3" /></Icon>
          {t("summary.see_summaries")}
        </button>
        <button type="button" aria-label={t("home.configure_of", named)} onClick={() => edit(student)}>
          <Icon><path d="M4 7h3m4 0h9M4 17h9m4 0h3" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></Icon>
          {t("home.configure")}
        </button>
      </footer>
    </li>
  );
}
