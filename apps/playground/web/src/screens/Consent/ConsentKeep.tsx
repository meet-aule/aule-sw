import styles from "../../Playground.module.css";
// One optional decision after the initial permission (D5, D61). Neither button is preselected, nor the box on improving Aule ticked.
import { FamilyIcon } from "../../components/FamilyIcon.tsx";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { consent } from "../../consent.ts";
import { useT } from "../../hooks.ts";
import { go } from "../../screens.ts";
import { useStore } from "../../store.ts";

/** Keeps the parent's answer for the profile the name screen creates, and goes on to it. «Ahora no» is a no to all of it. */
function answer(keep: boolean) {
  if (consent.get().permission !== "accepted") return;
  consent.set(keep ? { keep } : { keep, improve: false });
  go("p10-name");
}

export function ConsentKeep() {
  const t = useT();
  const { improve } = useStore(consent);
  return (
    <div className="frame keep-frame">
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <h2 className="question-title" id="p04-keep-title" tabIndex={-1} data-i18n="consent.keep_title">{t("consent.keep_title")}</h2>
        <div className="keep-details" id="keep-help">
          <p>
            <FamilyIcon><path d="M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14" /></FamilyIcon>
            <span data-i18n="consent.keep_learning">{t("consent.keep_learning")}</span>
          </p>
          <p>
            <FamilyIcon><path d="M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-5 3v-3a3 3 0 0 1-2-3V7a3 3 0 0 1 3-3ZM8 9h8m-8 4h5" /></FamilyIcon>
            <span data-i18n="consent.keep_written">{t("consent.keep_written")}</span>
          </p>
        </div>
        <div className="keep-note small-help">
          <label className="check">
            <input type="checkbox" id="keep-improve" checked={improve === true} onChange={(event) => consent.set({ improve: event.currentTarget.checked })} />
            <span className="box" aria-hidden="true"></span>
            <span data-i18n="consent.improve">{t("consent.improve")}</span>
          </label>
          <p id="keep-settings" data-i18n="consent.keep_settings">{t("consent.keep_settings")}</p>
          <a className="link" href="https://meetaule.com/legal/privacy" target="_blank" rel="noopener" data-i18n="consent.privacy">{t("consent.privacy")}</a>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="primary" id="keep-yes" aria-describedby="keep-help keep-settings" onClick={() => answer(true)} data-i18n="consent.keep_yes">{t("consent.keep_yes")}</button>
        <button type="button" className="secondary" id="keep-no" aria-describedby="keep-help keep-settings" onClick={() => answer(false)} data-i18n="consent.keep_no">{t("consent.keep_no")}</button>
      </div>
    </div>
  );
}
