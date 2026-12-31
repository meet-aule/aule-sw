import styles from "../../Playground.module.css";
import { go } from "../../screens.ts";
import { recoveryMessage } from "../../session-messages.ts";
import { useStore } from "../../store.ts";
import { farewell } from "./state.ts";
import { useT } from "../../hooks.ts";

export function Farewell() {
  const t = useT();
  const end = useStore(farewell);
  return (
    <div className="ink-frame farewell">
      <div className={styles.farewellArt} data-done={end.done || undefined} aria-hidden="true">
        <div className="ended-face face-box">
          <wobnimo-mascot id="ended-face" character="mochi" state={end.done ? "celebrating" : "idle"} floor="0" aria-hidden="true"></wobnimo-mascot>
        </div>
      </div>
      <div className="ink-body">
        <h2 className="ink-title" id="ended-title" tabIndex={-1} lang={end.language}>{end.title || recoveryMessage("ended", "es")}</h2>
        {end.next && <p className="ink-text" id="ended-next" lang={end.language}>{end.next}</p>}
        <p className="ink-text" id="ended-text" role="status" lang={end.language}>{end.line}</p>
        {end.practised && <p className="ink-text" id="ended-practised" lang={end.language}>{end.practised}</p>}
      </div>
      <div className="ink-foot">
        {/* Ended: «Volver» is the one button, as on C00 · Padre (deleted with the Archivo pages on 1 Dec 2026). Cut but still open:
             «Seguir con la sesión» takes its place and «Volver» becomes the link. Ended because Aule
             went (agent_lost): «Empezar otra sesión» in the same place, which leads to A05. */}
        <span id="ended-spacer" hidden={end.onward}></span>
        <button type="button" className="ink-link" id="ended-back" data-back="" hidden={!end.onward} data-i18n="session.back">{t("session.back")}</button>
        <button type="button" className="primary" id="ended-resume" hidden={!end.onward} lang={end.language} onClick={() => go("a05")}>{end.action || recoveryMessage("resume", "es")}</button>
        <button type="button" className="primary" id="ended-home" hidden={end.onward} data-back="" data-i18n="session.back">{t("session.back")}</button>
      </div>
    </div>
  );
}
