import styles from "../../Playground.module.css";
import { LanguagePicker } from "../../components/LanguagePicker/LanguagePicker.tsx";
import { useT } from "../../hooks.ts";

// «Mi cuenta y mis datos», a page of the family's sidebar: the language, signing out, what is
// kept and how to remove it. signin-page.ts signs out and erases.
export function FamilyAccount() {
  const t = useT();
  // The HTTP server stamps the build after prerendering; hydration reads that same stamp.
  const build = typeof document === "undefined" ? "{{build}}" : document.querySelector("#account .build")?.textContent;
  return (
    <div className="frame">
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="account-title" tabIndex={-1} data-i18n="account.summary">{t("account.summary")}</h2>
        </div>
        <div className="controls" id="account">
          <div className={styles.accountChoices}>
            <LanguagePicker />
            <button type="button" className="link" id="sign-out" data-i18n="account.sign_out">{t("account.sign_out")}</button>
          </div>
          <p className="small-help" data-i18n="account.kept">{t("account.kept")}</p>
          <form id="erase" className="erase" noValidate autoComplete="off">
            <p className="small-help" id="erase-help" data-i18n="account.erase_label">{t("account.erase_label")}</p>
            <div className="field">
              <label htmlFor="erase-email" data-i18n="account.email_label">{t("account.email_label")}</label>
              <input id="erase-email" type="email" autoComplete="off" aria-describedby="erase-help erase-error" />
            </div>
            <button type="submit" className="primary danger" data-i18n="account.erase">{t("account.erase")}</button>
            <p className="small-help" data-i18n="account.no_undo">{t("account.no_undo")}</p>
            <p className="message" id="erase-error" data-tone="error" role="alert" hidden></p>
          </form>
          {/* The build, for a report to the team: the name and numbers only (src/build.ts). */}
          <p className="build">{build}</p>
        </div>
      </div>
    </div>
  );
}
