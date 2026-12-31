import styles from "../../Playground.module.css";
import { Conversation } from "./Conversation.tsx";
import { TutorLandscape } from "./TutorLandscape.tsx";
import { useT } from "../../hooks.ts";

// The six tools of the board (D58), in the order the owner's sketch draws them, three to a row. Each presses a
// control the page already has (session-tools.ts); its words are the student's own (words/, `first`).
const TOOLS = [
  ["camera", "videocam", "Cámara"],
  ["print", "print", "Imprimir"],
  ["replay", "replay", "Repetir"],
  ["expand", "fullscreen", "Agrandar"],
  ["upload", "image", "Subir una foto"],
  ["exit", "logout", "Salir"],
] as const;

export function LiveSession() {
  const t = useT();
  return (
    <>
      {/* A16 Hola, soy Aule (no longer in the file, only in its version history; no Vigente counterpart), first run:
           its title is the card's, and its introduction and family notice are behind the card's (i). */}
      <div className="avatar-card" id="avatar-card">
        <h2 className="session-title" id="session-title" tabIndex={-1}>La sesión empezó.</h2>
        {/* Figma: web-only state of the session (D84): the (i) after the title, there only while the card has
             words about Aule behind it (card-info.ts). A disclosure whose panel, after the card, is also its
             description; its name is in the student's language (words/, `first`). */}
        <button type="button" className="card-info" id="card-info" aria-label="Sobre Aule" aria-expanded="false"
                aria-controls="card-info-panel" aria-describedby="card-info-panel" hidden>
          <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.4v.01"/></svg>
          {/* The same «i» in the squares of the scene the card is on one column (D90). */}
          <svg className={styles.infoPixels} aria-hidden="true" viewBox="0 0 11 11" shapeRendering="crispEdges">
            <path d="M3 0h5v1h2v2h1v5h-1v2H8v1H3v-1H1V8H0V3h1V1h2z"/>
            <path d="M5 2h1v1H5zM4 4h2v4h1v1H4V8h1V5H4z"/>
          </svg>
        </button>
        {/* Shown once the tutor is in. */}
        <span id="clock" className="clock" role="timer" aria-label="Reloj de la sesión" hidden></span>
        <div className="teacher-banner" id="teacher-banner" hidden>
          <span id="teacher-label" role="status" aria-live="polite"></span>
          <button type="button" className="compact" id="teacher-return"></button>
        </div>
        <div className="tutor" id="tutor" data-state="waiting">
          <TutorLandscape />
          {/* What Aule walks along where the card is a scene (D90): on one column alone, nothing elsewhere. */}
          <div className="tutor-walk">
            <div className="mascot face-box">
              <wobnimo-mascot id="mascot" character="mochi" state="sleeping" floor="0" aria-hidden="true"></wobnimo-mascot>
            </div>
            <div className="orb" aria-hidden="true"></div>
            <svg className="thinking-dots" aria-hidden="true" focusable="false" viewBox="0 0 19 12" shapeRendering="crispEdges">
              <path fill="#fff" d="M2 0h15v1h1v1h1v6h-1v1h-1v1H5v1H3v1H1v-2h1V9H1V8H0V2h1V1h1z"/>
              <rect fill="#147461" x="4" y="4" width="2" height="2"/>
              <rect fill="#147461" x="8" y="4" width="2" height="2"/>
              <rect fill="#147461" x="12" y="4" width="2" height="2"/>
            </svg>
          </div>
          <p id="tutor-state" className="tile-state" role="status">Esperando a Aule…</p>
        </div>
        {/* What the card says while Aule does not arrive (app.ts `showIntro`): a status, never hidden, only empty. */}
        <p className="session-intro" id="session-intro" role="status"></p>
        {/* New words behind the (i), said once to a screen reader, which no one sees: they are in no line of
             the conversation, where it hears Aule's other lines. */}
        <p className="sr-only" id="card-info-said" role="status"></p>
        {/* Figma: web-only state of the session: Aule did not arrive. SE01's title comes back, the line above
             says so and this Botón/Compacto 191:1396 ends the attempt and goes back to A05. */}
        <button type="button" className={`compact ${styles.sessionRetry}`} id="retry-session" hidden>Intentar otra vez</button>
      </div>
      {/* The words behind the card's (i), a paragraph each: outside the card, which cuts what it holds at its
           edge, and placed under the (i) by card-info.ts. */}
      <div className="card-info-panel" id="card-info-panel" hidden>
        <div className="card-info-words" id="card-info-words"></div>
      </div>

      {/* The board's column: an engine's route over it, then the whiteboard, which takes the rest. */}
      <div className="session-body" id="session-body">
        {/* A session the engine runs says where it is now: the stop in hand, after a dot for each stop done.
             The stops still to come are not shown (D39). */}
        <p id="route" className="route" hidden></p>
        {/* Figma: web-only state of the session: the whiteboard (D58), a flat frame around a white surface,
             with a tab standing on its bottom edge. The surface holds what Aule draws, the camera while
             the child shows their work, and the exercise in hand; taller than the frame, it scrolls as one
             page inside it (D30). */}
        <div className="whiteboard" id="whiteboard">
          {/* What the page has to say (a turn that failed, no internet, a camera's problem) floats over the
               top of the board and moves nothing (D58). Under a camera's problem, what an adult can do:
               smaller, and not live, since the line above is (D33). */}
          <div className="session-notice">
            <div className="session-message" data-message="">
              {/* Figma: web-only state of the talk button (D27). Its tip uses this spot while the alert line is free. */}
              <p id="talk-coach" className="talk-coach" role="status"></p>
            </div>
            <p className="device-note session-help" id="session-help"></p>
          </div>
          <div className="work">
            <div className="stage" id="stage" data-shows="face">
              <figure id="board" className="board" hidden aria-live="polite">
                <div id="board-drawing"></div>
                <div id="board-adjust" hidden>
                  <label htmlFor="board-width" data-i18n="session.board_width">{t("session.board_width")}</label>
                  <input type="range" id="board-width" min="1" max="50" step="1" />
                  <output id="board-width-value" htmlFor="board-width"></output>
                </div>
                <p id="board-narration" hidden></p>
              </figure>
              {/* The camera on the board (SE07 Muéstrame tu cuaderno · Apuntar 974:858): its title, the line
                   that says what to do (a status, never hidden, only empty), what the camera sees, which
                   stays on this device until «Listo», then Botón/Negro 190:834 «Listo», which sends one
                   picture, and the device link 410:1375 «Cancelar». The style sheet places each by the name
                   of its area (title, aim, view, send, cancel), so another part takes an area of its own. */}
              <h3 className="camera-title" id="camera-title">Toma la foto</h3>
              <p className="camera-aim" id="camera-aim" role="status" tabIndex={-1}></p>
              <div className="camera-view" id="camera-view" hidden>
                {/* LiveKit starts playback on attach. An empty autoplay video loads WebKit controls even at sign-in. */}
                <video id="camera" preload="none" muted playsInline></video>
              </div>
              <button type="button" className="ink-button send" id="cam-send" hidden>Listo</button>
              <button type="button" className="ink-link" id="cam-cancel" hidden>Cancelar</button>
              {/* Frame 3 of the owner's sketch (D59), with a tutor that reads homework: under the camera's own
                   title, this device's camera on the left and, past a line, a code the family's phone scans
                   to take the photo with its own camera (homework-photo.ts). The code is drawn here, from
                   the address the server gave, as one path: no markup comes from anywhere else. */}
              <div className="photo-choose" id="photo-choose" hidden>
                <button type="button" className="photo-here" id="photo-here">
                  <span className="photo-here-square" aria-hidden="true"><span className="icon" data-icon="videocam"></span></span>
                  <span id="photo-here-label">Cámara</span>
                </button>
                <figure className="photo-phone" id="photo-phone" hidden>
                  <svg id="photo-qr" aria-hidden="true" viewBox="0 0 1 1" shapeRendering="crispEdges">
                    <path id="photo-qr-path" d=""></path>
                  </svg>
                  <figcaption id="photo-phone-label">O tómala con tu celular</figcaption>
                </figure>
              </div>
            </div>
            {/* The board's steps, a slim strip under the drawing while the child goes back over them, and
                 with the board enlarged; «Repetir» among the tools opens it. */}
            <div className="board-controls" id="board-controls" role="group" aria-label={t("session.board_controls")}
                 data-i18n-attr="aria-label:session.board_controls" hidden>
              <span id="board-position"></span>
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
          {/* Figma: web-only state of the session: "Actualizar pizarra" stands on the frame's bottom edge in
               its left corner, as the tab does in its middle (D91), for a board that missed the tutor's new
               exercise (app.ts, refreshBoard). What came of a tap is said on the board's notice (D68). */}
          <button type="button" className="board-reload" id="board-reload" aria-label={t("session.board_reload")}
                  data-i18n-attr="aria-label:session.board_reload">
            <span className="icon" data-icon="refresh" aria-hidden="true"></span>
            <span className="board-reload-label" id="board-reload-label" data-i18n="session.board_reload">{t("session.board_reload")}</span>
          </button>
          {/* The tab says what it does now: «Herramientas» opens the tools over the board and «Ocultar» puts
               them away; while the camera or the ways to take a photo show it is «Volver», which closes them
               (session-tools.ts). */}
          <button type="button" className="board-tab" id="tools-tab" aria-expanded="false" aria-controls="tools">
            <span className="icon" data-icon="apps" aria-hidden="true"></span>
            <span id="tools-tab-label">Herramientas</span>
          </button>
          {/* The frame is the drag target. The drawing keeps its own taps, rulers and scrolling. */}
          <button type="button" className="board-handle" id="board-handle" aria-controls="stage card board-controls"
                  aria-expanded="true" aria-describedby="board-gesture" hidden>
            <svg className="board-placeholder" aria-hidden="true" viewBox="0 0 24 24">
              <rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 18v3M6 14l4-5 4 4 3-3"/>
            </svg>
            <span id="board-handle-label"></span>
            <svg className="board-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m5 9 7 7 7-7"/></svg>
          </button>
          <span id="board-gesture" hidden></span>
          {/* The tools: six square tiles over the board's surface, each with its icon and its word inside. */}
          <div className="board-tools" id="tools" role="group" aria-label="Herramientas" hidden>
            {TOOLS.map(([tool, icon, label]) => (
              <button type="button" className="board-tool" data-tool={tool} key={tool}>
                <span className={`icon ${styles.toolIcon}`} data-icon={icon} aria-hidden="true"></span>
                <span className="board-tool-label">{label}</span>
              </button>
            ))}
          </div>
          {/* Frames 7 and 8 (D59): the homework the student approved, as the board's own page while it is
               big, and a tile in the board's corner that swaps the two. */}
          <article className="homework-sheet homework-big" id="homework-big" hidden></article>
          <button type="button" className="board-swap" id="board-swap" hidden>
            <span className="icon" data-icon="assignment" aria-hidden="true"></span>
            <span id="board-swap-label">Tarea</span>
          </button>
        </div>
        {/* Frames 5 and 6 (D59): the photo beside what the tutor reads from it, each on a board of its own
             with its tab: «Volver a tomar foto» under the photo, «Aprobar contenido» under the homework,
             which can be pressed once the homework is there. */}
        <div className="homework-review" id="homework-review" hidden>
          <div className="homework-panel">
            <div className="homework-surface homework-photo-surface">
              <canvas id="homework-photo" role="img" aria-label="Tu foto" width="0" height="0"></canvas>
              <button type="button" id="homework-expand" aria-haspopup="dialog" aria-controls="homework-focus" hidden>
                <span className="homework-expand-icon" aria-hidden="true">
                  <span className="icon" data-icon="fullscreen"></span>
                </span>
              </button>
            </div>
            <button type="button" className="board-tab" id="homework-retake">
              <span className="icon" data-icon="replay" aria-hidden="true"></span>
              <span id="homework-retake-label">Volver a tomar foto</span>
            </button>
          </div>
          <div className="homework-panel">
            <div className="homework-surface" aria-live="polite">
              <p className="homework-reading" id="homework-reading" tabIndex={-1}>Aule está dibujando…</p>
              <article className="homework-sheet" id="homework-sheet" hidden></article>
            </div>
            <button type="button" className="board-tab" id="homework-approve" disabled>
              <span className="icon" data-icon="check" aria-hidden="true"></span>
              <span id="homework-approve-label">Aprobar contenido</span>
            </button>
          </div>
          <dialog id="homework-focus">
            <button type="button" className="primary" id="homework-close">Cerrar foto</button>
          </dialog>
        </div>
      </div>

      {/* Under the board, one wide bar to talk (D58). The device does not listen all the time: a turn lasts
           while the bar is held, or the space bar. Inside it, while it is held, a bar with the level
           of the microphone, measured in this browser. */}
      <div className="session-actions">
        <button type="button" className="compact" id="enable-playback" hidden></button>
        <button type="button" id="talk" className="talk" hidden aria-pressed="false" aria-keyshortcuts="Space">
          <span className="icon" data-icon="mic" aria-hidden="true"></span>
          <span id="talk-label">Mantén pulsado para hablar</span>
          <span className="talk-level" aria-hidden="true"><span id="talk-bar"></span></span>
        </button>
        <button type="button" className="compact" id="mic" hidden aria-pressed="true" aria-label="Micrófono" aria-describedby="mic-text">
          <span className="icon" data-icon="mic" aria-hidden="true"></span>
          <span id="mic-text" data-on="mic_active_short" data-off="mic_off_short">Micrófono activo</span>
        </button>
        {/* What «Cámara» and «Subir una foto» among the tools press. The two keep their own states and words
             (showCamera), out of sight: Botón/Compacto 191:1396 with Ícono/videocam 410:1468, which with a
             tutor that takes no pictures is the camera's toggle (videocam_off 410:1471), and Botón/Compacto ·
             Con ícono 1183:161 with Ícono/image 1183:160 for a photo the child already has (contracts/photo;
             SE03 · Mostrar mi tarea y Subir una foto 1183:1831). */}
        <div className="tool-presses" hidden>
          <button type="button" className="compact" id="cam" hidden><span className="icon" data-icon="videocam" aria-hidden="true"></span>Tómale foto a tu cuaderno o libro</button>
          <button type="button" className="compact" id="upload" hidden><span className="icon" data-icon="image" aria-hidden="true"></span><span id="upload-words">Subir una foto</span></button>
          <input type="file" id="upload-file" accept="image/*" hidden />
        </div>
      </div>

      {/* Beside the board, under Aule's card: the conversation, with the box to type to Aule at its foot, on
           the talk bar's row. */}
      <div className="talking">
        <Conversation />
      </div>

      {/* What «Salir» among the tools presses (session-tools.ts): a session is left through the board's
           tools (D58), so this is out of sight and out of a keyboard's way, and keeps the question it asks.
           Figma: Botón/Compacto 191:1396 */}
      <button type="button" className="compact" id="end" hidden>Terminar</button>
      {/* Figma: SE13 ¿Terminamos por hoy? · Aparato 974:903 (Vigente · Sesión · v3): «Terminar» asks before it ends the session. */}
      <dialog id="teacher-invite" className="end-confirm" aria-labelledby="teacher-question" aria-describedby="teacher-info">
        <h2 className="end-confirm-title" id="teacher-question" tabIndex={-1}></h2>
        <p id="teacher-info">
          <span id="teacher-permission"></span>
          <span id="teacher-delay"></span>
          <span id="teacher-choice"></span>
        </p>
        <p id="teacher-error" role="status"></p>
        <div className="end-confirm-actions">
          <button type="button" className="ink-button quiet" id="teacher-decline"></button>
          <button type="button" className="ink-button" id="teacher-accept"></button>
        </div>
      </dialog>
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
