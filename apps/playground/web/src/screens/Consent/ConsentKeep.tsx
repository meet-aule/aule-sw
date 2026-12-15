import styles from "../../Playground.module.css";
// Figma: S13's Panel/Qué guardamos 1184:160, on a screen of its own after the consent (FIGMA.md D61): its
// one optional choice asked as two buttons of the same weight, Botón/Principal 160:1392, under
// Pregunta/Base 161:2101. Nothing is chosen for the parent (D5): either answer goes on to the name. The
// question names both things the answer keeps or not, what is learnt and the written conversations.
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { consent } from "../../consent.ts";
import { useT } from "../../hooks.ts";
import { go } from "../../screens.ts";

/** Keeps the parent's answer for the profile the name screen creates, and goes on to it. */
function answer(keep: boolean) {
  if (consent.get().permission !== "accepted") return;
  consent.set({ keep });
  go("p10-name");
}

export function ConsentKeep() {
  const t = useT();
  return (
    <div className="frame">
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p04-keep-title" tabIndex={-1} data-i18n="consent.keep_title">{t("consent.keep_title")}</h2>
          {/* What either answer is to: both buttons are described by it. */}
          <p className="question-help" id="keep-help">
            <strong data-i18n="consent.keep_optional">{t("consent.keep_optional")}</strong>{" "}
            <span data-i18n="consent.keep_learning">{t("consent.keep_learning")}</span>{" "}
            <strong data-i18n="consent.keep_written">{t("consent.keep_written")}</strong>{" "}
            <span data-i18n="consent.keep_session">{t("consent.keep_session")}</span>
          </p>
        </div>
        <div className={`${styles.consentCard} keep-card`}>
          <p className="small-help">
            <strong data-i18n="consent.keep_no_recordings">{t("consent.keep_no_recordings")}</strong>{" "}
            <span data-i18n="consent.keep_settings">{t("consent.keep_settings")}</span>
          </p>
          <a className="link" href="https://meetaule.com/legal/privacy" target="_blank" rel="noopener" data-i18n="consent.privacy">{t("consent.privacy")}</a>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="primary" id="keep-yes" aria-describedby="keep-help" onClick={() => answer(true)} data-i18n="consent.keep_yes">{t("consent.keep_yes")}</button>
        <button type="button" className="primary" id="keep-no" aria-describedby="keep-help" onClick={() => answer(false)} data-i18n="consent.keep_no">{t("consent.keep_no")}</button>
      </div>
    </div>
  );
}
