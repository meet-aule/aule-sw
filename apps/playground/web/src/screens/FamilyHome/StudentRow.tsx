import styles from "../../Playground.module.css";
import { StudentSketch } from "../../components/StudentSketch.tsx";
import { FamilyIcon as Icon } from "../../components/FamilyIcon.tsx";
import { edit, gradeName, openSummaries, startStudy } from "../../home.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { firstMeetingLine, sessionLine } from "../../summaries.ts";
import type { SessionFacts } from "../../contracts/student.ts";
import type { Student } from "../../account.ts";

export function StudentRow({ student, index, open, planDescription, sessions }: { student: Student; index: number; open: boolean; planDescription?: string; sessions: SessionFacts[] }) {
  const t = useT();
  const language = useLanguage();
  const named = { name: student.name };
  const meeting = firstMeetingLine(student.firstMeeting, { language });
  return (
    <li className={styles.studentRow} data-student={student.id}>
      <StudentSketch index={index} interest={student.remembers ? student.sketch : undefined} />
      <h3>{student.name}</h3>
      {student.grade && <small>{gradeName(student.grade)}</small>}
      <ul className="student-sessions" aria-label={t("summary.list", named)} hidden={!sessions.length && !meeting}>
        {meeting && <li><b>{meeting}</b></li>}
        {sessions.map((facts, index) => {
          const { when, what } = sessionLine(facts, { language });
          return <li key={index}><b>{when}</b>{" "}<span>{what}</span></li>;
        })}
      </ul>
      <footer className="student-actions">
        <button type="button" className="student-go" aria-label={t("summary.start_with", named)}
          aria-disabled={!open || undefined} aria-describedby={planDescription}
          onClick={() => { if (open) void startStudy(student.id); }}>
          <span>{t("home.start")}</span>
          <Icon><path d="M4 12h16m-6-6 6 6-6 6" /></Icon>
        </button>
        <button type="button" className="student-summaries" aria-label={t("summary.see_summaries_of", named)}
          onClick={() => openSummaries(student)}>
          <Icon><path d="M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3" /></Icon>
          {t("summary.see_summaries")}
        </button>
        <button type="button" className="student-settings" aria-label={t("home.configure_of", named)}
          title={t("home.configure_of", named)} onClick={() => edit(student)}>
          <Icon><path d="M4 7h3m4 0h9M4 17h9m4 0h3" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></Icon>
          <span>{t("home.configure")}</span>
        </button>
      </footer>
    </li>
  );
}
