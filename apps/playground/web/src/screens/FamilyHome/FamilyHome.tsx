import { useEffect, useRef } from "preact/hooks";
import styles from "../../Playground.module.css";
import { go } from "../../screens.ts";
import { planLine } from "../../steps.ts";
import { useStore } from "../../store.ts";
import { familyHome } from "./state.ts";
import { StudentRow } from "./StudentRow.tsx";
import { useLanguage, useT } from "../../hooks.ts";

// The reading cuy from the app icon, drawn once at the same scale as the other sprites.
function ReadingCuy() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const icon = new Image();
    icon.onload = () => canvas.getContext("2d")?.drawImage(icon, 0, 0, canvas.width, canvas.height);
    icon.src = "icon.svg";
    return () => { icon.onload = null; };
  }, []);
  return <canvas ref={ref} width="64" height="64" aria-hidden="true" />;
}

// The family's students. Aule's logo and the way to its other pages are the sidebar's (FamilySidebar.tsx).
export function FamilyHome() {
  const t = useT();
  const language = useLanguage();
  const home = useStore(familyHome);
  const plan = planLine(home.plan, language);
  const name = home.name.trim().replace(/\.+$/, "");
  const empty = home.students.length === 0;
  return (
    <div className="frame">
      <div className="screen-body">
        <header className="family-home-head">
          <div className="question">
            {name && <p className="question-step" id="hello">{t("home.hello", { name })}</p>}
            <h2 className="question-title" id="home-title" tabIndex={-1} data-i18n="home.title">{t("home.title")}</h2>
          </div>
          {!empty && <AddStudent />}
        </header>
        {empty ? (
          <div className="family-home-empty">
            {home.signedIn && <ReadingCuy />}
            <AddStudent first />
          </div>
        ) : (
          <>
            {!plan.open && <p className="family-home-status" id="home-plan-status">{plan.text}</p>}
            {home.canResume && plan.open && <p className="family-home-status" role="status">{t("recovery.resume_title")}</p>}
            <ul className={styles.studentList} id="student-list" role="list" aria-labelledby="home-title">
              {home.students.map((student, index) => <StudentRow key={student.id} index={index} student={student} open={plan.open} sessions={home.sessions.get(student.id) ?? []} />)}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function AddStudent({ first = false }: { first?: boolean }) {
  const t = useT();
  return (
    <button type="button" className="student-add" id={first ? "add-first" : "add-student"} onClick={() => go("p04")}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        <path d="M7 1h2v6h6v2H9v6H7V9H1V7h6Z" />
      </svg>
      <span data-i18n="home.add">{t("home.add")}</span>
    </button>
  );
}
