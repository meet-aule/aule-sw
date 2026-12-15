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
  useOnShow("a02", () => {
    setStudent(handoffStudent() ?? null);
    setPassing(true);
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
      <div className={styles.purposeSheet} id="a02-pass-card" hidden={!passing} onClick={() => setPassing(false)} onKeyDown={() => setPassing(false)}>
        <header className="purpose-heading">
          <h2 className="ink-title" id="a02-pass" tabIndex={-1} lang={lang}>{student && words("handoff_pass", lang, { name: student.name })}</h2>
        </header>
      </div>
      <div className={styles.purposeSheet} hidden={passing}>
        <header className="purpose-heading">
          <h2 className="ink-title" id="a02-title" tabIndex={-1} lang={lang}>{student && words("handoff_title", lang, { name: student.name })}</h2>
        </header>
        <div className={styles.choiceGrid} role="group" aria-labelledby="a02-title">
          <button type="button" className="choice handoff" id="a02-yes" lang={lang} onClick={confirmHandoff}>{words("handoff_yes", lang)}</button>
          <button type="button" className="choice handoff" id="a02-no" lang={lang} onClick={correctHandoff}>{words("handoff_no", lang)}</button>
        </div>
      </div>
    </div>
  );
}
