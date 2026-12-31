import styles from "../../Playground.module.css";
import { WeekStrip } from "../ClassDays/WeekStrip.tsx";
import { StudentSketch } from "../../components/StudentSketch.tsx";
import { FamilyIcon as Icon } from "../../components/FamilyIcon.tsx";
import { openResult, startExam } from "../../exam.ts";
import { edit, gradeName, openSummaries, startStudy } from "../../home.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { countIn } from "../../i18n.ts";
import { go } from "../../screens.ts";
import { startOf } from "../../steps.ts";
import { firstMeetingLine, sessionLine } from "../../summaries.ts";
import type { SessionFacts } from "../../contracts/student.ts";
import type { Plan, Student } from "../../account.ts";

export function StudentRow({ student, index, plan, planDescription, sessions }: { student: Student; index: number; plan?: Plan | null; planDescription?: string; sessions: SessionFacts[] }) {
  const t = useT();
  const language = useLanguage();
  const named = { name: student.name };
  const start = startOf(plan, student);
  // Where the diagnosis is an exam, it comes first; the first meeting is then a session like any other.
  // One who has had sessions leads with a session, and has the exam beside it, where its result will be.
  const result = student.exam?.result === true;
  const pending = student.exam !== undefined && !result;
  // What is free without a plan is the exam itself.
  const due = pending && (start === "diagnosis" || (start === "session" && student.exam?.due === true));
  const offered = pending && !due && start === "session";
  // A sheet left halfway is told from one not begun.
  const paused = (due || offered) && student.exam?.status === "in_progress";
  const standing = student.exam ? (paused ? t("exam.paused") : "") : firstMeetingLine(student.firstMeeting, { language });
  const free = student.firstMeeting === "in_progress" ? "home.continue_free" : "home.start_free";
  // The card's days are the whole family's, so what leads to «Pagos» is named alike in every row.
  // With class days, the week takes the sessions' place; they stay in «Ver resúmenes».
  const recent = student.classPlan ? [] : sessions;
  const pays = start === "trial" ? countIn(language, "home.start_trial", plan?.card_trial_days ?? 0) : start === "plans" ? t("home.see_plans") : null;
  return (
    <li className={styles.studentRow} data-student={student.id}>
      <StudentSketch index={index} interest={student.remembers ? student.sketch : undefined} />
      <h3>{student.name}</h3>
      {student.grade && <small>{gradeName(student.grade)}</small>}
      <ul className="student-sessions" aria-label={t("summary.list", named)} hidden={!recent.length && !standing}>
        {standing && <li><b>{standing}</b></li>}
        {recent.map((facts, index) => {
          const { when, what } = sessionLine(facts, { language });
          return <li key={index}><b>{when}</b>{" "}<span>{what}</span></li>;
        })}
      </ul>
      <WeekStrip student={student} />
      <footer className="student-actions">
        <div className="student-main">
          {due ? <>
            <button type="button" className="student-go" data-exam="" aria-label={t(paused ? "exam.resume_of" : "exam.start_of", named)}
              onClick={() => void startExam(student)}>
              <span>{t(paused ? "exam.resume" : "exam.exam")}</span>
              <Icon><path d="M4 12h16m-6-6 6 6-6 6" /></Icon>
            </button>
            {start === "session" && <button type="button" className="student-more student-class" aria-label={t("exam.class_of", named)} onClick={() => void startStudy(student.id)}>{t("exam.class")}</button>}
          </> : start === "diagnosis" && result ? (
            // Free without a plan is the exam and one session about it.
            <button type="button" className="student-go" data-exam="" aria-label={t("exam.go_over_of", named)} onClick={() => void openResult(student)}>
              <span>{t("exam.go_over")}</span>
              <Icon><path d="M4 12h16m-6-6 6 6-6 6" /></Icon>
            </button>
          ) : <button type="button" className="student-go"
            aria-label={pays ? undefined : start === "diagnosis" ? t(`${free}_of`, named) : t("summary.start_with", named)}
            aria-disabled={start === "closed" || undefined} aria-describedby={planDescription}
            onClick={() => { if (pays) go("billing"); else if (start !== "closed") void startStudy(student.id); }}>
            <span>{pays ?? t(start === "diagnosis" ? free : "home.start")}</span>
            <Icon><path d="M4 12h16m-6-6 6 6-6 6" /></Icon>
          </button>}
          {(offered || (result && start !== "diagnosis")) && <button type="button" className="student-more student-exam"
            aria-label={t(result ? "exam.see_of" : paused ? "exam.continue_of" : "exam.start_of", named)} onClick={() => void (result ? openResult(student) : startExam(student))}>
            {t("exam.exam")}
          </button>}
        </div>
        <div className="student-links">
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
        </div>
      </footer>
    </li>
  );
}
