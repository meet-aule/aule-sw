import styles from "../../Playground.module.css";
// Figma: S13 · Dos casillas 1185:1107 / 1185:1140, its consent box alone: Panel/Qué guardamos 1184:160,
// the optional choice, is the next screen's (ConsentKeep.tsx, FIGMA.md D61).
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { consent } from "../../consent.ts";
import { useOnShow, useT } from "../../hooks.ts";
import { locale } from "../../i18n.ts";
import { getAccount, go } from "../../screens.ts";
import { useStore } from "../../store.ts";

export function Consent() {
  const t = useT();
  const { permission } = useStore(consent);
  useOnShow("p04", () => {
    if (consent.get().permission !== "accepted") consent.set({ permission: "unchecked", keep: null });
  });
  return (
    <form className="frame" id="consent-form" noValidate autoComplete="off" onSubmit={(event) => {
      event.preventDefault();
      if (consent.get().permission === "unchecked") return;
      // The language the consent was just read in goes with the answers, whatever the page says later. Given
      // signed out, the draft outlives a signed-out reload; given signed in, it ends with the session (onboarding.ts).
      consent.set({ permission: "accepted", locale: locale(), begunSignedOut: getAccount().signed_in !== true });
      go("p04-keep");
    }}>
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p04-title" tabIndex={-1} data-i18n="consent.title">{t("consent.title")}</h2>
          <p className="question-help" data-i18n="consent.help">{t("consent.help")}</p>
        </div>
        <div className="controls">
          <label className={`${styles.consentCard} check`}>
            <input type="checkbox" id="consent" checked={permission !== "unchecked"} onChange={(event) => {
              consent.set({ permission: event.currentTarget.checked ? "checked" : "unchecked" });
            }} />
            <span className="box" aria-hidden="true"></span>
            <span>
              <span data-i18n="consent.agree_guardian">{t("consent.agree_guardian")}</span>{" "}
              <strong data-i18n="consent.agree_voice">{t("consent.agree_voice")}</strong>{" "}
              <span data-i18n="consent.agree_camera">{t("consent.agree_camera")}</span>{" "}
              <strong data-i18n="consent.agree_notebook">{t("consent.agree_notebook")}</strong>{" "}
              <span data-i18n="consent.agree_purpose">{t("consent.agree_purpose")}</span>
            </span>
          </label>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="submit" className="primary" id="consent-ok" disabled={permission === "unchecked"} data-i18n="consent.ok">{t("consent.ok")}</button>
      </div>
    </form>
  );
}
