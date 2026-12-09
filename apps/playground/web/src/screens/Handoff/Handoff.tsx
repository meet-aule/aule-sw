import styles from "../../Playground.module.css";
import { useState } from "preact/hooks";
import { words, languageOf } from "../../first-steps.ts";
import { confirmHandoff, correctHandoff, handoffStudent } from "../../home.ts";
import { useOnShow } from "../../hooks.ts";
import { useFamilyReset } from "../../useFamilyReset.ts";

// Figma: Cuadro/Opción 190:806 and Enlace/Base · Aparato 410:1375.
export function Handoff() {
  const [student, setStudent] = useState<{ name: string; language?: string } | null>(null);
  useOnShow("a02", () => setStudent(handoffStudent() ?? null));
  useFamilyReset(() => setStudent(null));
  const lang = student ? languageOf(student.language) : undefined;
  return (
    <div className={`ink-frame ${styles.purposePage}`}>
      <div className={styles.purposeNav}>
        <button type="button" className="ink-link" id="a02-back" data-back="" lang={lang}>{words("back", lang)}</button>
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      </div>
      <div className={styles.purposeSheet}>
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
