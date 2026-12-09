import styles from "../../Playground.module.css";
import { Conversation } from "./Conversation.tsx";
import { useT } from "../../hooks.ts";

export function LiveSession() {
  const t = useT();
  return (
    <>
      {/* Figma: web-only, after A16 Hola, soy Aule (no longer in the file, only in its version history; no Vigente counterpart), first run: the title and the line under it
           while Aule arrives, in the student's language. The line is a status, never hidden, only empty: it is also
           where Aule not arriving is said, once. A16's second line follows it, not live: the family sees a summary of
           every session on its home (D35). */}
      <h2 className="session-title" id="session-title" tabIndex={-1}>La sesión empezó.</h2>
      {/* Under the top bar, the rest of the screen: the lines over the stage, then the stage and the talk. The
           session fills the screen; the conversation scrolls in its own box, and what does not fit scrolls as
           one page under the lines: all of it on one column, the stage's column on two (D30). */}
      <div className="session-body">
        <p className="session-intro" id="session-intro" role="status"></p>
        <p className="session-intro" id="session-parent"></p>
        <div className="session-message" data-message=""></div>
        {/* Under a camera's problem, what an adult can do: smaller, and not live, since the line above is (D33). */}
        <p className="device-note session-help" id="session-help"></p>
        {/* Figma: web-only state of the session: Aule did not arrive. SE01's title comes back, the line above
             says so and this Botón/Compacto 191:1396 ends the attempt and goes back to A05. */}
        <button type="button" className={`compact ${styles.sessionRetry}`} id="retry-session" hidden>Intentar otra vez</button>
        {/* A session the engine runs says where it is now: the stop in hand, after a dot for each stop done.
             The stops still to come are not shown (D39). */}
        <p id="route" className="route" hidden></p>
        <div className="session-main">
          {/* Left: Aule on its stage, the board most of the screen, what can be done under it, and the
               exercise in hand. */}
          <div className="work">
            {/* Figma: web-only state of the session: the stage, Aule's face or what Aule draws with the face in a corner,
                 or the camera while the child shows their work (D30, D31). */}
            <div className="stage" id="stage" data-shows="face">
              <div className="tutor" id="tutor" data-state="waiting">
                {/* Aule's face, drawn in this browser: a cuy with glasses (cuy.js) on the wobnimo mascot, shown in
                     pixel art (pixels.js). The jelly is what shows if the cuy cannot load, and the dot where no
                     face can be drawn. */}
                <div className="mascot face-box">
                  <wobnimo-mascot id="mascot" character="mochi" state="sleeping" floor="0" aria-hidden="true"></wobnimo-mascot>
                </div>
                <div className="orb" aria-hidden="true"></div>
                <p id="tutor-state" className="tile-state" role="status">Esperando a Aule…</p>
              </div>
              <figure id="board" className="board" hidden aria-live="polite">
                <div id="board-drawing"></div>
                <label id="board-adjust" htmlFor="board-width" hidden>
                  <span data-i18n="session.board_width">{t("session.board_width")}</span>
                  <input type="range" id="board-width" min="1" max="50" step="1" />
                  <output id="board-width-value" htmlFor="board-width"></output>
                </label>
                <p id="board-narration" hidden></p>
              </figure>
              {/* What the camera sees while the child aims at their work. It stays on this device until «Listo». */}
              <div className="camera-view" id="camera-view" hidden>
                <video id="camera" autoPlay muted playsInline></video>
              </div>
            </div>
            <div className="board-controls" id="board-controls" role="group" aria-label={t("session.board_controls")}
                 data-i18n-attr="aria-label:session.board_controls" hidden>
              <span id="board-position" aria-live="off"></span>
              <button type="button" id="board-prev" aria-label={t("session.board_previous")} title={t("session.board_previous")}
                      data-i18n-attr="aria-label:session.board_previous title:session.board_previous">
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m14.5 6-6 6 6 6"/></svg>
              </button>
              <button type="button" id="board-toggle" aria-label={t("session.board_play")} data-i18n-attr="aria-label:session.board_play">
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path className={styles.boardPlayIcon} d="m8 5 11 7-11 7z"/>
                  <path className={styles.boardPauseIcon} d="M8 5v14m8-14v14"/>
                </svg>
                <span id="board-toggle-label" data-i18n="session.board_play">{t("session.board_play")}</span>
              </button>
              <button type="button" id="board-next" aria-label={t("session.board_next")} title={t("session.board_next")}
                      data-i18n-attr="aria-label:session.board_next title:session.board_next">
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9.5 6 6 6-6 6"/></svg>
              </button>
              <select id="board-speed" aria-label={t("session.board_speed")} title={t("session.board_speed")}
                      data-i18n-attr="aria-label:session.board_speed title:session.board_speed">
                <option value="0.5" data-i18n="session.board_speed_half">{t("session.board_speed_half")}</option>
                <option value="1" selected data-i18n="session.board_speed_normal">{t("session.board_speed_normal")}</option>
                <option value="2" data-i18n="session.board_speed_double">{t("session.board_speed_double")}</option>
              </select>
              <button type="button" id="board-live" data-i18n="session.board_live" hidden>{t("session.board_live")}</button>
              <button type="button" id="board-expand" aria-controls="board-focus" aria-expanded="false"
                      aria-label={t("session.board_expand")} title={t("session.board_expand")}
                      data-i18n-attr="aria-label:session.board_expand title:session.board_expand">
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/></svg>
              </button>
              <button type="button" id="board-print" aria-label={t("session.board_print")} title={t("session.board_print")}
                      data-i18n-attr="aria-label:session.board_print title:session.board_print">
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7z"/><path d="M16 11h1"/></svg>
              </button>
            </div>
            <dialog id="board-focus" aria-label={t("session.board_expanded")} data-i18n-attr="aria-label:session.board_expanded"></dialog>
            <div className="session-actions">
              <button type="button" className="compact" id="enable-playback" hidden></button>
              {/* Under the board, the two large buttons side by side (AUL-9): talk, then the camera. The device
                   does not listen all the time: a turn lasts while the red button is held.
                   Figma: web-only state of the talk button: the coach line above it on a first run, and a hint
                   after a tap; inside it, while it is held, a bar with the level of the microphone, measured in
                   this browser. */}
              <p id="talk-coach" className="talk-coach" role="status"></p>
              <button type="button" id="talk" className="talk" hidden aria-pressed="false"><span className="talk-disc" aria-hidden="true"><span className="icon" data-icon="mic"></span></span><span id="talk-label">Mantén presionado para hablar</span><span className="talk-level" aria-hidden="true"><span id="talk-bar"></span></span></button>
              {/* Figma: Botón/Compacto 191:1396 with Ícono/videocam 410:1468, once the tutor is ready (SE03 · Mostrar mi tarea y Subir una foto 1183:1831); with a tutor
                   that takes no pictures it is the camera's toggle, crossed when off (videocam_off 410:1471). */}
              <button type="button" className="compact" id="cam" hidden><span className="icon" data-icon="videocam" aria-hidden="true"></span>Tómale foto a tu cuaderno o libro</button>
              {/* A photo the child already has (contracts/photo), with a tutor that takes them: Botón/Compacto · Con ícono 1183:161
                   with Ícono/image 1183:160, beside «Mostrar mi tarea» on SE03 1183:1831. */}
              <button type="button" className="compact" id="upload" hidden><span className="icon" data-icon="image" aria-hidden="true"></span><span id="upload-words">Subir una foto</span></button>
              <input type="file" id="upload-file" accept="image/*" hidden />
              <div className="mic-group" id="mic-group" hidden>
                <button type="button" className="compact" id="mic" aria-pressed="true" aria-label="Micrófono" aria-describedby="mic-text">
                  <span className="icon" data-icon="mic" aria-hidden="true"></span>
                  <span id="mic-text" data-on="mic_active_short" data-off="mic_off_short">Micrófono activo</span>
                </button>
              </div>
              {/* While the camera is on: what to do (a status, never hidden, only empty), Botón/Negro 190:834
                   «Listo», which sends one picture, and the device link 410:1375 «Cancelar»; the device's
                   version is SE07 Muéstrame tu cuaderno · Apuntar 974:858. */}
              <p className="camera-aim" id="camera-aim" role="status" tabIndex={-1}></p>
              <button type="button" className="ink-button send" id="cam-send" hidden>Listo</button>
              <button type="button" className="ink-link" id="cam-cancel" hidden>Cancelar</button>
              {/* For Aule's team only: the drawing as the device's panel would show it (D32). */}
              <button type="button" className="compact" id="device" aria-pressed="false" hidden data-i18n="session.ink_off">{t("session.ink_off")}</button>
            </div>
            {/* The exercise in hand, with room to answer in writing. */}
            <section id="card" className="card" hidden aria-live="polite">
              <p id="card-title" className="card-title"></p>
              <p id="card-statement" className="card-statement"></p>
              <form id="answer" autoComplete="off" hidden>
                <label id="answer-line">
                  <span data-i18n="session.answer">{t("session.answer")}</span>
                  <input id="answer-text" type="text" maxLength={200} autoComplete="off" />
                </label>
                <label id="explanation-line" hidden>
                  <span data-i18n="session.explanation">{t("session.explanation")}</span>
                  <textarea id="explanation-text" rows={2} maxLength={600}></textarea>
                </label>
                <p id="card-help" className="note" hidden></p>
                <button type="submit" className="compact" id="answer-send" data-i18n="session.answer_send">{t("session.answer_send")}</button>
                <p className="note" data-i18n="session.answer_also">{t("session.answer_also")}</p>
              </form>
            </section>
          </div>

          {/* Right: the conversation, with the box to type to Aule at its foot. */}
          <div className="talking">
            <Conversation />
          </div>
        </div>
      </div>

      {/* Last in the page's order, first in the bar: a Tab never reaches «Terminar» before the talk button,
           where Space would end the session instead of holding to talk. The grid draws it on the title's row. */}
      <div className="session-bar-end">
        {/* Shown once the tutor is in. */}
        <span id="clock" className="clock" aria-label="Reloj de la sesión" hidden></span>
        {/* Figma: Botón/Compacto 191:1396, 44 px in the bar */}
        <button type="button" className="compact session-end" id="end">Terminar</button>
      </div>
      {/* Figma: SE13 ¿Terminamos por hoy? · Aparato 974:903 (Vigente · Sesión · v3): «Terminar» asks before it ends the session. */}
      <dialog id="end-confirm" className="end-confirm" aria-labelledby="end-confirm-title">
        <p className="end-confirm-title" id="end-confirm-title" tabIndex={-1}>¿Terminamos por hoy?</p>
        <div className="end-confirm-actions">
          <button type="button" className="ink-button quiet" id="end-keep">Seguir</button>
          <button type="button" className="ink-button" id="end-yes">Terminar</button>
        </div>
      </dialog>
    </>
  );
}
