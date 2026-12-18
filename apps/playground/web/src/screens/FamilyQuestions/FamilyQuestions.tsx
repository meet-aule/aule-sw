import type { ComponentChildren } from "preact";
import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { StudentSketch } from "../../components/StudentSketch.tsx";
import { INTERESTS, MAX_INTERESTS, TONES } from "../../contracts/student.ts";
import { useT } from "../../hooks.ts";
import { choose, finishInterview, GOALS, interview, MAX_GOALS } from "../../interview.ts";
import { go } from "../../screens.ts";
import { useStore } from "../../store.ts";
import { saveInterview } from "./save.ts";

type QuestionProps = {
  step: "likes" | "expect" | "tone";
  name?: string;
  help?: string;
  next?: string;
  saving?: boolean;
  children: ComponentChildren;
};

function Question({ step, name, help, next, saving, children }: QuestionProps) {
  const t = useT();
  const title = `interview.${step}_title`;
  const action = next ? "interview.next" : "interview.done";
  return (
    <form className="frame" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      if (next) go(next);
      else void saveInterview();
    }}>
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id={`family-${step}-title`} tabIndex={-1} data-i18n={title}>{t(title, { name })}</h2>
          {help && <p className="question-help" id={`family-${step}-help`} role="status" data-i18n={help}>{t(help)}</p>}
        </div>
        <div className="controls">{children}</div>
      </div>
      <div className={`${styles.screenFoot} question-actions`}>
        <button type="button" className="link" disabled={saving} onClick={finishInterview} data-i18n="interview.skip">{t("interview.skip")}</button>
        <button type="submit" className="primary" disabled={saving} data-i18n={action}>{t(action)}</button>
      </div>
    </form>
  );
}

function Choices({ step }: { step: "likes" | "expect" }) {
  const t = useT();
  const { current, saving } = useStore(interview);
  const likes = step === "likes";
  const options = likes ? INTERESTS : GOALS;
  const field = likes ? "interests" : "goals";
  const picked = current?.[field] ?? [];
  const full = picked.length >= (likes ? MAX_INTERESTS : MAX_GOALS);
  return (
    <Question step={step} name={current?.name} help={full ? "interview.limit" : `interview.${step}_help`}
      next={likes ? "family-expect" : "family-tone"} saving={saving}>
      <fieldset className="group" disabled={saving}
        aria-labelledby={`family-${step}-title`} aria-describedby={`family-${step}-help`}>
        <div className={likes ? styles.chips : "options"}>
          {options.map((value, index) => {
            const checked = picked.includes(value);
            const key = `${likes ? "interest" : "goal"}.${value}`;
            return (
              <label className={likes ? "chip" : "pick"} key={value}>
                <input type="checkbox" name={`family-${step}`} value={value} checked={checked} disabled={full && !checked}
                  onChange={event => choose({ [field]: event.currentTarget.checked
                    ? [...picked, value] : picked.filter(one => one !== value) })} />
                <span className={likes ? undefined : "option"} data-i18n={key}>{t(key)}</span>
                {likes && current && <StudentSketch index={index} interest={INTERESTS[index]} />}
              </label>
            );
          })}
        </div>
      </fieldset>
    </Question>
  );
}

export function FamilyInterests() {
  return <Choices step="likes" />;
}

export function FamilyExpectations() {
  return <Choices step="expect" />;
}

export function FamilyTone() {
  const t = useT();
  const { current, saving } = useStore(interview);
  return (
    <Question step="tone" saving={saving}>
      <fieldset className="group" disabled={saving} aria-labelledby="family-tone-title">
        <div className="tones">
          {TONES.map(tone => (
            <label className="tone" key={tone}>
              <input type="radio" name="family-tone" value={tone} checked={current?.tone === tone}
                onChange={() => choose({ tone })} />
              <span>
                <b data-i18n={`tone.${tone}`}>{t(`tone.${tone}`)}</b>
                <span data-i18n={`tone.${tone}_about`}>{t(`tone.${tone}_about`)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </Question>
  );
}
