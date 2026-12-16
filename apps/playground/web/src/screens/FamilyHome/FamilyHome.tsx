import styles from "../../Playground.module.css";
import { go } from "../../screens.ts";
import { planLine } from "../../steps.ts";
import { useStore } from "../../store.ts";
import { familyHome } from "./state.ts";
import { StudentRow } from "./StudentRow.tsx";
import { useLanguage, useT } from "../../hooks.ts";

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
        <div className="question">
          <p className="question-step greeting" id="hello">{home.signedIn && (name ? t("home.hello", { name }) : t("home.hello_plain"))}</p>
          <h2 className="question-title" id="home-title" tabIndex={-1} data-i18n="home.title">{t("home.title")}</h2>
          {/* The family's plan: the trial's days, or the sessions left this week. A campaign's family is told no count:
               no line while a session can start (planLine). */}
          <p className="question-help" id="plan-line" hidden={!home.signedIn || !plan.text}>{home.signedIn && plan.text}</p>
        </div>
        <div className="controls">
          {/* Figma: Fila/Alumno 161:2110, one per student. Under each, web-only and built from it, ul.student-sessions:
               the student's latest sessions as facts (summaries.js), and the link «Ver resúmenes» (Enlace/Base) to the
               review's summaries on their own screen (D43). */}
          <ul className={styles.studentList} id="student-list" hidden={home.signedIn && empty} aria-label={t("home.students")} data-i18n-attr="aria-label:home.students">
            {home.students.map(student => <StudentRow key={student.id} student={student} open={plan.open} sessions={home.sessions.get(student.id) ?? []} />)}
          </ul>
          <p className="question-help" id="no-students" hidden={!home.signedIn || !empty} data-i18n="home.none">{t("home.none")}</p>
          <button type="button" className="link" id="add-student" hidden={home.signedIn && empty} onClick={() => go("p04")} data-i18n="home.add">{t("home.add")}</button>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="primary" id="add-first" hidden={!home.signedIn || !empty} onClick={() => go("p04")} data-i18n="home.add_first">{t("home.add_first")}</button>
      </div>
    </div>
  );
}
