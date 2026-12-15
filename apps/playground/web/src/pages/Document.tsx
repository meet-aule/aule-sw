import styles from "../Playground.module.css";
import { Fragment, h } from "preact";
import { wordsIn } from "../i18n.ts";

export function Metadata() {
  return <><meta charSet="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></>;
}

export function BuildMetadata() {
  return <><meta name="aule-version" content="{{version}}" /><meta name="aule-commit" content="{{commit}}" /></>;
}

// The SSR renderer's comment fragment preserves the guide's access markers and the Figma references.
export function comment(text: string) {
  const props = { UNSTABLE_comment: ` ${text} `, key: text };
  return h(Fragment, props);
}

/**
 * The page's footer. `translated`: the words follow the language the reader picks (data-i18n), as on
 * the session's page and the documents translated in the browser; the session's page also shows its builds.
 */
export function Footer({ language = "es", session = false, translated = session }: { language?: "es" | "en"; session?: boolean; translated?: boolean }) {
  return (
    <footer className="site-footer">
      <a href="https://meetaule.com" data-web-only={session ? "" : undefined}>Aule</a>
      <a href="https://meetaule.com/legal/privacy" data-i18n={translated ? "footer.privacy" : undefined}>{wordsIn(language, "footer.privacy")}</a>
      <a href="https://meetaule.com/legal/terms" data-i18n={translated ? "footer.terms" : undefined}>{wordsIn(language, "footer.terms")}</a>
      <a href="https://meetaule.com/libro-de-reclamaciones" lang={translated || language === "en" ? "es" : undefined}>Libro de Reclamaciones</a>
      {session && <span className={styles.builds} id="builds" lang="en">{"{{build}}"}<span id="build-engine"></span><span id="build-tutor"></span></span>}
    </footer>
  );
}
