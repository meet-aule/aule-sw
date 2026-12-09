import styles from "../../Playground.module.css";
import { useRef, useState } from "preact/hooks";
import { TypedNote, useTypedNote } from "../../components/TypedNote/TypedNote.tsx";
import { words } from "../../first-steps.ts";
import { activity, submitActivity } from "../../home.ts";
import { useOnShow } from "../../hooks.ts";
import { DATED, OWN_SUBJECT, defaultSubject, kindKey } from "../../steps.ts";
import { useFamilyReset } from "../../useFamilyReset.ts";
import type { Activity } from "../ActivityChoices/ActivityChoices.tsx";

export function ActivityDetails() {
  const [chosen, setChosen] = useState<Activity | null>(null);
  const [subject, select] = useState("");
  const [topic, type] = useState("");
  const [due, setDue] = useState("");
  const draft = useRef("");
  const typed = useTypedNote();
  const lang = chosen?.language;
  const word = (key: string) => words(key, lang);
  useOnShow("a04-details", () => {
    const next: Activity | null = activity();
    if (!next?.kind) return;
    setChosen(next);
    const key = JSON.stringify([next.id, next.kind, next.usingSheet && next.sheet?.id]);
    if (draft.current === key) return;
    draft.current = key;
    select(next.usingSheet ? OWN_SUBJECT : defaultSubject(next.preferred ?? [], next.subjects));
    type(next.usingSheet ? next.sheet?.practiceTopic ?? "" : "");
    setDue("");
    typed.reset();
  });
  useFamilyReset(() => {
    draft.current = "";
    setChosen(null);
    select("");
    type("");
    setDue("");
    typed.reset();
  });
  const optional = <span className="optional">{word("optional")}</span>;
  return (
    <div className={`ink-frame ${styles.purposePage}`}>
      <div className={styles.purposeNav}>
        <button type="button" className="ink-link" id="a04-details-back" data-back="" lang={lang}>{word("back")}</button>
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      </div>
      <form className={styles.purposeSheet} id="details-form" noValidate autoComplete="off" onSubmit={e => {
        e.preventDefault();
        if (chosen) submitActivity(subject, typed.check(topic).kept, due);
      }}>
        <header className="purpose-heading">
          <h2 className="ink-title" id="a04-details-title" tabIndex={-1} lang={lang}>{chosen && word(kindKey(chosen.kind))}</h2>
          <p id="a04-details-line" lang={lang}>{word(chosen?.usingSheet ? "practice_edit" : "details_line")}</p>
        </header>
        <div className="activity-fields">
          <div className="field">
            <label htmlFor="subject" id="subject-label" lang={lang}>{word("details_subject")}</label>
            <select id="subject" value={subject} onChange={e => select(e.currentTarget.value)} lang={lang}>
              {chosen && [...chosen.subjects, "other"].map(code => <option key={code} value={code}>{word(`subject_${code}`)}</option>)}
            </select>
          </div>
          <div className="field" id="due-line" hidden={Boolean(chosen && !DATED.includes(chosen.kind ?? ""))}>
            <label htmlFor="due" id="due-label" lang={lang}>{word("details_due")}{" "}{optional}</label>
            <input id="due" type="date" value={due} onInput={e => setDue(e.currentTarget.value)} />
          </div>
          <div className="field">
            <label htmlFor="topic" id="topic-label" lang={lang}>{word("details_topic")}{" "}{optional}</label>
            <textarea id="topic" rows={chosen?.usingSheet ? 8 : 2} maxLength={200} value={topic}
              placeholder={word(`topic_example_${subject || "other"}`)} aria-describedby="topic-typed" lang={lang}
              onInput={e => { type(e.currentTarget.value); typed.onInput(e); }} onBlur={typed.onBlur} onPaste={typed.onPaste} />
            <TypedNote id="topic-typed" typed={typed} words={(key, values) => words(`typed_${key}`, lang, values)} />
          </div>
        </div>
        <p id="subject-note" hidden={!chosen || subject === OWN_SUBJECT} lang={lang}>{word("details_note")}</p>
        <button type="submit" className="primary" id="details-next" lang={lang}>{word("details_next")}</button>
      </form>
    </div>
  );
}
