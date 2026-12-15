import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { VoiceQuestion, useVoiceQuestion } from "../../components/VoiceQuestion/VoiceQuestion.tsx";
import { useState } from "preact/hooks";
import { interview } from "../../interview.ts";
import { go } from "../../screens.ts";
import { GRADES } from "../../steps.ts";
import { useOnShow, useT } from "../../hooks.ts";

export function InterviewGrade() {
  const t = useT();
  const [selected, setSelected] = useState<string | null>(null);
  const voice = useVoiceQuestion("grade");
  const suggestion = voice.answer?.grade;
  useOnShow("p06-grade", () => setSelected(interview.current?.grade ?? null));

  function choose(grade: string) {
    if (!interview.current) return;
    interview.current.grade = grade;
    go("p06");
  }

  return (
    <div className={`frame ${styles.interview}`}>
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <p className="question-step" data-i18n="interview.step_1">{t("interview.step_1")}</p>
          <h2 className="question-title" id="p06-grade-title" tabIndex={-1} data-i18n="interview.grade_title">{t("interview.grade_title")}</h2>
          <p className="question-help" data-i18n={selected && !voice.enabled ? "interview.grade_current" : "interview.grade_help"}>
            {t(selected && !voice.enabled ? "interview.grade_current" : "interview.grade_help")}
          </p>
          <VoiceQuestion voice={voice}>
            {suggestion ? (
              <button type="button" className="primary" id="voice-grade" onClick={() => choose(suggestion)}>
                {t("voice.grade", { grade: t(`grade.${suggestion}`) })}
              </button>
            ) : <p className="small-help">{t("voice.choose")}</p>}
          </VoiceQuestion>
        </div>
        <div className="controls">
          <div className="options two" id="grade-options">
            {GRADES.map(grade => (
              <button type="button" className="option" key={grade} data-grade={grade} data-i18n={`grade.${grade}`} aria-pressed={!voice.answer && grade === selected}
                onClick={() => choose(grade)}>{t(`grade.${grade}`)}</button>
            ))}
          </div>
          <div className={styles.screenFoot}>
            <button type="button" className="link" id="grade-skip" onClick={() => go("p06")} data-i18n="interview.skip">{t("interview.skip")}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
