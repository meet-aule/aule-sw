import styles from "../../Playground.module.css";
import { Birds, Scenery } from "../../components/Scenery/Scenery.tsx";
import { FamilyIcon } from "../../components/FamilyIcon.tsx";
import { useT } from "../../hooks.ts";
import { go } from "../../screens.ts";
import { recoveryMessage } from "../../session-messages.ts";
import { useStore } from "../../store.ts";
import { farewell } from "./state.ts";

/** One sprig reflected around the student's chosen companion. */
function Laurels() {
  return (
    <svg viewBox="0 0 120 64" fill="none" focusable="false" shapeRendering="crispEdges">
      <g id="farewell-sprig">
        <path fill="#965123" d="M19 20h2v14h2v5h2v4h3v4h4v3h4v3h6v2h5v2h6v2h-7v-2h-6v-2h-5v-3h-5v-3h-4v-4h-3v-4h-2v-5h-2z" />
        <path fill="#bd7529" d="M19 23v-7h2v-4h3V9h3v7h-2v4h-3v3zM19 33h-3v-3h-3v-4h-2v-7h3v3h3v5h2zM22 42h-5v-2h-4v-3h-3v-4h5v2h4v3h3zM29 50h-7v-2h-5v-4h7v2h5zM40 56h-2v2H28v-2h-4v-2h5v-2h7v2h4z" />
        <path fill="#e4a434" d="M21 31v-5h2v-3h3v-2h3v5h-2v3h-3v2zM23 40v-7h2v-2h3v-2h2v6h-2v3h-2v2zM29 47v-5h1v-4h3v-3h2v8h-2v4zM38 53v-2h-2v-7h3v2h3v4h2v5h-3v-2z" />
        <path fill="#f0b438" d="M35 5h2v4h2v1h3v2h-3v1h-2v4h-2v-4h-2v-1h-3v-2h3V9h2zM6 21h2v3h3v2H8v3H6v-3H3v-2h3zM14 12h2v2h-2zM9 46h2v2H9z" />
      </g>
      <use href="#farewell-sprig" transform="translate(120 0) scale(-1 1)" />
    </svg>
  );
}

export function Farewell() {
  const t = useT();
  const end = useStore(farewell);
  return (
    <div className="ink-frame farewell" data-done={end.done || undefined}>
      {end.done && (
        <Scenery className="farewell-painting" viewBox="0 0 280 224" language={end.language}>
          <g transform="translate(76 71) scale(.68)" fill="#785143"><Birds /></g>
          <g className="falling-leaf">
            <path fill="#a8661a" d="M0 0h4v2H2v2h-4V2h2z" />
            <path fill="#dca135" d="M-2 2h3v1h-3z" />
          </g>
          <path className="scenery-current" fill="#fff6c7" d="M6 153h10v1H6zM13 158h6v1h-6zM228 149h7v1h-7zM272 155h8v1h-8z" />
          <path className="scenery-sparks" fill="#fff8b2" d="M248 195h2v2h-2zM159 209h2v1h-2zM96 199h1v1h-1z" />
        </Scenery>
      )}
      <div className={styles.farewellArt} aria-hidden="true">
        {end.done && <Laurels />}
        <div className="ended-face face-box">
          <wobnimo-mascot id="ended-face" character="mochi" state={end.done ? "celebrating" : "idle"} floor="0" aria-hidden="true"></wobnimo-mascot>
        </div>
      </div>
      <div className="ink-body">
        <h2 className="ink-title" id="ended-title" tabIndex={-1} lang={end.language}>{end.title || recoveryMessage("ended", "es")}</h2>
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
