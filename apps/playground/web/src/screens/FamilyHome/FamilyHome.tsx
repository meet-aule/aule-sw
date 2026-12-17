import styles from "../../Playground.module.css";
import { go } from "../../screens.ts";
import { planLine } from "../../steps.ts";
import { useStore } from "../../store.ts";
import { familyHome } from "./state.ts";
import { StudentRow } from "./StudentRow.tsx";
import { useLanguage, useT } from "../../hooks.ts";
import { FamilyIcon } from "../../components/FamilyIcon.tsx";

const marks = {
  dawn: <path d="M2 16q9-1 20 0M6 15a6 6 0 0 1 12 0M12 3v3M3 7l2 2m16-2-2 2M7 20h10" />,
  sun: <path d="M17 11c0-6-10-5-10 1s11 7 10-1ZM12 2v2m7 1-1.5 1.5M22 12h-2m-1 7-1.5-1.5M12 22v-2m-7-1 1.5-1.5M2 12h2M5 5l1.5 1.5" />,
  moon: <path d="M11 3C6 10 14 18 21 14A9 9 0 1 1 11 3ZM18 3v5m-2.5-2.5h5" />,
  stars: <path d="m10 4 2 6 6 2-6 2-2 7-2-7-6-2 6-2ZM19 2v5m-2.5-2.5h5M19 17v3m-1.5-1.5h3" />,
  pi: <path d="M3 9q2-3 5-3l13 1M9 6q0 10-4 14m10-13q-3 17 5 11" />,
};

// The family's students. Aule's logo and the way to its other pages are the sidebar's (FamilySidebar.tsx).
export function FamilyHome() {
  const t = useT();
  const language = useLanguage();
  const home = useStore(familyHome);
  const plan = planLine(home.plan, language);
  const name = home.name.trim().replace(/\.+$/, "");
  const empty = home.students.length === 0;
  const title = home.signedIn && empty ? "home.first" : home.heading?.key ?? "home.title";
  return (
    <div className="frame">
      <div className="screen-body">
        <div className="question">
          <p className="question-step greeting" id="hello">
            {home.signedIn && (name ? t("home.hello", { name }) : t("home.hello_plain"))}
            {home.signedIn && home.heading && <FamilyIcon>{marks[home.heading.mark]}</FamilyIcon>}
          </p>
          <h2 className="question-title" id="home-title" tabIndex={-1} data-i18n={title}>{t(title)}</h2>
        </div>
        <div className="controls">
          {/* Figma: Fila/Alumno 161:2110, one per student. Under each, web-only and built from it, ul.student-sessions
               lists recent facts. «Ver resúmenes» opens the full summaries on their own screen (D43). */}
          <ul className={styles.studentList} id="student-list" hidden={home.signedIn && empty} aria-label={t("home.students")} data-i18n-attr="aria-label:home.students">
            {home.students.map((student, index) => <StudentRow key={student.id} index={index} student={student} open={plan.open} sessions={home.sessions.get(student.id) ?? []} />)}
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
