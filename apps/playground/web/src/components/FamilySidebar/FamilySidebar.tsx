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
          <Icon><path d="M3 6h18M3 12h18M3 18h18" /><path d="m5 5 14 14M5 19 19 5" /></Icon>
        </button>
        <nav id="family-links" aria-label={say("nav.label")} data-i18n-attr="aria-label:nav.label">
          <div className="family-pages">
            <a data-family-page="home" href="./">
              <Icon><path d="M3.5 10.5a2 2 0 0 1 .74-1.55l6.5-5.3a2 2 0 0 1 2.52 0l6.5 5.3a2 2 0 0 1 .74 1.55v8a2 2 0 0 1-2 2h-4v-6a1 1 0 0 0-1-1h-3a1 1 0 0 0-1 1v6h-4a2 2 0 0 1-2-2z" /></Icon>
              <span className="sr-only" data-i18n="nav.home">{say("nav.home")}</span>
            </a>
            <a id="family-schedule" data-family-page="schedule" href="?page=schedule" hidden>
              <Icon><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 2.8v4M16 2.8v4M8 14h.1M12 14h.1M16 14h.1M8 17.2h.1M12 17.2h.1" /></Icon>
              <span className="sr-only" data-i18n="nav.schedule">{say("nav.schedule")}</span>
            </a>
            <a id="home-docs" href="docs" target="_blank" rel="noopener noreferrer">
              <Icon><circle cx="12" cy="12" r="9.5" /><path d="M9.3 9a2.75 2.75 0 1 1 4.15 2.45C12.44 12 12 12.45 12 13.5m0 3v.1" /></Icon>
              <span className="sr-only" data-i18n="home.docs">{say("home.docs")}</span>
              {" "}<span className="sr-only" data-i18n="home.new_tab">{say("home.new_tab")}</span>
            </a>
            <a id="team-panel" href="https://admin.meetaule.com/" hidden>
              <Icon><circle cx="9" cy="8" r="3" /><path d="M2.5 20v-2a6.5 6.5 0 0 1 13 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2" /></Icon>
              <span className="sr-only" data-i18n="account.team">{say("account.team")}</span>
            </a>
            <a data-family-page="account" href="?page=account">
              <Icon><circle cx="12" cy="7" r="3.5" /><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2" /></Icon>
              <span className="sr-only" data-i18n="nav.account">{say("nav.account")}</span>
            </a>
          </div>
          <button type="button" id="sign-out">
            <Icon><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m6-13 5 5-5 5m5-5H9" /></Icon>
            <span className="sr-only" data-i18n="account.sign_out">{say("account.sign_out")}</span>
          </button>
        </nav>
      </header>
      {/* A visual copy of the control's accessible name, clear of the scrolling links. */}
      <div id="family-hint" aria-hidden="true" hidden><span /></div>
    </aside>
  );
}
