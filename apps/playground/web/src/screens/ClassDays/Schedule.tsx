import styles from "../../Playground.module.css";
import { useAccount, type Student } from "../../account.ts";
import { clock, nextInFamily, nextLine, scheduleOf, type Class } from "../../class-days.ts";
import { FamilyIcon as Icon } from "../../components/FamilyIcon.tsx";
import { StudentSketch } from "../../components/StudentSketch.tsx";
import { openDays } from "../../days.ts";
import { startStudy } from "../../home.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { localeOf } from "../../i18n.ts";
import { startOf } from "../../steps.ts";
import { useNow } from "./now.ts";

// An account the team tests with has students by the hundred: nobody chooses days for them here.
const MOST_WITHOUT_DAYS = 12;

const Sketch = ({ student, place }: { student: Student; place: number }) =>
  <StudentSketch index={place} interest={student.remembers ? student.sketch : undefined} />;

function Note({ student, place, time, had }: Class<Student>) {
  const t = useT();
  const language = useLanguage();
  return (
    <li>
      <button type="button" className="note" data-place={place % 4} onClick={() => openDays(student.id)}>
        <Sketch student={student} place={place} />
        <span className="note-says">
          <b>{student.name}</b>
          {time && <span>{clock(time, language)}</span>}
        </span>
        {had && <i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l5 5L19 7" /></svg><span className="sr-only">{t("days.had")}</span></i>}
      </button>
    </li>
  );
}

/** The family's week, with every student's classes, on a planner's page (FIGMA.md D95). */
export function Schedule() {
  const t = useT();
  const language = useLanguage();
  const now = useNow();
  const { students = [], plan } = useAccount();
  const next = nextInFamily(students, now);
  const without = students.flatMap((student, place) => (student.classPlan === null ? [{ student, place }] : [])).slice(0, MOST_WITHOUT_DAYS);
  const said = (date: Date, as: Intl.DateTimeFormatOptions) => date.toLocaleDateString(localeOf(language), as);
  return (
    <div className="frame">
      <div className="screen-body">
        <div className="schedule-next">
          <div>
            {next && <p id="schedule-when">{nextLine(next.plan, now, language)}</p>}
            <h2 className="question-title" id="schedule-title" tabIndex={-1} aria-describedby={next ? "schedule-when" : undefined}>
              {next ? t("days.turn", { name: next.student.name }) : t("screen.schedule")}
            </h2>
          </div>
          {next?.away === 0 && startOf(plan, next.student) === "session" && (
            <button type="button" className="copper-go" id="schedule-start" aria-label={t("summary.start_with", { name: next.student.name })}
              onClick={() => void startStudy(next.student.id)}>
              {t("home.start")}
              <Icon><path d="M4 12h16m-6-6 6 6-6 6" /></Icon>
            </button>
          )}
        </div>
        {next && (
          <ol className={styles.planner}>
            {scheduleOf(students, now).map(({ day, date, today, classes }) => {
              const long = said(date, { weekday: "long", day: "numeric", month: "long" });
              return (
                <li key={day} aria-current={today ? "date" : undefined} data-free={!classes.length || undefined}>
                  <p>
                    <span className="sr-only">{today ? t("days.today_long", { date: long }) : long}</span>
                    <span aria-hidden="true">{today ? t("days.today_short") : said(date, { weekday: "short" }).replace(".", "")}</span>
                    <b aria-hidden="true">{date.getDate()}</b>
                  </p>
                  {classes.length > 0 && <ul>{classes.map((one) => <Note key={one.student.id} {...one} />)}</ul>}
                </li>
              );
            })}
          </ol>
        )}
        {without.length > 0 && (
          <ul className="schedule-without">
            {without.map(({ student, place }) => (
              <li key={student.id}>
                <button type="button" data-place={place % 4} onClick={() => openDays(student.id)}>
                  <Sketch student={student} place={place} />
                  <span>{t("days.choose_of", { name: student.name })}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
