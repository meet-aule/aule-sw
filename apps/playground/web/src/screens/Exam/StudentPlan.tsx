import { useAccount } from "../../account.ts";
import { retryExam } from "../../exam.ts";
import { reviewExam, startPlanned } from "../../home.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { go } from "../../screens.ts";
import { payWords, startOf } from "../../steps.ts";
import { useStore } from "../../store.ts";
import { LearningPlan } from "./LearningPlan.tsx";
import { exam } from "./state.ts";

/** A student's learning plan, where the exam's email leads (FIGMA.md D97). */
export function StudentPlan() {
  const t = useT();
  const language = useLanguage();
  const { plan, students } = useAccount();
  const { student, phase, result } = useStore(exam);
  const known = students?.find((one) => one.id === student?.id);
  const start = known && startOf(plan, known);
  const pays = start && payWords(plan, start, language);
  // Free without a plan is one session about the exam (StudentRow.tsx).
  const goOn = pays ? { says: pays, act: () => go("billing") }
    : start === "session" ? { says: t("home.start"), act: startPlanned }
    : start === "diagnosis" && result?.review ? { says: t("exam.review"), act: reviewExam }
    : null;
  return (
    <div className="frame student-plan">
      <header className="screen-head">
        <button type="button" className="link" data-back="">{t("session.back")}</button>
      </header>
      <div className="screen-body">
        <h2 className="question-title" id="plan-title" tabIndex={-1}>{t(student ? "learning.of" : "screen.plan", { name: student?.name })}</h2>
        {result ? <LearningPlan topics={result.plan} student={known} />
          : <p className="exam-status" role="status" data-error={phase === "failed" || undefined}>{t(phase === "failed" ? "exam.failed" : "exam.loading")}</p>}
      </div>
      <div className="exam-foot">
        {phase === "failed" && <button type="button" className="copper-go" onClick={retryExam}>{t("exam.retry")}</button>}
        {result && goOn && <button type="button" className="copper-go" id="plan-go" onClick={goOn.act}>{goOn.says}</button>}
        {result && <button type="button" className="exam-quiet" id="plan-result" onClick={() => go("exam-result")}>{t("learning.result")}</button>}
      </div>
    </div>
  );
}
