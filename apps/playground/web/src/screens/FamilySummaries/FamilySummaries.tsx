import styles from "../../Playground.module.css";
import { useLayoutEffect, useRef } from "preact/hooks";

import { reportControl } from "../../ai-report.ts";
import { localeOf, wordsIn } from "../../i18n.ts";
import { load } from "../../reviews.ts";
import { useStore } from "../../store.ts";
import { summaries } from "./state.ts";
import { useLanguage, useT } from "../../hooks.ts";

/**
 * «Reportar este resumen» (ai-report.ts, FIGMA.md D57): the summary was written by Aule's AI, so the
 * family can say it is offensive or wrong. The control is the one under a line of Aule's in a session,
 * drawn here once for a summary and again when the language changes.
 */
function ReportSummary({ sessionId }: { sessionId: string }) {
  const language = useLanguage();
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    host.current?.replaceChildren(
      reportControl(document, { about: "summary", sessionId, say: key => wordsIn(language, `summary.${key}`) }),
    );
  }, [sessionId, language]);
  return <div ref={host}></div>;
}

export function FamilySummaries() {
  const t = useT();
  const state = useStore(summaries);
  const language = useLanguage();
  const status = state.phase === "failed" ? "summaries_failed" : state.phase === "loading" ? "summaries_loading"
    : state.phase === "ready" && !state.sessions.length ? "summaries_empty" : "";
  const retry = state.phase === "ready" ? "refresh" : "retry";
  return (
    <div className="frame">
      <header className="screen-head">
        <div className="head-row">
          <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
          <button type="button" className="link back" id="summaries-back" data-back="" data-i18n="summary.back_home">{t("summary.back_home")}</button>
        </div>
        <ol className="progress plain" aria-hidden="true"></ol>
      </header>
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="summaries-title" tabIndex={-1} data-i18n="screen.summaries">{state.name ? t("summary.summaries_title", { name: state.name }) : t("screen.summaries")}</h2>
          <p className="question-help" id="summaries-help" data-i18n="summary.summaries_help">{t("summary.summaries_help")}</p>
        </div>
        <div className="controls">
          <p className="small-help" id="summaries-status" role="status">{status && t(`summary.${status}`)}</p>
          {(["revisit", "ongoing"] as const).map(group => (
            <section key={group} className="known" id={`practice-${group}`} hidden={!state[group].length} aria-labelledby={`practice-${group}-title`}>
              <h3 id={`practice-${group}-title`} data-i18n={`summary.${group}`}>{t(`summary.${group}`)}</h3>
              <ul id={`practice-${group}-list`}>{state[group].map((skill, i) => <li key={i} lang="es">{skill}</li>)}</ul>
            </section>
          ))}
          <ul className={styles.reviewList} id="summary-list" aria-label={t("summary.summary_list")} data-i18n-attr="aria-label:summary.summary_list">
            {state.sessions.map((session, i) => {
              const date = new Date(`${session.day}T12:00:00`);
              const when = Number.isNaN(date.getTime()) ? t("summary.summary")
                : date.toLocaleDateString(localeOf(language), { day: "numeric", month: "long", year: "numeric" });
              return (
                <li key={i}>
                  <h3>{when}</h3><p>{session.summary}</p>
                  {session.next && <><h4>{t("summary.next_session")}</h4><p>{session.next}</p></>}
                  {session.session_id && <ReportSummary sessionId={session.session_id} />}
                </li>
              );
            })}
          </ul>
          <button type="button" className="link" id="summaries-retry" hidden={state.phase === "idle" || state.phase === "loading"} onClick={load} data-i18n={`summary.${retry}`}>{t(`summary.${retry}`)}</button>
        </div>
      </div>
      <div className={styles.screenFoot}></div>
    </div>
  );
}
