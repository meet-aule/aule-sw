import styles from "../../Playground.module.css";
import { FamilyIcon } from "../../components/FamilyIcon.tsx";
import { useT } from "../../hooks.ts";
import { go } from "../../screens.ts";
import { recoveryMessage } from "../../session-messages.ts";
import { useStore } from "../../store.ts";
import { farewell } from "./state.ts";

/** One sprig reflected around the student's chosen companion. */
function Laurels() {
  return (
    <svg viewBox="0 0 240 128" fill="none" focusable="false">
      <g id="farewell-sprig">
        <path d="M102 119C57 109 35 77 43 36" stroke="#b47a37" stroke-width="1.6" stroke-linecap="round" />
        <g fill="#be853d">
          <path d="M42 49Q38 31 53 18Q55 35 42 49M42 66Q26 57 29 39Q41 48 42 66M48 83Q32 80 23 64Q39 66 48 83M61 99Q43 100 33 88Q47 86 61 99M80 112Q63 119 49 109Q65 104 80 112" />
        </g>
        <g fill="#dca853">
          <path d="M42 64Q40 48 57 39Q55 56 42 64M48 82Q44 66 57 54Q60 71 48 82M61 99Q52 84 62 70Q68 88 61 99M79 112Q66 105 71 88Q82 98 79 112" />
          <path d="M74 12Q75 21 84 22Q75 23 74 32Q73 23 64 22Q73 21 74 12M14 40Q15 46 21 47Q15 48 14 54Q13 48 7 47Q13 46 14 40" />
          <circle cx="33" cy="28" r="2.2" />
          <circle cx="19" cy="87" r="1.8" />
        </g>
      </g>
      <use href="#farewell-sprig" transform="translate(240 0) scale(-1 1)" />
    </svg>
  );
}

export function Farewell() {
  const t = useT();
  const end = useStore(farewell);
  return (
    <div className="ink-frame farewell" data-done={end.done || undefined}>
      <div className={styles.farewellArt} aria-hidden="true">
        {end.done && <Laurels />}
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
        {/* When a session can continue or restart, its action is primary and Back is a link. */}
        <button type="button" className="ink-link" id="ended-back" data-back="" hidden={!end.onward} data-i18n="session.back">{t("session.back")}</button>
        <button type="button" className="primary" id="ended-resume" hidden={!end.onward} lang={end.language} onClick={() => go("a05")}>{end.action || recoveryMessage("resume", "es")}</button>
        <button type="button" className="primary" id="ended-home" hidden={end.onward} data-back="">
          <FamilyIcon><path d="M20 12H4m7-7-7 7 7 7" /></FamilyIcon>
          <span data-i18n="session.back">{t("session.back")}</span>
        </button>
      </div>
    </div>
  );
}
