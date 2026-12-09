import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { useRef } from "preact/hooks";
import { TypedNote, useTypedNote } from "../../components/TypedNote/TypedNote.tsx";
import { useFamilyReset } from "../../useFamilyReset.ts";
import { interview } from "../../interview.ts";
import { go } from "../../screens.js";
import { useOnShow, useT } from "../../hooks.ts";

export function InterviewExpectation() {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const typed = useTypedNote();
  const reset = () => {
    if (field.current) field.current.value = interview.current?.note ?? "";
    typed.reset();
  };
  useOnShow("p06", reset);
  useFamilyReset(() => {
    if (field.current) field.current.value = "";
    typed.reset();
  });

  function next(event: SubmitEvent) {
    event.preventDefault();
    if (!interview.current || !field.current) return;
    interview.current.note = typed.check(field.current.value).kept.slice(0, 200);
    go("p07");
  }

  return (
    <form className="frame" id="expect-form" onSubmit={next} noValidate autoComplete="off">
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <p className="question-step" data-i18n="interview.step_2">{t("interview.step_2")}</p>
          <h2 className="question-title" id="p06-title" tabIndex={-1} data-i18n="interview.expect_title">{t("interview.expect_title")}</h2>
        </div>
        <div className="controls">
          <div className="field">
            <label className="sr-only" htmlFor="expect" data-i18n="interview.expect_label">{t("interview.expect_label")}</label>
            <textarea ref={field} onInput={typed.onInput} onBlur={typed.onBlur} onPaste={typed.onPaste}
              id="expect" rows={3} maxLength={200} placeholder={t("interview.expect_placeholder")} aria-describedby="expect-help expect-typed" data-i18n-attr="placeholder:interview.expect_placeholder"></textarea>
            <p className="small-help" id="expect-help" data-i18n="interview.expect_help">{t("interview.expect_help")}</p>
            <TypedNote id="expect-typed" typed={typed} words={(key, values) => t(`typed.${key}`, values)} />
          </div>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="link" id="expect-skip" onClick={() => go("p07")} data-i18n="interview.skip">{t("interview.skip")}</button>
        <button type="submit" className="primary" data-i18n="common.next">{t("common.next")}</button>
      </div>
    </form>
  );
}
