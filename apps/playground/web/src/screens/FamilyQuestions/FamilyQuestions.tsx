import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { FAMILY_ANSWERS, MAX_ANSWER_CHARS, type FamilyAnswer } from "../../contracts/family-words.ts";
import { canRecord, recorder, startRecording, stopRecording } from "../../family-recorder.ts";
import { useT } from "../../hooks.ts";
import { addWords, answer, interview } from "../../interview.ts";
import { stopClip } from "../../question-voice.ts";
import { go } from "../../screens.ts";
import { useStore } from "../../store.ts";
import { saveInterview, skipInterview } from "./save.ts";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** The answer said aloud: one tap to talk, another to end. */
function Speak({ question }: { question: FamilyAnswer }) {
  const t = useT();
  const { current, saving } = useStore(interview);
  const { state, seconds, problem } = useStore(recorder);
  const recording = state === "recording";
  const label = `interview.${recording ? "talk_end" : state === "writing" ? "talk_writing" : "talk"}`;
  return (
    <div className="family-talk">
      <button type="button" className="family-mic" aria-pressed={recording} disabled={saving || state === "asking" || state === "writing"}
        onClick={() => {
          if (recording) stopRecording();
          else if (current) {
            // The microphone hears the guardian, not Aule's question.
            stopClip();
            void startRecording(current.id, words => addWords(question, words));
          }
        }}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {recording ? <rect x="6" y="6" width="12" height="12" rx="2" /> : <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm6-3a6 6 0 0 1-12 0M12 18v3" />}
        </svg>
        <span data-i18n={label}>{t(label)}</span>
        {recording && <span className="family-clock" aria-hidden="true">{clock(seconds)}</span>}
      </button>
      <p className="small-help" role="status">{t(problem ? `interview.talk_${problem}` : "interview.talk_help")}</p>
    </div>
  );
}

function Question({ question }: { question: FamilyAnswer }) {
  const t = useT();
  const { current, saving, voice } = useStore(interview);
  const { state } = useStore(recorder);
  const next = FAMILY_ANSWERS[FAMILY_ANSWERS.indexOf(question) + 1];
  const title = `interview.${question}_title`;
  const help = `interview.${question}_help`;
  const action = next ? "interview.next" : "interview.done";
  const speak = voice && canRecord();
  const writes = speak ? "interview.write" : "interview.write_only";
  // An answer being said or written down is waited for, never left behind.
  const busy = saving || state !== "idle";
  return (
    <form className="frame" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      if (next) go(`family-${next}`);
      else void saveInterview();
    }}>
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id={`family-${question}-title`} tabIndex={-1} data-i18n={title}>{t(title, { name: current?.name })}</h2>
          <p className="question-help" id={`family-${question}-help`} data-i18n={help}>{t(help)}</p>
        </div>
        <div className="controls">
          {speak && <Speak question={question} />}
          <div className="field family-answer">
            <label htmlFor={`family-${question}-answer`} data-i18n={writes}>{t(writes)}</label>
            <textarea id={`family-${question}-answer`} rows={5} maxLength={MAX_ANSWER_CHARS} disabled={saving} placeholder={t(`interview.${question}_example`)}
              data-i18n-attr={`placeholder:interview.${question}_example`}
              aria-describedby={`family-${question}-help`} value={current?.[question] ?? ""}
              onInput={event => answer(question, event.currentTarget.value)} />
          </div>
        </div>
      </div>
      <div className={`${styles.screenFoot} question-actions`}>
        <button type="button" className="link" disabled={saving} onClick={() => skipInterview(question)} data-i18n="interview.skip">{t("interview.skip")}</button>
        <button type="submit" className="primary" disabled={busy} data-i18n={action}>{t(action)}</button>
      </div>
    </form>
  );
}

export const FamilyAbout = () => <Question question="about" />;
export const FamilyHopes = () => <Question question="hopes" />;
export const FamilyCare = () => <Question question="care" />;
