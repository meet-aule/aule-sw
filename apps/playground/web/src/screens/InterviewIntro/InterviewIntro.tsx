import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { useT } from "../../hooks.ts";
import { go } from "../../screens.js";

export function InterviewIntro() {
  const t = useT();
  return (
    <div className="frame">
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p05-title" tabIndex={-1} data-i18n="interview.title">{t("interview.title")}</h2>
          <p className="question-help"><span data-i18n="interview.intro">{t("interview.intro")}</span><br /><span data-i18n="interview.intro_more">{t("interview.intro_more")}</span></p>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="link" id="interview-later" onClick={() => go("home")} data-i18n="interview.later">{t("interview.later")}</button>
        <button type="button" className="primary" id="interview-start" onClick={() => go("p06-grade")} data-i18n="interview.start">{t("interview.start")}</button>
      </div>
    </div>
  );
}
