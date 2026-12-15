import styles from "../../Playground.module.css";
import { MascotChoices } from "./MascotChoices.tsx";

// A05 in three steps, one decision each (FIGMA.md D61): who keeps the student company, the
// microphone, then «Empezar la sesión». app.ts shows one step at a time; each keeps the title,
// which says the step it is.
export function DeviceLobby() {
  return (
    <div className="ink-frame">
      <div className="ink-body">
        <h2 className="ink-title" id="a05-title" tabIndex={-1}>Antes de empezar</h2>
        {/* Step 1. Figma: web-only state of A05 (AUL-11): who keeps the student company in this session. Aule's face
             takes the shape chosen here from the mascot catalogue. The student's last choice is already selected,
             so «Seguir» keeps it; a tap on a face chooses it and goes on to the microphone, where the check's face
             is the one chosen. Each face is drawn in pixels like the cuy; only the chosen one moves, the others
             being stills (faces.js); where faces cannot be drawn, the names alone. The radio buttons are the
             browser's, so arrows move between them and choose only. The words are first-steps.js's, in the
             student's language. */}
        <fieldset className="pets" id="pets">
          <MascotChoices />
        </fieldset>
        {/* Step 2: the microphone alone. The browser is asked for it as this step shows, not before. */}
        <div className="device-rows" id="lobby-check" hidden>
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
                 session's mascot, the one chosen) beside it, says «Te escucho.» once a voice is heard, a hint
                 at a time when none is, or why the microphone cannot be used; then «Intentar otra vez» (the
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
          {/* Figma: web-only state of A05: the sound test, a device link (410:1375) by «Volver», on this step
               only, that plays the chime Aule joins with; this line says so once it has. */}
          <p className="device-note sound-line" id="sound-line" role="status"></p>
        </div>
        {/* Step 3: one line, and «Empezar la sesión» under it. */}
        <div id="lobby-ready" hidden>
          {/* One sentence (D33), first-steps.js's a05_line in the student's language, as A05's other words are. */}
          <p className="ink-text" id="a05-text"></p>
        </div>
        {/* Figma: web-only state of A05 (260:654), for a session a reload left open, on the last step, which
             A05 goes straight to: the title asks «¿Seguimos donde nos quedamos?», this line takes the place
             of A05's, and the foot offers Botón/Negro 190:834 «Seguir con la sesión» and a device link
             (410:1375) to start another. The words are session-messages.js's, in the session's language.
             The status lines are outside every step and never hidden, only empty, so a screen reader reads
             their words as they arrive. */}
        <p className="ink-text" id="recovery-note" role="status"></p>
        <p id="join-status" className="ink-text" role="status"></p>
      </div>
      <div className="ink-foot">
        <div className={styles.inkLinks}>
          {/* One step back; on the first, A05's own way back. */}
          <button type="button" className="ink-link" id="lobby-back">Volver</button>
          <button type="button" className="ink-link" id="sound-test" hidden>Probar el sonido</button>
          {/* The web-only state's second way: the open session is closed first, then a new one starts. */}
          <button type="button" className="ink-link" id="restart" hidden>Empezar otra sesión</button>
        </div>
        <button type="button" className="ink-button" id="lobby-next">Seguir</button>
        <button type="button" className="ink-button" id="join" hidden>Empezar la sesión</button>
        <button type="button" className="ink-button" id="resume" hidden>Seguir con la sesión</button>
      </div>
    </div>
  );
}
