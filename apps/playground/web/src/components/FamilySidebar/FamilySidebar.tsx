// The family's sidebar: Aule's logo, then a link to its students, to each page beside them and to
// the documentation. Markup only, written once in the page: family-navigation.ts shows it beside
// the family's screens and marks where the family is, and language.ts writes its words. A link's
// second name is the short one a phone's narrow rail shows in place of the first.
import type { ComponentChildren } from "preact";

import styles from "../../Playground.module.css";
import { SOURCE, wordsIn } from "../../i18n.ts";

const say = (key: string) => wordsIn(SOURCE, key);

function Icon({ children }: { children: ComponentChildren }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export function FamilySidebar() {
  return (
    <aside className={styles.familySidebar} id="family-sidebar" hidden>
      <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      <nav aria-label={say("nav.label")} data-i18n-attr="aria-label:nav.label">
        <a data-family-page="home" href="./">
          <Icon><path d="m3 10 9-7 9 7v10h-6v-7H9v7H3z" /></Icon>
          <span data-i18n="nav.home">{say("nav.home")}</span>
        </a>
        <a data-family-page="billing" href="?page=billing">
          <Icon><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M3 10h18m-14 5h4" /></Icon>
          <span data-i18n="nav.billing">{say("nav.billing")}</span>
        </a>
        <a data-family-page="account" href="?page=account">
          <Icon><circle cx="12" cy="7" r="3.5" /><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2" /></Icon>
          <span data-i18n="nav.account">{say("nav.account")}</span>
        </a>
        <a id="home-docs" href="docs" target="_blank" rel="noopener noreferrer">
          <Icon><path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Zm0 0v14" /></Icon>
          <span className={styles.navFull} data-i18n="home.docs">{say("home.docs")}</span>
          <span className={styles.navShort} data-i18n="nav.docs">{say("nav.docs")}</span>
          {" "}<span className="sr-only" data-i18n="home.new_tab">{say("home.new_tab")}</span>
        </a>
        <a id="team-panel" href="https://admin.meetaule.com/" hidden>
          <Icon><circle cx="9" cy="8" r="3" /><path d="M2.5 20v-2a6.5 6.5 0 0 1 13 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2" /></Icon>
          <span className={styles.navFull} data-i18n="account.team">{say("account.team")}</span>
          <span className={styles.navShort} data-i18n="nav.team">{say("nav.team")}</span>
        </a>
      </nav>
    </aside>
  );
}
