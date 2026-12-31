import type { ExamWords } from "../../contracts/exam.ts";
import { openDays } from "../../days.ts";
import { retryExam, startExam } from "../../exam.ts";
import { gradeName, reviewExam } from "../../home.ts";
import { useAccount } from "../../account.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { go } from "../../screens.ts";
import { useStore } from "../../store.ts";
import { exam } from "./state.ts";

export function ExamResult() {
  const t = useT();
  const language = useLanguage();
  const { student, phase, result } = useStore(exam);
  const say = (words: ExamWords) => (language === "en" ? words.en : words.es);
  const noDays = useAccount().students?.find((one) => one.id === student?.id)?.classPlan === null;
  const again = result?.againAt && Date.parse(result.againAt) <= Date.now();
  return (
    <div className="frame exam-frame">
      <header className="screen-head">
        <div className="head-row">
          <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
          <button type="button" className="link" id="exam-home" onClick={() => go("home", { replace: true, fresh: true, direction: "back" })}>{t("exam.home")}</button>
        </div>
      </header>
      <div className="exam-says">
        {result && <p className="exam-course">{t("exam.course", { grade: gradeName(result.grade) })}</p>}
        <h2 className="question-title" id="exam-result-title" tabIndex={-1}>
          {result && student ? t(`exam.level_${result.level}`, { name: student.name }) : t("screen.exam-result")}
        </h2>
        {result && <p>{t("exam.right", { right: result.right, total: result.total })}</p>}
        {result?.before && <p>{t("exam.before", { right: result.before.right, total: result.before.total })}</p>}
      </div>
      {result ? <>
        <ol className="exam-levels" aria-label={t("exam.levels")}>
          {result.levels.map((name, index) => (
            <li key={index} aria-current={index === result.level || undefined} data-level={index < result.level ? "past" : undefined}>
              <span className={index > 0 && index < result.levels.length - 1 ? "sr-only" : undefined}>{say(name)}</span>
            </li>
          ))}
        </ol>
        {result.reinforce.length > 0 && (
          <section className="exam-reinforce">
            <h3>{t("exam.reinforce")}</h3>
            <ol lang="es">{result.reinforce.map(skill => <li key={skill}>{skill}</li>)}</ol>
          </section>
        )}
        {(result.review !== null || again || noDays) && (
          <div className="exam-foot">
            {result.review !== null && <button type="button" className="copper-go" id="exam-review" onClick={reviewExam}>{t("exam.review")}</button>}
            {again && student && <button type="button" className="exam-quiet" id="exam-again" onClick={() => void startExam(student)}>{t("exam.again")}</button>}
            {noDays && student && <button type="button" className="exam-quiet" id="exam-days" onClick={() => openDays(student.id)}>{t("days.choose")}</button>}
          </div>
        )}
        <section className="exam-detail">
          <h3>{t("exam.areas")}</h3>
          <ul className="exam-areas">
            {result.areas.map((area, index) => (
              <li key={index}>
                <span>{say(area.name)}</span>
                <span className="exam-dots" aria-hidden="true">
                  {Array.from({ length: area.total }, (_, dot) => <i key={dot} data-right={dot < area.right || undefined}></i>)}
                </span>
                <span className="sr-only">{t("exam.of", { n: area.right, total: area.total })}</span>
              </li>
            ))}
          </ul>
        </section>
        <p className="exam-note">{t("exam.note")}</p>
      </> : (
        <>
          <p className="exam-status" role="status" data-error={phase === "failed" || undefined}>{t(phase === "failed" ? "exam.failed" : "exam.loading")}</p>
          {phase === "failed" && <div className="exam-foot"><button type="button" className="copper-go" onClick={retryExam}>{t("exam.retry")}</button></div>}
        </>
      )}
    </div>
  );
}
