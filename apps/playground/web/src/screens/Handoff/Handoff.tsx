import styles from "../../Playground.module.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { words, languageOf } from "../../first-steps.ts";
import { handedOver, handoffStudent } from "../../home.ts";
import { useOnShow } from "../../hooks.ts";
import { current } from "../../screens.ts";
import { useFamilyReset } from "../../useFamilyReset.ts";

// How long «Pásale el dispositivo a …» stays before the student's session starts.
const PASS_MS = 3000;

// Figma: Enlace/Base · Aparato 410:1375. On the web nobody is asked «¿Eres …?» (D25): the parent passes the
// browser, and the time, a tap on the card, Enter or Space starts the student's session.
export function Handoff() {
  const [student, setStudent] = useState<{ name: string; language?: string } | null>(null);
  // Each showing draws the filling line anew, from empty, and waits its own time.
  const [passes, setPasses] = useState(0);
  // Whether this showing has gone on: a tap and the time do not start the session twice.
  const gone = useRef(false);
  useOnShow("a02", () => {
    setStudent(handoffStudent() ?? null);
    gone.current = false;
    setPasses((n) => n + 1);
  });
  useFamilyReset(() => setStudent(null));
  const goOn = () => {
    // «Volver» or Back within the time leaves the screen, and then nothing starts.
    if (gone.current || current() !== "a02") return;
    gone.current = true;
    handedOver();
  };
  useEffect(() => {
    if (!student) return;
    const timer = setTimeout(goOn, PASS_MS);
    return () => clearTimeout(timer);
  }, [passes, student]);
  const lang = student ? languageOf(student.language) : undefined;
  return (
    <div className={`ink-frame ${styles.purposePage}`}>
      <div className={styles.purposeNav}>
        <button type="button" className="ink-link" id="a02-back" data-back="" lang={lang}>{words("back", lang)}</button>
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      </div>
      {/* One card: the words for the parent, and a line under them that fills in the time they stay. */}
      <div className={styles.purposeSheet} onClick={goOn}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") goOn(); }}>
        <header className="purpose-heading">
          <h2 className="ink-title" id="a02-title" tabIndex={-1} lang={lang}>{student && words("handoff_pass", lang, { name: student.name })}</h2>
        </header>
        <div className={styles.passBar} aria-hidden="true"><span key={passes}></span></div>
      </div>
    </div>
  );
}
