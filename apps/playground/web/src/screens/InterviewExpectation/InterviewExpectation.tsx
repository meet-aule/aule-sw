import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { useRef, useState } from "preact/hooks";
import { VoiceQuestion, useVoiceQuestion } from "../../components/VoiceQuestion/VoiceQuestion.tsx";
import { TypedNote, useTypedNote } from "../../components/TypedNote/TypedNote.tsx";
import { useFamilyReset } from "../../useFamilyReset.ts";
import { interview } from "../../interview.ts";
import { go } from "../../screens.ts";
import { useOnShow, useT } from "../../hooks.ts";

export function InterviewExpectation() {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const typed = useTypedNote();
  const [replace, setReplace] = useState(false);
  const [tooLong, setTooLong] = useState(false);
  function fill(text: string) {
    if (!field.current) return;
    field.current.value = text;
    setTooLong(text.length > field.current.maxLength);
    setReplace(false);
    typed.reset();
  }
  const voice = useVoiceQuestion("expectation", answer => {
    // Never overwrite a note the adult typed or already had on file.
    if (field.current?.value.trim()) setReplace(true);
    else fill(answer.text);
  });
  useOnShow("p06", () => fill(interview.current?.note ?? ""));
  useFamilyReset(() => fill(""));

  function next(event: SubmitEvent) {
    event.preventDefault();
    if (!interview.current || !field.current || voice.pending) return;
    const note = typed.check(field.current.value).kept;
    if (note.length > 200) {
      setTooLong(true);
      field.current.focus();
      return;
    }
    interview.current.note = note;
    go("p07");
  }

  return (
    <form className={`frame ${styles.interview}`} id="expect-form" onSubmit={next} noValidate autoComplete="off">
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <p className="question-step" data-i18n="interview.step_2">{t("interview.step_2")}</p>
          <h2 className="question-title" id="p06-title" tabIndex={-1} data-i18n="interview.expect_title">{t("interview.expect_title")}</h2>
          <VoiceQuestion voice={voice} editing={!replace}>
            {replace && <button type="button" className="primary" onClick={() => {
              if (voice.answer) fill(voice.answer.text);
              field.current?.focus();
            }}>{t("voice.replace")}</button>}
          </VoiceQuestion>
        </div>
        <div className="controls">
          <div className="field">
            <label className="sr-only" htmlFor="expect" data-i18n="interview.expect_label">{t("interview.expect_label")}</label>
            <textarea ref={field} onInput={event => {
              typed.onInput(event);
              setTooLong(event.currentTarget.value.length > event.currentTarget.maxLength);
            }} onBlur={typed.onBlur} onPaste={typed.onPaste} aria-invalid={tooLong}
              id="expect" rows={3} maxLength={200} placeholder={t("interview.expect_placeholder")} aria-describedby="expect-help expect-typed" data-i18n-attr="placeholder:interview.expect_placeholder"></textarea>
            <p className="small-help" id="expect-help" role="status" data-i18n={tooLong ? "voice.shorten" : "interview.expect_help"}>
              {t(tooLong ? "voice.shorten" : "interview.expect_help")}
            </p>
            <TypedNote id="expect-typed" typed={typed} words={(key, values) => t(`typed.${key}`, values)} />
          </div>
          <div className={styles.screenFoot}>
            <button type="button" className="link" id="expect-skip" onClick={() => go("p07")} data-i18n="interview.skip">{t("interview.skip")}</button>
            <button type="submit" className="primary" disabled={voice.pending || tooLong} data-i18n={voice.enabled ? "voice.confirm" : "common.next"}>
              {t(voice.enabled ? "voice.confirm" : "common.next")}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
