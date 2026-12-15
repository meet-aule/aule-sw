import styles from "../../Playground.module.css";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { Microphone } from "../../components/VoiceQuestion/VoiceQuestion.tsx";
import { useState } from "preact/hooks";
import { account } from "../../account.ts";
import { useOnShow, useT } from "../../hooks.ts";
import { interview } from "../../interview.ts";
import { canRecord } from "../../interview-audio.ts";
import { go } from "../../screens.ts";

export function InterviewIntro() {
  const t = useT();
  const [offerVoice, setOfferVoice] = useState(false);
  useOnShow("p05", () => {
    const student = account().students?.find(one => one.id === interview.current?.id);
    setOfferVoice(student?.voiceInterview === true && canRecord());
  });
  const start = (voice: boolean) => {
    if (!interview.current) return;
    interview.current.voice = voice;
    go("p06-grade");
  };
  return (
    <div className={`frame ${styles.interview}`}>
      <ScreenHead t={t} back progress="steps" />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p05-title" tabIndex={-1} data-i18n="interview.title">{t("interview.title")}</h2>
          <p className="question-help"><span data-i18n="interview.intro">{t("interview.intro")}</span><br /><span data-i18n="interview.intro_more">{t("interview.intro_more")}</span></p>
        </div>
        <div className="controls">
          {offerVoice && (
            <div className={styles.voiceBox}>
              <p id="voice-intro">{t("voice.intro")}</p>
              <p className="small-help" id="voice-privacy">{t("voice.privacy")}</p>
              <button type="button" className={styles.voiceButton} id="interview-voice" aria-describedby="voice-intro voice-privacy" onClick={() => start(true)}>
                <Microphone /> {t("voice.start")}
              </button>
            </div>
          )}
          <div className={styles.screenFoot}>
            <button type="button" className="link" id="interview-later" onClick={() => go("home")} data-i18n="interview.later">{t("interview.later")}</button>
            <button type="button" className="primary" id="interview-start" onClick={() => start(false)} data-i18n={offerVoice ? "voice.written" : "interview.start"}>
              {t(offerVoice ? "voice.written" : "interview.start")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
