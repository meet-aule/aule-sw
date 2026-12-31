import type { Student } from "../../account.ts";
import type { PlanTopic } from "../../contracts/exam.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { WeekStrip } from "../ClassDays/WeekStrip.tsx";

/** What a student's classes work on after the diagnosis, in order, and the days they have them (FIGMA.md D97). */
export function LearningPlan({ topics, student }: { topics: PlanTopic[]; student?: Student }) {
  const t = useT();
  const language = useLanguage();
  const next = topics.findIndex((topic) => !topic.learned);
  return (
    <div className="learning-plan">
      <p>{t(topics.length ? "learning.order" : "learning.open")}</p>
      {topics.length > 0 && (
        <ol className="plan-topics" lang="es">
          {topics.map(({ name, learned }, index) => (
            // The week's own marks (D95): done, the one to come, and the rest.
            <li key={name} data-mark={learned ? "done" : index === next ? "plan" : "rest"} aria-current={index === next ? "step" : undefined}>
              <i aria-hidden="true">{learned && <svg viewBox="0 0 24 24"><path d="M5 13l5 5L19 7" /></svg>}</i>
              <span>{name}{learned && <span className="sr-only" lang={language}>{t("learning.learned")}</span>}</span>
            </li>
          ))}
        </ol>
      )}
      {student && <WeekStrip student={student} />}
    </div>
  );
}
