import styles from "../../Playground.module.css";
// The child's name and school grade (P10 and S16, FIGMA.md D34).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { GradeField } from "../../components/GradeField/GradeField.tsx";
import { LearningStatistics } from "../../components/LearningStatistics.tsx";
import type { StatisticsChoice } from "../../contracts/student.ts";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { TypedNote, unfit, useTypedNote } from "../../components/TypedNote/TypedNote.tsx";
import { consent } from "../../consent.ts";
import { useOnShow, useT } from "../../hooks.ts";
import { language } from "../../i18n.ts";
import { getAccount, onAccount, onHide } from "../../screens.ts";
import { planLine } from "../../steps.ts";
import { NICKNAME_MAX } from "../../typed.ts";
import { saveChild } from "./save.ts";

export function ChildName() {
  const t = useT();
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const grade = useRef<HTMLSelectElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const typed = useTypedNote({ asName: true });
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showStatistics, setShowStatistics] = useState(false);
  const [statistics, setStatistics] = useState<StatisticsChoice>();
  const [plan, setPlan] = useState({ open: true, text: "" });
  const attempt = useRef<symbol | null>(null);
  // The clicked button on Safari versions that omit SubmitEvent.submitter.
  const clicked = useRef<EventTarget | null>(null);

  function reset() {
    setStatistics(undefined);
    setShowStatistics(false);
    attempt.current = null;
    clicked.current = null;
    form.current?.reset();
    typed.reset();
    setMissing(false);
    setSaving(false);
  }
  useOnShow("home", reset);
  useLayoutEffect(() => onHide("p10-name", () => {
    setStatistics(undefined);
    setShowStatistics(false);
  }), []);
  useLayoutEffect(() => onAccount((account) => { if (!account.signed_in) reset(); }), []);
  useOnShow("p10-name", () => {
    setShowStatistics(getAccount().signed_in === true);
    const { plan } = getAccount();
    const line = planLine(plan, language());
    // A new child has a diagnosis to do, which is free to them whatever else the plan allows.
    setPlan({ ...line, open: line.open || plan?.free_diagnosis === true });
    // The fields show what the draft holds: after a reload, the name and grade the tab kept (child-draft.ts).
    const draft = consent.get();
    if (field.current && field.current.value !== draft.name) field.current.value = draft.name;
    if (grade.current) grade.current.value = draft.grade;
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (attempt.current || !field.current || !grade.current) return;
    const start = (event.submitter ?? clicked.current) === primary.current && plan.open;
    clicked.current = null;
    const read = typed.check(field.current.value);
    setMissing(!read.kept);
    if (!read.kept || read.unfit) {
      field.current.focus();
      return;
    }
    if (!grade.current.checkValidity()) return grade.current.focus();
    const id = Symbol();
    attempt.current = id;
    setSaving(true);
    const current = () => attempt.current === id;
    try {
      await saveChild(read.kept, grade.current.value, start, current, statistics);
    } finally {
      if (current()) {
        attempt.current = null;
        setSaving(false);
      }
    }
  }

  return (
    <form className="frame" id="child-name-form" noValidate autoComplete="off" ref={form} onSubmit={submit}>
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p10-name-title" tabIndex={-1} data-i18n="child.title">{t("child.title")}</h2>
          <p className="question-help" data-i18n="child.help">{t("child.help")}</p>
        </div>
        <div className="controls">
          <div className="field">
            <label className="sr-only" htmlFor="child-name" data-i18n="child.name_label">{t("child.name_label")}</label>
            <input id="child-name" type="text" maxLength={NICKNAME_MAX} ref={field}
              placeholder={t("child.name_placeholder")} aria-describedby="child-name-error child-name-typed"
              data-i18n-attr="placeholder:child.name_placeholder" aria-invalid={missing || unfit(typed.note) || undefined}
              onInput={(event) => { setMissing(false); typed.onInput(event); consent.set({ name: event.currentTarget.value }); }}
              onBlur={typed.onBlur} onPaste={typed.onPaste}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.isComposing) return;
                event.preventDefault();
                primary.current?.click();
              }}
            />
            <p className="field-error" id="child-name-error" role="alert" hidden={!missing} data-i18n="child.name_error">{t("child.name_error")}</p>
            <TypedNote id="child-name-typed" typed={typed} words={(key, values) => t(`typed.${key}`, values)} />
          </div>
          <GradeField id="child-grade" selectRef={grade} onChoose={(value) => consent.set({ grade: value })} />
          {showStatistics && <LearningStatistics onChoose={setStatistics} />}
          <p className="question-help" id="child-plan" hidden={plan.open}>{plan.open ? "" : plan.text}</p>
        </div>
      </div>
      <div className={`${styles.screenFoot} question-actions`}>
        <button type="submit" className="link" id="child-later" data-i18n="child.later" hidden={!plan.open}
          disabled={saving} onClick={(event) => { clicked.current = event.currentTarget; }}>{t("child.later")}</button>
        <button type="submit" className="primary" id="child-start" data-i18n={plan.open ? "child.start" : "common.save"}
          disabled={saving} ref={primary} onClick={(event) => { clicked.current = event.currentTarget; }}>{t(plan.open ? "child.start" : "common.save")}</button>
      </div>
    </form>
  );
}
