// Written once for the family's screens. family-navigation.ts marks the current page,
// language.ts translates the labels and signin-page.ts handles the sign-out button.
import styles from "../../Playground.module.css";
import { SOURCE, wordsIn } from "../../i18n.ts";
import { FamilyIcon as Icon } from "../FamilyIcon.tsx";

const say = (key: string) => wordsIn(SOURCE, key);

export function FamilySidebar() {
  return (
    <aside className={styles.familySidebar} id="family-sidebar" hidden>
      <header className="family-bar">
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
        <button id="family-toggle" type="button" aria-expanded="false" aria-controls="family-links"
          aria-label={say("nav.menu")} data-i18n-attr="aria-label:nav.menu">
          <Icon><path d="M3 5h18M3 12h18M3 19h18" /></Icon>
        </button>
        <nav id="family-links" aria-label={say("nav.label")} data-i18n-attr="aria-label:nav.label">
          <a data-family-page="home" href="./">
            <Icon><path d="m3 10 9-7 9 7v10h-6v-7H9v7H3z" /></Icon>
            <span className="sr-only" data-i18n="nav.home">{say("nav.home")}</span>
          </a>
          <a data-family-page="billing" href="?page=billing">
            <Icon><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M3 10h18m-14 5h4" /></Icon>
            <span className="sr-only" data-i18n="nav.billing">{say("nav.billing")}</span>
          </a>
          <a data-family-page="account" href="?page=account">
            <Icon><circle cx="12" cy="7" r="3.5" /><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2" /></Icon>
            <span className="sr-only" data-i18n="nav.account">{say("nav.account")}</span>
          </a>
          <a id="home-docs" href="docs" target="_blank" rel="noopener noreferrer">
            <Icon><path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Zm0 0v14" /></Icon>
            <span className="sr-only" data-i18n="home.docs">{say("home.docs")}</span>
            {" "}<span className="sr-only" data-i18n="home.new_tab">{say("home.new_tab")}</span>
          </a>
          <a id="team-panel" href="https://admin.meetaule.com/" hidden>
            <Icon><circle cx="9" cy="8" r="3" /><path d="M2.5 20v-2a6.5 6.5 0 0 1 13 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2" /></Icon>
            <span className="sr-only" data-i18n="account.team">{say("account.team")}</span>
          </a>
        </nav>
        <div id="family-profile">
          <div id="family-plan" hidden>
            <div><b data-i18n="nav.plan">{say("nav.plan")}</b><span id="plan-period" /></div>
            <span id="plan-meter" aria-hidden="true" hidden><span /></span>
            <span id="plan-line" />
          </div>
          <details id="profile">
            <summary>
              <span id="plan-count" aria-hidden="true" />
              <span className="profile-face">
                <Icon><circle cx="12" cy="12" r="10" /><path d="M8.5 10v1m7-1v1M8 15c2.4 3 5.6 3 8 0" /></Icon>
              </span>
              <span className="sr-only" data-i18n="nav.profile">{say("nav.profile")}</span>
              <span id="profile-name" />
            </summary>
            <div id="profile-menu">
              <button type="button" id="sign-out">
                <Icon><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m6-13 5 5-5 5m5-5H9" /></Icon>
                <span data-i18n="account.sign_out">{say("account.sign_out")}</span>
              </button>
            </div>
          </details>
        </div>
      </header>
      {/* A visual copy of the control's accessible name, clear of the scrolling links. */}
      <div id="family-hint" aria-hidden="true" hidden><span /></div>
    </aside>
  );
}
