// Figma: S13 · Dos casillas 1185:1107 / 1185:1140, with Panel/Qué guardamos 1184:160.
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { consent } from "../../consent.ts";
import { useOnShow, useT } from "../../hooks.ts";
import { go } from "../../screens.js";
import { useStore } from "../../store.ts";

export function Consent() {
  const t = useT();
  const { permission, keep, expanded } = useStore(consent);
  useOnShow("p04", () => {
    if (consent.get().permission !== "accepted") consent.set({ permission: "unchecked", keep: false });
  });
  return (
    <form className="frame" id="consent-form" noValidate autoComplete="off" onSubmit={(event) => {
      event.preventDefault();
      if (consent.get().permission === "unchecked") return;
      consent.set({ permission: "accepted" });
      go("p10-name");
    }}>
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p04-title" tabIndex={-1} data-i18n="consent.title">{t("consent.title")}</h2>
          <p className="question-help" data-i18n="consent.help">{t("consent.help")}</p>
        </div>
        <div className="controls">
          <label className="check boxed">
            <input type="checkbox" id="consent" checked={permission !== "unchecked"} onChange={(event) => {
              consent.set({ permission: event.currentTarget.checked ? "checked" : "unchecked" });
            }} />
            <span className="box" aria-hidden="true"></span>
            <span data-i18n="consent.agree">{t("consent.agree")}</span>
          </label>
          <div className="keep-card">
            <button type="button" className="link" id="keep-toggle" aria-expanded={expanded} aria-controls="keep-panel"
              data-i18n="consent.keep_toggle" onClick={() => consent.set({ expanded: !expanded })}>{t("consent.keep_toggle")}</button>
            <div className="keep-panel" id="keep-panel" hidden={!expanded}>
              <label className="check">
                <input type="checkbox" id="keep" checked={keep} onChange={(event) => consent.set({ keep: event.currentTarget.checked })} />
                <span className="box" aria-hidden="true"></span>
                <span data-i18n="consent.keep">{t("consent.keep")}</span>
              </label>
              <p className="small-help" data-i18n="consent.keep_note">{t("consent.keep_note")}</p>
              <a className="link" href="https://meetaule.com/legal/privacy" target="_blank" rel="noopener" data-i18n="consent.privacy">{t("consent.privacy")}</a>
            </div>
          </div>
        </div>
      </div>
      <div className="screen-foot">
        <button type="submit" className="primary" id="consent-ok" disabled={permission === "unchecked"} data-i18n="consent.ok">{t("consent.ok")}</button>
      </div>
    </form>
  );
}
