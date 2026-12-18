// The frame of every page of the console: Aule's logo over «Panel del equipo»,
// and, on every page but the sign-in, the console's pages with the one on
// screen marked, and «Salir». Also the message line every page has.

import { type ReactNode, useLayoutEffect, useState } from "react";

import { signOut } from "../../api.ts";
import { alternative, english, ui } from "../../language.ts";
import styles from "./Page.module.css";

/** Class names, the ones that are set. */
export const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(" ");

/** The console's pages a person moves between, in the header's order: [its address, its link's words]. */
const PAGES = [
  ["/", ui.overview],
  ["/live", ui.live],
  ["/tutoring", ui.tutoring],
  ["/families", ui.families],
  ["/plans", ui.plans],
  ["/orders", ui.orders],
  ["/passkeys", ui.passkeys],
] as const;

/** Aule's logo, one image named «Aule», sized in the markup so the title does not move as it loads: not a heading, not a link. */
function Wordmark({ languageParams }: { languageParams: string }) {
  const language = english ? "es" : "en";
  const switchTo = `?lang=${language}${languageParams ? "&" + languageParams : ""}`;
  return (
    <p className={styles.wordmark}>
      <img src="aule-logo.svg" alt="Aule" width="81" height="40" />
      <a href={switchTo} hrefLang={language} className={styles.language} title={ui.languageLink}>
        <span lang={language}>{alternative}</span>
      </a>
    </p>
  );
}

/** «Salir» in the header: the console's session ends, and its platform session with it. */
function SignOut() {
  const [leaving, setLeaving] = useState(false);
  return (
    <button
      type="button"
      className={styles.link}
      id="signout"
      disabled={leaving}
      onClick={() => {
        setLeaving(true);
        void signOut();
      }}
    >
      {ui.signOut}
    </button>
  );
}

/**
 * A page of the console. `current` is its address in the header's links (a
 * family's page has none of its own), `header` what the header says under
 * them, and `nav` false for the sign-in, which has just the language link.
 */
export function Page({
  title,
  current,
  nav = true,
  languageParams = "",
  header,
  className,
  children,
}: {
  title: string;
  current?: string;
  nav?: boolean;
  languageParams?: string;
  header?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  // Update the document's one title, including the one in the sign-in shell.
  useLayoutEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <main className={cx(styles.page, className)}>
      <header>
        <Wordmark languageParams={languageParams} />
        <h1>{ui.teamConsole}</h1>
        {nav && (
          <nav className={styles.nav} aria-label={ui.teamNavigation}>
            {PAGES.map(([address, words]) => (
              <a key={address} href={english ? `${address}?lang=en` : address} aria-current={address === current ? "page" : undefined}>
                {words}
              </a>
            ))}
            <SignOut />
          </nav>
        )}
        {header}
      </header>
      {children}
    </main>
  );
}

/**
 * A line that says something: an error in the panel's red, or a note in ink
 * (`tone="info"`). It is hidden while it says nothing, unless `hidden` says
 * otherwise.
 */
export function Message({
  id = "message",
  text,
  role,
  tone,
  hidden,
  className,
}: {
  id?: string;
  text: string;
  role?: "alert" | "status";
  tone?: "info";
  hidden?: boolean;
  className?: string;
}) {
  return (
    <p id={id} className={cx(styles.message, className)} data-tone={tone} role={role} hidden={hidden ?? !text}>
      {text}
    </p>
  );
}

/** The build line under the overview's header: which builds of the console and of the platform answer. */
export function Build({ text }: { text: string }) {
  return (
    <p className={styles.build} id="build" hidden={!text}>
      {text}
    </p>
  );
}

/** The look the screens share: its lead lines, tables, buttons, fields and notes. */
export { styles as panel };
