import { useLayoutEffect, useMemo, useRef } from "preact/hooks";

import styles from "../../Playground.module.css";
import type { ExamQuestion, ExamReply } from "../../contracts/exam.ts";
import { music, toggleMusic } from "../../exam-music.ts";
import { answers, listen, mark, next, pause, previous, retryExam, unknown, write } from "../../exam.ts";
import { useT } from "../../hooks.ts";
import { useStore } from "../../store.ts";
import { renderVisual } from "../../visuals.ts";
import { exam } from "./state.ts";

// Some word of an answer, or the whole of it, that half the column would not hold in one or two lines.
const long = (options: string[]) => options.some(option => option.length > 24 || option.split(/\s+/).some(word => word.length > 11));

/** A question's drawing, from the board's renderer; one it cannot make is left out. */
function Figure({ question }: { question: ExamQuestion }) {
  const drawing = useMemo(() => {
    try {
      return question.figure ? renderVisual(question.figure, undefined, "es") : "";
    } catch {
      return "";
    }
  }, [question]);
  return drawing ? <div className={styles.examFigure} dangerouslySetInnerHTML={{ __html: drawing }}></div> : null;
}

function Options({ question, reply, busy }: { question: ExamQuestion; reply?: ExamReply | null; busy: boolean }) {
  const marked = reply?.choice !== undefined;
  return (
    <div className="exam-options" role="group" aria-labelledby="exam-title" lang="es"
      data-marked={marked || undefined} data-long={long(question.options) || undefined}>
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
  const { phase, sheet, at, draft, busy, aloud, notice } = useStore(exam);
  const { on } = useStore(music);
  const title = useRef<HTMLHeadingElement>(null);
  const question = sheet?.questions[at];
  const total = sheet?.questions.length ?? 0;
  const reply = draft ?? (question ? sheet?.answers[question.n] : null);
  // «No lo sé» was kept: the question can be passed again without answering it.
  const passed = !draft && question !== undefined && question.n in (sheet?.answers ?? {});
  const ready = answers(reply) || passed;
  // Each question takes the focus as a screen of its own would.
  useLayoutEffect(() => {
    if (!question) return;
    title.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }, [sheet?.id, at]);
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
  const says = phase === "failed" ? "failed" : phase === "loading" ? "loading" : notice;
  return (
    <div className="frame exam-frame">
      <header className="exam-head">
        <div className="exam-bar">
          <button type="button" className="exam-back" id="exam-back" aria-label={t("exam.previous")} disabled={at === 0} onClick={previous}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
          </button>
          <p className="exam-place" id="exam-place">{question && t("exam.of", { n: at + 1, total })}</p>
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
        <div className="exam-steps" aria-hidden="true">
          {sheet?.questions.map((one, index) => (
            <i key={one.n} data-step={index === at ? "now" : one.n in sheet.answers ? "done" : undefined}></i>
          ))}
        </div>
      </header>
      <div className="exam-ask">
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
      </div>
      {question && <Figure question={question} />}
      {question && (question.options.length
        ? <Options question={question} reply={reply} busy={busy} />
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
          <button type="button" className="exam-go" id="exam-next" disabled={!ready || busy} onClick={next}>
            {t(at + 1 < total ? "exam.next" : "exam.finish")}
          </button>
        </>}
        {phase === "failed" && <button type="button" className="exam-go" onClick={retryExam}>{t("exam.retry")}</button>}
      </div>
    </div>
  );
}
