import styles from "../../Playground.module.css";
import { useEffect, useState } from "preact/hooks";
import { words, languageOf } from "../../first-steps.ts";
import { confirmHandoff, correctHandoff, handoffStudent } from "../../home.ts";
import { useOnShow } from "../../hooks.ts";
import { useFamilyReset } from "../../useFamilyReset.ts";

// How long «Pásale el dispositivo a …» stays before the student is asked.
const PASS_MS = 3000;

// Figma: Cuadro/Opción 190:806 and Enlace/Base · Aparato 410:1375.
export function Handoff() {
  const [student, setStudent] = useState<{ name: string; language?: string } | null>(null);
  // First the parent is told to pass the device (AUL-59); the time, a tap or a key then asks the student.
  const [passing, setPassing] = useState(false);
  // Each showing draws the filling line anew, from empty.
  const [passes, setPasses] = useState(0);
  useOnShow("a02", () => {
    setStudent(handoffStudent() ?? null);
    setPassing(true);
    setPasses((n) => n + 1);
  });
  useFamilyReset(() => setStudent(null));
  useEffect(() => {
    if (!student) return;
    // The router focused the title as the screen showed; the line that shows now takes it.
    document.getElementById(passing ? "a02-pass" : "a02-title")?.focus({ preventScroll: true });
    if (!passing) return;
    const timer = setTimeout(() => setPassing(false), PASS_MS);
    return () => clearTimeout(timer);
  }, [passing, student]);
  const lang = student ? languageOf(student.language) : undefined;
  return (
    <div className={`ink-frame ${styles.purposePage}`}>
      <div className={styles.purposeNav}>
        <button type="button" className="ink-link" id="a02-back" data-back="" lang={lang}>{words("back", lang)}</button>
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      </div>
      {/* One card for both lines, so nothing moves as the question comes: the two headings share one place, as tall
           as the taller; while the parent passes the device the answers keep theirs out of sight; and a line under
           the words fills in the time it stays. */}
      <div className={styles.purposeSheet} data-passing={passing ? "" : undefined}
        onClick={passing ? () => setPassing(false) : undefined} onKeyDown={passing ? () => setPassing(false) : undefined}>
        <header className="purpose-heading handoff-heading">
          <h2 className="ink-title" id="a02-pass" tabIndex={-1} lang={lang}>{student && words("handoff_pass", lang, { name: student.name })}</h2>
          <h2 className="ink-title" id="a02-title" tabIndex={-1} lang={lang}>{student && words("handoff_title", lang, { name: student.name })}</h2>
        </header>
        <div className={styles.passBar} aria-hidden="true"><span key={passes}></span></div>
        <div className={styles.choiceGrid} role="group" aria-labelledby="a02-title" inert={passing}>
          <button type="button" className="choice handoff" id="a02-yes" lang={lang} onClick={confirmHandoff}>{words("handoff_yes", lang)}</button>
          <button type="button" className="choice handoff" id="a02-no" lang={lang} onClick={correctHandoff}>{words("handoff_no", lang)}</button>
        </div>
      </div>
    </div>
  );
}
