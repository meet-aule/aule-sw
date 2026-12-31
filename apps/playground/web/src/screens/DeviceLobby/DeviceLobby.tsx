import styles from "../../Playground.module.css";
import { Birds, Scenery } from "../../components/Scenery/Scenery.tsx";
import { MascotChoices } from "./MascotChoices.tsx";

// A05 in two steps, one decision each (FIGMA.md D61, D64): how Aule looks, then the microphone, whose step
// starts the session. app.ts shows one step at a time; each keeps the title, which says the step it is. A
// session a reload left open has a last step of its own (D22).
export function DeviceLobby() {
  return (
    <div className="ink-frame" id="device-lobby" data-step="pet">
      <div className="mic-nav">
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
        <span id="mic-progress" />
      </div>
      <div className="lobby-panel">
        <div className="ink-body">
          {/* Step 2 (AUL-59, D66): how to talk with Aule. The chosen face stays mounted while permission changes. */}
          <div className="lobby-scene">
            <div className="mic-check" id="mic-check">
              <Scenery className="meadow-sky" viewBox="0 0 280 94" align="xMidYMin">
                <g transform="translate(79 12)" fill="#568599"><Birds /></g>
                <path className="scenery-motes" fill="#fff7b0" d="M58 64h2v2h-2zM88 77h1v1h-1zM200 62h2v2h-2zM224 72h1v1h-1z" />
              </Scenery>
              <div className="mic-portrait" aria-hidden="true">
                <div className="orb" />
                <div className="check-face face-box">
                  <wobnimo-mascot id="check-face" character="mochi" state="idle" floor="0" aria-hidden="true" />
                </div>
                <svg viewBox="0 0 40 40" fill="none" className="mic-reaction">
                  <path className="mic-hello" d="M4 12 6 3M13 17l9-8M18 26l11-1" stroke="#d66622" stroke-width="4" stroke-linecap="round" />
                  <g className="mic-question">
                    <path fill="#fffdf5" d="M22 1a17 17 0 1 1-9 32l-9 5 3-10A17 17 0 0 1 22 1Z" />
                    <path d="M16 14a5.6 5.6 0 0 1 6-5c3.7 0 6 2 6 5 0 5-6.5 4.4-6.5 9" stroke="#334637" stroke-width="3.3" stroke-linecap="round" />
                    <circle cx="21.5" cy="28" r="2" fill="#334637" />
                  </g>
                  <path className="mic-waves" d="M4 14v8m7-15v21m7-17v13m7-19v26m7-18v10" stroke="#155c49" stroke-width="3.5" stroke-linecap="round" />
                  <path className="mic-heart" d="M20 37 3 21V9h5V5h9v4h6V5h10v4h4v12Z" fill="#f96e50" stroke="white" stroke-width="3" stroke-linejoin="round" />
                </svg>
              </div>
            </div>
            {/* Who comes back starts here with the face they had (D77). */}
            <button type="button" id="lobby-change" hidden />
          </div>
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
          <div className="device-rows" id="lobby-check" hidden>
            <div className="lobby-say">
              <p className="check-status" id="check-status" role="status"></p>
              <p className="ink-text lobby-teach" id="lobby-teach"></p>
            </div>
            <p className="device-note check-help" id="check-help"></p>
            <button type="button" className="primary" id="mic-activate" aria-describedby="check-status">
              <span className="icon" data-icon="mic" aria-hidden="true" />
              <span id="mic-activate-label" />
            </button>
            <button type="button" className="primary" id="mic-retry" aria-describedby="check-help" hidden>
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M3 9a9 9 0 1 1 1.2 8M3 3v6h6" />
              </svg>
              <span id="mic-retry-label" />
            </button>
            <button type="button" className="talk" id="lobby-talk" aria-pressed="false" aria-keyshortcuts="Space" disabled>
              <span className="icon" data-icon="mic" aria-hidden="true"></span>
              <span id="lobby-talk-label">Mantén pulsado para hablar</span>
              <span className="talk-level" aria-hidden="true"><span id="lobby-level"></span></span>
            </button>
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
    </div>
  );
}
