import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { useState } from "preact/hooks";
import { interview } from "../../interview.ts";
import { go } from "../../screens.js";
import { GRADES } from "../../steps.js";
import { useOnShow, useT } from "../../hooks.ts";

export function InterviewGrade() {
  const t = useT();
  const [selected, setSelected] = useState<string | null>(null);
  useOnShow("p06-grade", () => setSelected(interview.current?.grade ?? null));

  return (
    <div className="frame">
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <p className="question-step" data-i18n="interview.step_1">{t("interview.step_1")}</p>
          <h2 className="question-title" id="p06-grade-title" tabIndex={-1} data-i18n="interview.grade_title">{t("interview.grade_title")}</h2>
          <p className="question-help" data-i18n="interview.grade_help">{t("interview.grade_help")}</p>
        </div>
        <div className="controls">
          <div className="options two" id="grade-options">
            {GRADES.map(grade => (
              <button type="button" className="option" key={grade} data-grade={grade} data-i18n={`grade.${grade}`} aria-pressed={grade === selected}
                onClick={() => {
                  if (!interview.current) return;
                  interview.current.grade = grade;
                  go("p06");
                }}>{t(`grade.${grade}`)}</button>
            ))}
          </div>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="link" id="grade-skip" onClick={() => go("p06")} data-i18n="interview.skip">{t("interview.skip")}</button>
      </div>
    </div>
  );
}
