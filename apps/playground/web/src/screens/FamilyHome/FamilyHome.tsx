import styles from "../../Playground.module.css";
import { LanguagePicker } from "../../components/LanguagePicker/LanguagePicker.tsx";
import { go } from "../../screens.ts";
import { planLine } from "../../steps.ts";
import { useStore } from "../../store.ts";
import { familyHome } from "./state.ts";
import { StudentRow } from "./StudentRow.tsx";
import { useLanguage, useT } from "../../hooks.ts";

export function FamilyHome() {
  const t = useT();
  const language = useLanguage();
  const home = useStore(familyHome);
  const plan = planLine(home.plan, language);
  const name = home.name.trim().replace(/\.+$/, "");
  // The HTTP server stamps the build after prerendering; hydration reads that same stamp.
  const build = typeof document === "undefined" ? "{{build}}" : document.querySelector("#account .build")?.textContent;
  const empty = home.students.length === 0;
  return (
    <div className="frame">
      <header className="screen-head">
        <div className="head-row">
          <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
          <details className="home-menu" id="home-menu">
            <summary id="home-menu-toggle" aria-label={t("home.menu")} data-i18n-attr="aria-label:home.menu">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" aria-hidden="true" focusable="false">
                <rect x="2.8125" y="2.8125" width="4.5" height="4.5" rx="1" />
                <rect x="10.6875" y="2.8125" width="4.5" height="4.5" rx="1" />
                <rect x="2.8125" y="10.6875" width="4.5" height="4.5" rx="1" />
                <rect x="10.6875" y="10.6875" width="4.5" height="4.5" rx="1" />
              </svg>
            </summary>
            <nav className={styles.homeMenuPanel} aria-labelledby="home-menu-toggle">
              <div className={styles.homeMenuGroup}>
                <a className="link" id="home-docs" href={home.signedIn ? `docs?lang=${language}` : "docs"} target="_blank" rel="noopener noreferrer"><span data-i18n="home.docs">{t("home.docs")}</span><span className={styles.newTabMark} aria-hidden="true"></span>{" "}<span className="sr-only" data-i18n="home.new_tab">{t("home.new_tab")}</span></a>
              </div>
              <div className={styles.homeMenuGroup}>
                <details className="account" id="billing-panel">
                  <summary className="link" data-i18n="billing.title">{t("billing.title")}</summary>
                  <p className="small-help" id="billing-state" role="status" aria-live="polite"></p>
                  <div id="billing-offer" hidden>
                    <fieldset id="billing-plans">
                      <legend data-i18n="billing.plans">{t("billing.plans")}</legend>
                      <div id="billing-options"></div>
                      <template id="billing-card">
                        <label className="billing-card">
                          <input type="radio" name="billing-plan" />
                          <span className={styles.billingCardBody}>
                            <strong className="billing-name"></strong>
                            <span className={styles.billingPrice}><b></b>{" "}<small></small></span>
                            <span className="billing-includes"></span>
                          </span>
                        </label>
                      </template>
                    </fieldset>
                    <fieldset id="billing-ways">
                      <legend data-i18n="billing.ways">{t("billing.ways")}</legend>
                      <label className="billing-card">
                        <input type="radio" name="billing-way" id="billing-way-card" value="card" checked />
                        <span className={styles.billingCardBody}>
                          <strong className="billing-name" data-i18n="billing.way_card">{t("billing.way_card")}</strong>
                          <span className="billing-includes" data-i18n="billing.way_card_help">{t("billing.way_card_help")}</span>
                        </span>
                      </label>
                      <label className="billing-card">
                        <input type="radio" name="billing-way" id="billing-way-month" value="month" />
                        <span className={styles.billingCardBody}>
                          <strong className="billing-name" data-i18n="billing.way_month">{t("billing.way_month")}</strong>
                          <span className="billing-includes" data-i18n="billing.way_month_help">{t("billing.way_month_help")}</span>
                        </span>
                      </label>
                    </fieldset>
                    <label id="billing-renewal" hidden><input type="checkbox" id="billing-consent" />{" "}<span id="billing-consent-words"></span></label>
                    <button className="primary" type="button" id="billing-subscribe" disabled data-i18n="billing.subscribe">{t("billing.subscribe")}</button>
                  </div>
                  <button className="link" type="button" id="billing-cancel" hidden data-i18n="billing.cancel">{t("billing.cancel")}</button>
                  <button className="link" type="button" id="billing-refresh" data-i18n="billing.refresh">{t("billing.refresh")}</button>
                  <ul id="billing-devices"></ul>
                  <ul id="billing-history" aria-label={t("billing.history")} data-i18n-attr="aria-label:billing.history"></ul>
                </details>
                {/* The account: what is kept, and how to remove it. */}
                <details className="account" id="account">
                  <summary className="link" data-i18n="account.summary">{t("account.summary")}</summary>
                  <p className="small-help" data-i18n="account.kept">{t("account.kept")}</p>
                  <form id="erase" className="erase" noValidate autoComplete="off">
                    <div className="field">
                      <label htmlFor="erase-email" data-i18n="account.erase_label">{t("account.erase_label")}</label>
                      <input id="erase-email" type="email" autoComplete="off" aria-describedby="erase-error" />
                    </div>
                    <button type="submit" className="primary danger" data-i18n="account.erase">{t("account.erase")}</button>
                    <p className="small-help" data-i18n="account.no_undo">{t("account.no_undo")}</p>
                    <p className="message" id="erase-error" data-tone="error" role="alert" hidden></p>
                  </form>
                  {/* The build, for a report to the team: the name and numbers only (src/build.ts). */}
                  <p className="build">{build}</p>
                </details>
                <a className="link" id="team-panel" href="https://admin.meetaule.com/" hidden={!home.team} data-i18n="account.team">{t("account.team")}</a>
                <LanguagePicker />
              </div>
              <div className={styles.homeMenuGroup}>
                <button type="button" className="link danger" id="sign-out" data-i18n="account.sign_out">{t("account.sign_out")}</button>
              </div>
            </nav>
          </details>
        </div>
        <ol className="progress plain" aria-hidden="true"></ol>
      </header>
      <div className="screen-body">
        <div className="question">
          <p className="question-step greeting" id="hello">{home.signedIn && (name ? t("home.hello", { name }) : t("home.hello_plain"))}</p>
          <h2 className="question-title" id="home-title" tabIndex={-1} data-i18n="home.title">{t("home.title")}</h2>
          {/* The family's plan: the trial's days, or the sessions left this week. */}
          <p className="question-help" id="plan-line" hidden={!home.signedIn || !plan.text}>{home.signedIn && plan.text}</p>
        </div>
        <div className="controls">
          {/* Figma: Fila/Alumno 161:2110, one per student. Under each, web-only and built from it, ul.student-sessions:
               the student's latest sessions as facts (summaries.js), and the link «Ver resúmenes» (Enlace/Base) to the
               review's summaries on their own screen (D43). */}
          <ul className={styles.studentList} id="student-list" hidden={home.signedIn && empty} aria-label={t("home.students")} data-i18n-attr="aria-label:home.students">
            {home.students.map(student => <StudentRow key={student.id} student={student} open={plan.open} sessions={home.sessions.get(student.id) ?? []} />)}
          </ul>
          <p className="question-help" id="no-students" hidden={!home.signedIn || !empty} data-i18n="home.none">{t("home.none")}</p>
          <button type="button" className="link" id="add-student" hidden={home.signedIn && empty} onClick={() => go("p04")} data-i18n="home.add">{t("home.add")}</button>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="primary" id="add-first" hidden={!home.signedIn || !empty} onClick={() => go("p04")} data-i18n="home.add_first">{t("home.add_first")}</button>
      </div>
    </div>
  );
}
