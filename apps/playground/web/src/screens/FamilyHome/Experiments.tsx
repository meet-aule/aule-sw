import { useState } from "preact/hooks";
import type { Student } from "../../account.ts";
import { EXPERIMENTS } from "../../contracts/student.ts";
import { startExperiment } from "../../home.ts";
import { useT } from "../../hooks.ts";

// The scripts the team tries before families have them (FIGMA.md D75). Only the team's accounts
// see it, and the platform refuses anyone else. They are in Spanish, so for students who study in it.
export function Experiments({ students, open }: { students: Student[]; open: boolean }) {
  const t = useT();
  const [picked, pick] = useState("");
  const student = students.find(one => one.id === picked) ?? students[0];
  if (!student) return null;
  return (
    <section className="experiments" aria-labelledby="experiments-title">
      <h3 id="experiments-title">{t("experiments.title")}</h3>
      <p id="experiments-note">{t("experiments.note")}</p>
      {students.length > 1 && (
        <div className="field">
          <label htmlFor="experiment-student">{t("experiments.who")}</label>
          <select id="experiment-student" value={student.id} onChange={event => pick(event.currentTarget.value)}>
            {students.map(one => <option key={one.id} value={one.id}>{one.name}</option>)}
          </select>
        </div>
      )}
      <ul>
        {EXPERIMENTS.map(id => (
          <li key={id}>
            <button type="button" data-experiment={id} disabled={!open} onClick={() => startExperiment(student.id, id)}>
              <b>{t(`experiments.${id}`)}</b>
              <span>{t(`experiments.${id}_what`)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
