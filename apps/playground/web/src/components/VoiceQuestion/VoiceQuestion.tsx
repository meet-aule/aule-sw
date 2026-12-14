import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import styles from "../../Playground.module.css";
import { ANSWER_SECONDS, type Question, type VoiceAnswer } from "../../contracts/interview.ts";
import { useLanguageChange, useOnShow, useT } from "../../hooks.ts";
import { locale, t } from "../../i18n.ts";
import { interview } from "../../interview.ts";
import { recordAnswer, transcribe } from "../../interview-audio.ts";
import { current, onHide } from "../../screens.ts";
import { useFamilyReset } from "../../useFamilyReset.ts";

const steps = {
  grade: { screen: "p06-grade", title: "interview.grade_title" },
  expectation: { screen: "p06", title: "interview.expect_title" },
  interests: { screen: "p07", title: "interview.likes_title" },
};

type Phase =
  | { kind: "off" | "ready" | "opening" | "sending" }
  | { kind: "recording"; stop: () => void }
  | { kind: "preview"; clip: Blob }
  | { kind: "review"; answer: VoiceAnswer }
  | { kind: "error"; reason: "mic" | "silent" | "unavailable" | "limit" };

/** One visit to one question owns the speech, microphone, clip and request. */
export function useVoiceQuestion(question: Question, received?: (answer: VoiceAnswer) => void) {
  const { screen, title } = steps[question];
  const [phase, setPhase] = useState<Phase>({ kind: "off" });
  const [quiet, setQuiet] = useState(false);
  const speaking = useRef<SpeechSynthesisUtterance | null>(null);
  const operation = useRef<AbortController | null>(null);

  function stopReading() {
    if (!speaking.current) return;
    speaking.current = null;
    window.speechSynthesis.cancel();
  }

  function read() {
    stopReading();
    if (document.hidden) return;
    try {
      // Only the fixed question is read aloud, never the family's answer.
      const utterance = new SpeechSynthesisUtterance(t(title));
      utterance.lang = locale();
      utterance.onerror = () => {
        if (speaking.current === utterance) setQuiet(true);
      };
      utterance.onend = () => {
        if (speaking.current === utterance) speaking.current = null;
      };
      setQuiet(false);
      speaking.current = utterance;
      window.speechSynthesis.speak(utterance);
    } catch {
      speaking.current = null;
      setQuiet(true);
    }
  }

  function stop() {
    stopReading();
    operation.current?.abort();
    operation.current = null;
  }

  function cancel() {
    stop();
    setPhase({ kind: "ready" });
  }

  function leave() {
    stop();
    setPhase({ kind: "off" });
  }

  function enter() {
    if (!interview.current?.voice) return leave();
    cancel();
    read();
  }
  useOnShow(screen, enter);
  useFamilyReset(leave);
  useLanguageChange(() => { if (current() === screen) enter(); });
  useLayoutEffect(() => {
    const off = onHide(screen, leave);
    const pause = () => {
      if (current() !== screen || !interview.current?.voice) return;
      stop();
      // Clear unsent audio, but keep an answer already being edited.
      setPhase(previous => previous.kind === "review" ? previous : { kind: "ready" });
    };
    const visibility = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pause);
    return () => {
      off();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pause);
      stop();
    };
  }, [screen]);

  async function record() {
    stop();
    const controller = new AbortController();
    operation.current = controller;
    setPhase({ kind: "opening" });
    try {
      const clip = await recordAnswer(controller.signal, stop => setPhase({ kind: "recording", stop }));
      if (!controller.signal.aborted) setPhase({ kind: "preview", clip });
    } catch {
      if (!controller.signal.aborted) setPhase({ kind: "error", reason: "mic" });
    }
  }

  async function send() {
    const draft = interview.current;
    if (!draft || phase.kind !== "preview") return;
    const controller = new AbortController();
    operation.current = controller;
    setPhase({ kind: "sending" });
    try {
      const answer = await transcribe(phase.clip, draft.id, question, controller.signal);
      if (controller.signal.aborted || interview.current !== draft || current() !== screen) return;
      setPhase({ kind: "review", answer });
      received?.(answer);
    } catch (error) {
      if (controller.signal.aborted) return;
      const reason = error instanceof Error ? error.message : "";
      setPhase({ kind: "error", reason: reason === "limit" || reason === "silent" ? reason : "unavailable" });
    }
  }

  function manual() {
    if (interview.current) interview.current.voice = false;
    leave();
  }
  return {
    phase, quiet, read, record, send, cancel, manual,
    enabled: phase.kind !== "off",
    pending: ["opening", "recording", "preview", "sending"].includes(phase.kind),
    answer: phase.kind === "review" ? phase.answer : null,
  };
}

export function Microphone() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="13" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v4M9 22h6" />
    </svg>
  );
}

function Preview({ clip }: { clip: Blob }) {
  const t = useT();
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const player = audio.current!;
    const url = URL.createObjectURL(clip);
    player.src = url;
    return () => {
      player.pause();
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(url);
    };
  }, [clip]);
  async function toggle() {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) return player.pause();
    setFailed(false);
    try {
      await player.play();
    } catch {
      if (audio.current === player) {
        setPlaying(false);
        setFailed(true);
      }
    }
  }
  return (
    <>
      <audio ref={audio} hidden preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <button type="button" className="option" onClick={toggle}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d={playing ? "M4 3h4v14H4zM12 3h4v14h-4z" : "M5 2l13 8-13 8z"} />
        </svg>
        {t(playing ? "voice.pause" : "voice.listen")}
      </button>
      {failed && <p role="status">{t("voice.play_failed")}</p>}
    </>
  );
}

function Recording({ stop }: { stop: () => void }) {
  const t = useT();
  const [left, setLeft] = useState(ANSWER_SECONDS);
  useLayoutEffect(() => {
    const end = Date.now() + ANSWER_SECONDS * 1000;
    const timer = window.setInterval(() => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000))), 250);
    return () => clearInterval(timer);
  }, []);
  return (
    <button type="button" className={styles.voiceStop} onClick={stop}>
      <span aria-hidden="true">■</span> {t("voice.stop")} <span aria-hidden="true">{left} s</span>
    </button>
  );
}

/** Optional, web-only controls for the three questions on the family's paper screens. */
export function VoiceQuestion({ voice, editing, children }: {
  voice: ReturnType<typeof useVoiceQuestion>;
  editing?: boolean;
  children?: ComponentChildren;
}) {
  const t = useT();
  const { phase, pending } = voice;
  const panel = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  useLayoutEffect(() => {
    const box = panel.current;
    if (!box) {
      keyboard.current = false;
      return;
    }
    // A keyboard action replaces its own button. Keep the next action in
    // reach, unless the adult has already moved on to the written form.
    if (!keyboard.current || document.hidden) return;
    if (document.activeElement !== document.body && !box.contains(document.activeElement)) return;
    const action = phase.kind === "recording" || phase.kind === "preview" || phase.kind === "ready";
    box.querySelector<HTMLElement>(action ? "button" : '[role="status"]')?.focus();
  }, [phase.kind]);
  if (!voice.enabled) return null;
  const limited = phase.kind === "error" && phase.reason === "limit";
  return (
    <div ref={panel} className={styles.voiceBox} data-voice={phase.kind}
      onClickCapture={event => { keyboard.current = event.detail === 0; }}>
      <div role="status" tabIndex={-1}>
        {phase.kind === "ready" && t(voice.quiet ? "voice.quiet" : "voice.hint", { seconds: ANSWER_SECONDS })}
        {phase.kind === "error" && t(`voice.${phase.reason}`)}
        {pending && t(`voice.${phase.kind}`)}
        {phase.kind === "review" && (editing
          ? t("voice.review")
          : <><strong>{t("voice.heard")}</strong> <q>{phase.answer.text}</q></>)}
      </div>
      {phase.kind === "preview" && <Preview clip={phase.clip} />}
      {phase.kind === "review" && children}
      <div className={styles.voiceActions}>
        {!pending && !limited && phase.kind !== "review" && (
          <button type="button" className={styles.voiceButton} onClick={voice.record}>
            <Microphone /> {t("voice.record")}
          </button>
        )}
        {phase.kind === "recording" && <Recording stop={phase.stop} />}
        {phase.kind === "preview" && <button type="button" className={styles.voiceButton} onClick={voice.send}>{t("voice.send")}</button>}
        {phase.kind === "preview" || phase.kind === "review"
          ? <button type="button" className="link" onClick={voice.record}>{t("voice.again")}</button>
          : !pending && !voice.quiet && <button type="button" className="link" onClick={voice.read}>{t("voice.replay")}</button>}
        <button type="button" className="link" onClick={pending ? voice.cancel : voice.manual}>
          {t(pending ? "voice.cancel" : "voice.manual")}
        </button>
      </div>
    </div>
  );
}
