import styles from "../../Playground.module.css";
import { StudentSketch } from "../../components/StudentSketch.tsx";
import { edit, gradeName, openSummaries, startStudy } from "../../home.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { sessionLine } from "../../summaries.ts";
import type { SessionFacts } from "../../contracts/student.ts";
import type { Student } from "../../account.ts";

export function StudentRow({ student, index, open, sessions }: { student: Student; index: number; open: boolean; sessions: SessionFacts[] }) {
  const t = useT();
  const language = useLanguage();
  const named = { name: student.name };
  return (
    <li className={styles.studentRow} data-student={student.id}>
      <div className="student-identity">
        <div>
          <h3>{student.name}</h3>
          {student.grade && <p>{gradeName(student.grade)}</p>}
        </div>
        <StudentSketch index={index} interest={student.remembers ? student.sketch : undefined} />
      </div>
      <ul className="student-sessions" role="list" aria-label={t("summary.list", named)} hidden={!sessions.length}>
        {sessions.map((facts, index) => {
          const { when, what } = sessionLine(facts, { language });
          return <li key={index}><b>{when}</b>{" "}<span>{what}</span></li>;
        })}
      </ul>
      <div className="student-actions">
        <button type="button" className="student-go" aria-label={t("summary.start_with", named)}
          aria-disabled={!open || undefined} aria-describedby={open ? undefined : "home-plan-status"}
          onClick={() => { if (open) void startStudy(student.id); }}>
          {t("home.start")}
        </button>
        <button type="button" className="student-summaries" aria-label={t("summary.see_summaries_of", named)}
          onClick={() => openSummaries(student)}>
          {t("summary.see_summaries")}
        </button>
        <button type="button" className="student-settings" aria-label={t("home.configure_of", named)}
          title={t("home.configure_of", named)} onClick={() => edit(student)}>
          <span>{t("home.configure")}</span>
        </button>
      </div>
    </li>
  );
}
