import { useEffect, useRef } from "preact/hooks";
import styles from "../../Playground.module.css";
import { go, sessionAddress } from "../../screens.ts";
import { homePlan } from "../../steps.ts";
import { useStore } from "../../store.ts";
import { familyHome } from "./state.ts";
import { FamilyIcon as Icon } from "../../components/FamilyIcon.tsx";
import { StudentRow } from "./StudentRow.tsx";
import { useLanguage, useT } from "../../hooks.ts";

// The same two-pixel steps as the small card drawings, kept in the greeting's ink.
const marks = {
  dawn: "M0 7h2V5h1V4h5v1h1v2h2v1H0ZM2 9h7v1H2ZM5 0h1v2H5ZM1 2h1v1H1Zm8 0h1v1H9Z",
  sun: "M4 3h3v1h1v3H7v1H4V7H3V4h1ZM5 0h1v2H5Zm0 9h1v2H5ZM0 5h2v1H0Zm9 0h2v1H9ZM1 1h1v1H1Zm8 0h1v1H9ZM1 9h1v1H1Zm8 0h1v1H9Z",
  moon: "M4 0h2v1H5v1H4v4h1v1h1v1h4V7h1v2H9v1H8v1H3v-1H2V9H1V8H0V3h1V2h1V1h2ZM9 1h1v1h1v1h-1v1H9V3H8V2h1Z",
  stars: "M3 2h1v2h1v1h2v1H5v1H4v2H3V7H2V6H0V5h2V4h1ZM8 0h1v1h2v1H9v2H8V2H7V1h1ZM8 7h1v1h1v1H9v1H8V9H7V8h1Z",
  pi: "M1 2h10v2H8v4h2V7h1v2h-1v1H7V9H6V4H4v4H3v2H0V9h1V8h1V4H1v1H0V3h1Z",
};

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
  const plan = homePlan(home.plan, language);
  const name = home.name.trim().replace(/\.+$/, "");
  const empty = home.students.length === 0;
  const lowBalance = home.plan?.left === 1 && (home.plan.allowed ?? 0) > 1;
  const showNotice = !empty && (lowBalance || (!plan.open && home.plan?.plan !== "waitlist"));
  const planDescription = showNotice ? "student-start-notice" : plan.open ? undefined : "plan-line";
  const title = home.signedIn && empty ? "home.first"
    : !plan.open && home.heading?.key !== "recovery.resume_title" ? "home.students"
    : home.heading?.key ?? "home.title";
  return (
    <div className="frame">
      <div className="screen-body">
        <div className="question home-overview">
          <p className="question-step greeting" id="hello">
            {home.signedIn && (name ? t("home.hello", { name }) : t("home.hello_plain"))}
            {home.signedIn && home.heading && (
              <svg width="22" height="22" viewBox="0 0 11 11" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true">
                <path d={marks[home.heading.mark]} />
              </svg>
            )}
          </p>
          <h2 className="question-title" id="home-title" tabIndex={-1} data-i18n={title}>{t(title)}</h2>
          {!showNotice && plan.balance && (
            <a id="home-plan" data-family-page="billing" href={sessionAddress(null, "billing")}>
              <span>
                {plan.balance}
                <span className="sr-only"> · {t("nav.plan")}</span>
                <Icon><path d="m9 6 6 6-6 6" /></Icon>
              </span>
            </a>
          )}
          {!showNotice && planDescription && <span id={planDescription} hidden>{plan.text}</span>}
        </div>
        <div className="controls">
          {showNotice && <p className="student-start-notice" id="student-start-notice">{plan.text}</p>}
          {/* Figma: Fila/Alumno 161:2110, one per student. Under each, web-only and built from it, ul.student-sessions
               lists recent facts. «Ver resúmenes» opens the full summaries on their own screen (D43). */}
          <ul className={styles.studentList} id="student-list" aria-label={t("home.students")} data-i18n-attr="aria-label:home.students">
            {home.students.map((student, index) => <StudentRow key={student.id} index={index} student={student} open={plan.open} planDescription={planDescription} sessions={home.sessions.get(student.id) ?? []} />)}
            <li className="student-add">
              <button type="button" id={empty ? "add-first" : "add-student"} onClick={() => go("p04")}>
                {home.signedIn && empty && <ReadingCuy />}
                <svg aria-hidden="true" width="32" height="32" viewBox="0 0 16 16" fill="currentColor" shape-rendering="crispEdges">
                  <path d="M7 1h2v6h6v2H9v6H7V9H1V7h6Z" />
                </svg>
                <span data-i18n="home.add">{t("home.add")}</span>
              </button>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
