import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { VoiceQuestion, useVoiceQuestion } from "../../components/VoiceQuestion/VoiceQuestion.tsx";
import { useRef, useState } from "preact/hooks";
import { say } from "../../api.ts";
import { TypedNote, useTypedNote } from "../../components/TypedNote/TypedNote.tsx";
import { interview } from "../../interview.ts";
import { LIKES, interestsFrom } from "../../steps.ts";
import { useFamilyReset } from "../../useFamilyReset.ts";
import { saveInterview } from "./save.ts";
import { useOnShow, useT } from "../../hooks.ts";

export function InterviewInterests() {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  const typed = useTypedNote();
  const [picked, setPicked] = useState<string[]>([]);
  const [unchecked, setUnchecked] = useState<string[]>([]);
  const [offerText, setOfferText] = useState(false);
  const voice = useVoiceQuestion("interests", answer => {
    setUnchecked([]);
    // An interest outside the six categories can still be dictated. The
    // adult chooses whether to copy it into the editable field.
    const input = field.current;
    setOfferText(!!input && !input.value && !answer.likes?.length && answer.text.length <= input.maxLength);
  });
  const chosen = LIKES.filter(like => picked.includes(like) || (voice.answer?.likes?.includes(like) && !unchecked.includes(like)));
  const [saving, setSaving] = useState(false);
  const attempt = useRef<symbol | null>(null);

  function fill(selected: string[], more: string) {
    setPicked(selected);
    if (field.current) field.current.value = more;
    typed.reset();
  }
  useOnShow("p07", () => fill(interview.current?.picked ?? [], interview.current?.typed ?? ""));
  useFamilyReset(() => {
    attempt.current = null;
    setSaving(false);
    fill([], "");
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!interview.current || !field.current || attempt.current || voice.pending) return;
    const more = typed.check(field.current.value).kept;
    const result = interestsFrom(chosen, more);
    if (result.error) return say(t(result.error === "too_many" ? "common.too_many_likes" : "interview.like_too_long"));
    Object.assign(interview.current, { picked: chosen, typed: more });
    const id = Symbol();
    attempt.current = id;
    setSaving(true);
    try {
      await saveInterview(result.interests ?? []);
    } finally {
      if (attempt.current === id) {
        attempt.current = null;
        setSaving(false);
      }
    }
  }

  return (
    <form className={`frame ${styles.interview}`} id="likes-form" onSubmit={submit} noValidate autoComplete="off">
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <p className="question-step" data-i18n="interview.step_3">{t("interview.step_3")}</p>
          <h2 className="question-title" id="p07-title" tabIndex={-1} data-i18n="interview.likes_title">{t("interview.likes_title")}</h2>
          <p className="question-help" data-i18n="interview.likes_help">{t("interview.likes_help")}</p>
          <VoiceQuestion voice={voice}>
            <p className="small-help">{t("voice.check")}</p>
            {offerText && <button type="button" className="primary" onClick={() => {
              if (!field.current || !voice.answer) return;
              field.current.value = voice.answer.text.replace(/[.!?]+$/, "");
              setOfferText(false);
              typed.reset();
              field.current.focus();
            }}>{t("voice.add")}</button>}
          </VoiceQuestion>
        </div>
        <div className="controls spaced">
          <fieldset className="options wrap" id="likes">
            <legend className="sr-only" data-i18n="interview.likes_legend">{t("interview.likes_legend")}</legend>
            {LIKES.map(like => (
              <label className="pick" key={like}>
                <input type="checkbox" name="likes" value={like} checked={chosen.includes(like)}
                  onChange={e => {
                    const checked = e.currentTarget.checked;
                    setUnchecked(previous => checked ? previous.filter(one => one !== like) : [...previous, like]);
                    setPicked(previous => LIKES.filter(one => one === like ? checked : previous.includes(one)));
                  }} />
                <span className="option" data-i18n={`like.${like.toLowerCase()}`}>{t(`like.${like.toLowerCase()}`)}</span>
              </label>
            ))}
          </fieldset>
          <div className="field">
            <label htmlFor="likes-more" data-i18n="interview.likes_more">{t("interview.likes_more")}</label>
            <input ref={field} onInput={event => {
              setOfferText(false);
              typed.onInput(event);
            }} onBlur={typed.onBlur} onPaste={typed.onPaste}
              id="likes-more" type="text" maxLength={200} placeholder={t("interview.likes_more_placeholder")} aria-describedby="likes-help likes-more-typed" data-i18n-attr="placeholder:interview.likes_more_placeholder" />
            <p className="small-help" id="likes-help" data-i18n="interview.likes_more_help">{t("interview.likes_more_help")}</p>
            <TypedNote id="likes-more-typed" typed={typed} words={(key, values) => t(`typed.${key}`, values)} />
          </div>
          <div className={styles.screenFoot}>
            <button type="submit" className="primary" disabled={saving || voice.pending} data-i18n={voice.enabled ? "voice.save" : "common.next"}>
              {t(voice.enabled ? "voice.save" : "common.next")}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
