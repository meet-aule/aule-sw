import styles from "../../Playground.module.css";
import { MascotChoices } from "./MascotChoices.tsx";

// A05 in two steps, one decision each (FIGMA.md D61, D64): how Aule looks, then the microphone, whose step
// starts the session. app.ts shows one step at a time; each keeps the title, which says the step it is. A
// session a reload left open has a last step of its own (D22).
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
        {/* Step 2 (AUL-59, D66): how to talk with Aule. The face chosen, large; a line that says to hold the space bar,
             or the button where there are no keys, while talking; the button, the session's own talk bar; and the
             check, which hears only while the button is held, as the session does: «Te escucho.» once a voice is
             heard, a hint at a time when none is, or why the microphone cannot be used, then «Intentar otra vez». The
             browser is asked for the microphone as this step shows, not before. The level, measured in this browser
             and never sent or kept, runs along the button's foot. The words are first-steps.js's, in the student's
             language. */}
        <div className="device-rows" id="lobby-check" hidden>
          <div className="mic-check" id="mic-check">
            <div className="check-face face-box">
              <wobnimo-mascot id="check-face" character="mochi" state="idle" floor="0" aria-hidden="true"></wobnimo-mascot>
            </div>
            {/* The line that teaches, and in its place the check's while it has one: right above the bar, as
                 the session's coach is, where a thumb on the bar does not cover it, and in one place, so the
                 bar does not move under it when the check speaks. */}
            <div className="lobby-say">
              <p className="ink-text lobby-teach" id="lobby-teach"></p>
              <p className="check-status" id="check-status" role="status"></p>
            </div>
          </div>
          <button type="button" className="talk" id="lobby-talk" aria-pressed="false" aria-keyshortcuts="Space" disabled>
            <span className="icon" data-icon="mic" aria-hidden="true"></span>
            <span id="lobby-talk-label">Mantén pulsado para hablar</span>
            <span className="talk-level" aria-hidden="true"><span id="lobby-level"></span></span>
          </button>
          <div className="check-words">
            {/* What an adult can do about a microphone that cannot be used: under the child's line, in
                 smaller type, and not a live region, since the line above is one (D33). */}
            <p className="device-note check-help" id="check-help"></p>
            <button type="button" className="ink-link" id="mic-retry" hidden>Intentar otra vez</button>
          </div>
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
          {/* The web-only state's second way: the open session is closed first, then a new one starts. */}
          <button type="button" className="ink-link" id="restart" hidden>Empezar otra sesión</button>
        </div>
        <button type="button" className="primary" id="lobby-next">Seguir</button>
        <button type="button" className="primary" id="join" hidden>Empezar la sesión</button>
        <button type="button" className="primary" id="resume" hidden>Seguir con la sesión</button>
      </div>
    </div>
  );
}
