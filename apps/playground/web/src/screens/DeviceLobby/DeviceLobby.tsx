import styles from "../../Playground.module.css";
import { MascotChoices } from "./MascotChoices.tsx";

export function DeviceLobby() {
  return (
    <div className="ink-frame">
      <div className="ink-body">
        <h2 className="ink-title" id="a05-title" tabIndex={-1}>Antes de empezar</h2>
        {/* One sentence (D33), first-steps.js's a05_line in the student's language, as A05's other words are. */}
        <p className="ink-text" id="a05-text"></p>
        {/* Figma: web-only state of A05 (260:654), for a session a reload left open: the title asks
             «¿Seguimos donde nos quedamos?», this line takes the place of the paragraph above, and the
             foot offers Botón/Negro 190:834 «Seguir con la sesión» and a device link (410:1375) to start
             another. The words are session-messages.js's, in the session's language. The line is
             never hidden, only empty, so a screen reader reads its words as they arrive. */}
        <p className="ink-text" id="recovery-note" role="status"></p>
        {/* Figma: web-only state of A05 (AUL-11): who keeps the student company in this session. Aule's face
             can be one of five animals (mascots.js): the cuy, as it always was, and four of the mascot engine's
             own. The one the student's latest session had is chosen already, so «Empezar la sesión» alone keeps
             it; a tap on another changes the session's faces at once, and its face hops, as every face does when
             it is tapped. Each face is drawn in pixels like the cuy; only the chosen one moves, the others
             being stills (faces.js); where faces cannot be drawn, the names alone. The radio buttons are the
             browser's, so arrows move between them. The words are first-steps.js's, in the student's language. */}
        <fieldset className="pets" id="pets">
          <MascotChoices />
        </fieldset>
        <div className="device-rows">
          {/* Figma: Botón/Micrófono 193:709 (Encendido 193:705, Apagado 193:708); its Apagado when it is off;
               disabled, with a dashed border (D14), while the microphone cannot be used */}
          <div className="device-row">
            <button type="button" className="round-toggle" id="lobby-mic" aria-pressed="true" aria-label="Micrófono" aria-describedby="lobby-mic-text">
              <span className="icon" data-icon="mic" aria-hidden="true"></span>
            </button>
            <div className="device-says">
              {/* What the button is now, in first-steps.js's words (data-on, data-off: their keys). */}
              <p className="round-text" id="lobby-mic-text" data-on="mic_on" data-off="mic_off">Tu micrófono está encendido.</p>
              {/* Figma: Pendiente · Sesión del alumno 260:654 (the bar and its line), 260:716 (blocked): the
                   level of the microphone, measured in this browser and never sent or kept. */}
              <div id="level" className="level" aria-hidden="true"><span></span></div>
              <p className="level-line" id="level-line"></p>
            </div>
            {/* Figma: web-only state of A05 (260:654): the check. A status line, with Aule's face (the
                 session's cuy) beside it, says «Te escucho.» once a voice is heard, a hint at a
                 time when none is, or why the microphone cannot be used; then «Intentar otra vez» (the
                 device link 410:1375). The words are first-steps.js's, in the student's language. */}
            <div className="mic-check" id="mic-check">
              <div className="check-face face-box">
                <wobnimo-mascot id="check-face" character="mochi" state="idle" floor="0" aria-hidden="true"></wobnimo-mascot>
              </div>
              <div className="check-words">
                <p className="check-status" id="check-status" role="status"></p>
                {/* What an adult can do about a microphone that cannot be used: under the child's line, in
                     smaller type, and not a live region, since the line above is one (D33). */}
                <p className="device-note check-help" id="check-help"></p>
                <button type="button" className="ink-link" id="mic-retry" hidden>Intentar otra vez</button>
              </div>
            </div>
          </div>
          {/* The web's camera, in César's pattern: Ícono/videocam 410:1468 and videocam_off 410:1471. It
               starts off, and the browser is asked for it only when it is turned on (D12). */}
          <div className={`device-row ${styles.cameraRow}`}>
            <button type="button" className={`round-toggle ${styles.round88}`} id="lobby-cam" aria-pressed="false" aria-label="Cámara" aria-describedby="lobby-cam-text">
              <span className="icon" data-icon="videocam_off" aria-hidden="true"></span>
            </button>
            <div className="device-says">
              <p className="round-text" id="lobby-cam-text" data-on="cam_on" data-off="cam_off">Tu cámara está apagada.</p>
              <p className="device-note" id="lobby-cam-note"></p>
            </div>
            {/* What the camera sees, while it is on; off, the sentence says so. */}
            <div className="preview" id="preview-frame" hidden>
              <video id="preview" autoPlay muted playsInline></video>
            </div>
          </div>
        </div>
        {/* Figma: web-only state of A05: the sound test, a device link (410:1375) by «Volver» that plays
             the chime Aule joins with; this line says so once it has. */}
        <p className="device-note sound-line" id="sound-line" role="status"></p>
        <p id="lobby-note" className={styles.inkNote} role="status"></p>
        <p id="join-status" className="ink-text" role="status"></p>
      </div>
      <div className="ink-foot">
        <div className={styles.inkLinks}>
          <button type="button" className="ink-link" id="lobby-back" data-back="">Volver</button>
          <button type="button" className="ink-link" id="sound-test">Probar el sonido</button>
          {/* The web-only state's second way: the open session is closed first, then a new one starts. */}
          <button type="button" className="ink-link" id="restart" hidden>Empezar otra sesión</button>
        </div>
        <button type="button" className="ink-button" id="join">Empezar la sesión</button>
        <button type="button" className="ink-button" id="resume" hidden>Seguir con la sesión</button>
      </div>
    </div>
  );
}
