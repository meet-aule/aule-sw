import { useLayoutEffect, useMemo, useRef } from "preact/hooks";

import styles from "../../Playground.module.css";
import type { ExamQuestion, ExamReply } from "../../contracts/exam.ts";
import { music, toggleMusic } from "../../exam-music.ts";
import { answers, begin, listen, mark, next, pause, previous, retryExam, unknown, write } from "../../exam.ts";
import { useT } from "../../hooks.ts";
import { useStore } from "../../store.ts";
import { renderVisual } from "../../visuals.ts";
import { exam } from "./state.ts";

// Some word of an answer, or the whole of it, that half the column would not hold in one or two lines.
const long = (options: string[]) => options.some(option => option.length > 24 || option.split(/\s+/).some(word => word.length > 11));

/** A question's drawing, from the board's renderer; one it cannot make is left out. */
function figureOf(question?: ExamQuestion) {
  try {
    return question?.figure ? renderVisual(question.figure, undefined, "es") : "";
  } catch {
    return "";
  }
}

/** The answers to tap; `plain` beside bars that have the tiles' colours (D93). */
function Options({ question, reply, busy, plain }: { question: ExamQuestion; reply?: ExamReply | null; busy: boolean; plain: boolean }) {
  const marked = reply?.choice !== undefined;
  return (
    <div className="exam-options" role="group" aria-labelledby="exam-title" lang="es"
      data-marked={marked || undefined} data-long={long(question.options) || undefined} data-plain={plain || undefined}>
      {question.options.map((option, index) => (
        <button type="button" className="exam-option" key={index} aria-pressed={reply?.choice === index}
          aria-disabled={busy || undefined} onClick={() => mark(index)}>
          <span>{option}</span>
        </button>
      ))}
    </div>
  );
}

export function Exam() {
  const t = useT();
  const { student, phase, sheet, at, draft, busy, aloud, notice } = useStore(exam);
  const { on } = useStore(music);
  const title = useRef<HTMLHeadingElement>(null);
  const handover = phase === "handover";
  const question = handover ? undefined : sheet?.questions[at];
  const total = sheet?.questions.length ?? 0;
  const figure = useMemo(() => figureOf(question), [question]);
  const reply = draft ?? (question ? sheet?.answers[question.n] : null);
  // «No lo sé» was kept: the question can be passed again without answering it.
  const passed = !draft && question !== undefined && question.n in (sheet?.answers ?? {});
  const ready = answers(reply) || passed;
  // Each question takes the focus as a screen of its own would, and so does whose turn it is.
  useLayoutEffect(() => {
    if (!question && !handover) return;
    title.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }, [sheet?.id, at, handover]);
  // A phone's keyboard covers the foot of the page: what it covers is left free under the buttons.
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const place = () => {
      const covered = view.scale > 1 ? 0 : Math.max(0, Math.round(innerHeight - view.height - view.offsetTop));
      root.style.setProperty("--keys", `${covered}px`);
      return covered;
    };
    // The answer being typed is kept in sight over them.
    const resized = () => {
      if (place() && document.activeElement?.id === "exam-answer") document.activeElement.scrollIntoView({ block: "nearest" });
    };
    place();
    view.addEventListener("resize", resized);
    view.addEventListener("scroll", place);
    return () => {
      view.removeEventListener("resize", resized);
      view.removeEventListener("scroll", place);
      root.style.removeProperty("--keys");
    };
  }, []);
  const says = phase === "failed" || phase === "loading" ? phase : notice;
  return (
    // Safari on a phone shows a button pressed (`:active`) only where something listens to the touch.
    <div className="frame exam-frame" onTouchStart={() => undefined}>
      <header>
        <div className="exam-bar">
          <button type="button" className="exam-back" id="exam-back" aria-label={t("exam.previous")} disabled={at === 0} onClick={previous}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
          </button>
          <p className="sr-only" id="exam-place">{question && t("exam.of", { n: at + 1, total })}</p>
          <progress className="exam-progress" aria-hidden="true" value={question ? at + 1 : 0} max={total || 1}></progress>
          <div className="exam-side">
            <button type="button" className="exam-music" id="exam-music" aria-label={t("exam.music")} aria-pressed={on} onClick={toggleMusic}>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" />
                {!on && <path d="M4 3.5 20 20.5" />}
              </svg>
            </button>
            <button type="button" className="link" id="exam-pause" onClick={pause}>{t("exam.pause")}</button>
          </div>
        </div>
      </header>
      {handover ? (
        <div className="exam-handover">
          <h2 className="exam-title" id="exam-title" ref={title} tabIndex={-1}>{t("exam.turn_of", { name: student?.name })}</h2>
          <p>{t("exam.turn_says", { total })}</p>
        </div>
      ) : <div className="exam-ask">
        <h2 className="exam-title" id="exam-title" ref={title} tabIndex={-1} lang={question ? "es" : undefined}
          data-long={question && question.text.length > 130 ? "" : undefined}>{question?.text ?? t("screen.exam")}</h2>
        {question?.audio && (
          <button type="button" className="exam-listen" id="exam-listen" aria-label={t("exam.listen")} aria-pressed={aloud} onClick={listen}>
            <span>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 9.5h3.2l4.3-3.6v12.2l-4.3-3.6H4z" /><path d="M15.3 9.2a4 4 0 0 1 0 5.6" /><path d="M17.9 6.6a7.6 7.6 0 0 1 0 10.8" />
              </svg>
            </span>
          </button>
        )}
      </div>}
      {figure && <div className={styles.examFigure} dangerouslySetInnerHTML={{ __html: figure }}></div>}
      {question && (question.options.length
        ? <Options question={question} reply={reply} busy={busy} plain={figure.includes(' data-tones="')} />
        : (
          <form className="exam-typed" onSubmit={event => { event.preventDefault(); if (ready) next(); }}>
            <label>
              <span className="sr-only">{t("exam.answer")}</span>
              <input id="exam-answer" type="text" inputMode={question.keys} autoComplete="off" maxLength={20} aria-describedby="exam-status"
                value={reply?.typed ?? ""} readOnly={busy} onInput={event => write(event.currentTarget.value)} />
            </label>
            {question.unit && <span lang="es">{question.unit}</span>}
          </form>
        ))}
      <p className="exam-status" id="exam-status" role="status" data-error={phase !== "loading" || undefined}>{says && t(`exam.${says}`)}</p>
      <div className="exam-foot">
        {question && <>
          <button type="button" className="exam-skip" id="exam-unknown" disabled={busy} onClick={unknown}>{t("exam.unknown")}</button>
          <button type="button" className="copper-go" id="exam-next" disabled={!ready || busy} onClick={next}>
            {t(at + 1 < total ? "exam.next" : "exam.finish")}
          </button>
        </>}
        {handover && <button type="button" className="copper-go" id="exam-begin" onClick={begin}>{t("exam.begin")}</button>}
        {phase === "failed" && <button type="button" className="copper-go" onClick={retryExam}>{t("exam.retry")}</button>}
      </div>
    </div>
  );
}
