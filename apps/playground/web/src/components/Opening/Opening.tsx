// What the page shows before its first screen, while it asks who is signed in: Aule's logo and
// «Un momento…», and past a few seconds what to do (FIGMA.md D96). It is in the document as served and
// its times are the style sheet's, so it needs no script; signin-page.ts takes it away or says it failed.
import { SOURCE, wordsIn, type Language } from "../../i18n.ts";

export function Opening({ language = SOURCE }: { language?: Language }) {
  const say = (key: string) => wordsIn(language, `opening.${key}`);
  return (
    <div id="opening" className="opening">
      <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      <p id="opening-line" role="status" data-i18n="opening.wait">{say("wait")}</p>
      <p className="opening-late opening-slow" data-i18n="opening.slow">{say("slow")}</p>
      {/* An empty address is the page's own: this link works before any script does. */}
      <a className="small opening-late" href="" data-i18n="opening.reload">{say("reload")}</a>
    </div>
  );
}
