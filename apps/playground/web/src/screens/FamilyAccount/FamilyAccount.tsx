import { FamilyIcon as Icon } from "../../components/FamilyIcon.tsx";
import { LanguagePicker } from "../../components/LanguagePicker/LanguagePicker.tsx";
import { useT } from "../../hooks.ts";

// Keep the email field and the irreversible action behind an explicit choice.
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
          <div role="group" aria-labelledby="account-title">
            <LanguagePicker>
              <Icon><circle cx="12" cy="12" r="9.5" /><ellipse cx="12" cy="12" rx="4" ry="9.5" /><path d="M3 12h18" /></Icon>
              <span>{t("language.label")}</span>
            </LanguagePicker>
            <details id="account-data">
              <summary>
                <Icon><path d="M12 2.5 20 6v5c0 5-3 8.5-8 11-5-2.5-8-6-8-11V6z" /><path d="m8.5 12 2.3 2.3 4.7-5" /></Icon>
                <span data-i18n="account.data">{t("account.data")}</span>
              </summary>
              <p data-i18n="account.kept">{t("account.kept")}</p>
            </details>
            <details id="account-erase">
              <summary>
                <Icon><path d="M3 6h18m-13 0V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7" /></Icon>
                <span data-i18n="account.erase">{t("account.erase")}</span>
              </summary>
              <form id="erase" className="erase" noValidate autoComplete="off">
                <p className="small-help" id="erase-help" data-i18n="account.erase_label">{t("account.erase_label")}</p>
                <div className="field">
                  <label htmlFor="erase-email" data-i18n="account.email_label">{t("account.email_label")}</label>
                  <input id="erase-email" type="email" autoComplete="off" aria-describedby="erase-help erase-error" />
                </div>
                <p className="message" id="erase-error" data-tone="error" role="alert" hidden></p>
                <p className="small-help" id="erase-warning" data-i18n="account.no_undo">{t("account.no_undo")}</p>
                <button type="submit" className="primary danger" aria-describedby="erase-warning" data-i18n="account.erase_next">{t("account.erase_next")}</button>
              </form>
            </details>
          </div>
          {/* The build, for a report to the team: the name and numbers only (src/build.ts). */}
          <p className="build">{build}</p>
        </div>
      </div>
    </div>
  );
}
