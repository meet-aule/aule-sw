import styles from "../../Playground.module.css";
import { useState } from "preact/hooks";
import { words } from "../../first-steps.js";
import { activity, choose } from "../../home.js";
import { useOnShow } from "../../hooks.ts";
import { KINDS, REVIEW } from "../../steps.js";
import { useFamilyReset } from "../../useFamilyReset.ts";

export type Activity = {
  id: string; name: string; language: string; kind?: string; subjects: string[]; preferred?: string[];
  sheet?: { id: string; title: string; practiceTopic: string }; usingSheet: boolean;
};

export function ActivityChoices() {
  const [chosen, setChosen] = useState<Activity | null>(null);
  useOnShow("a04", () => setChosen(activity()));
  useFamilyReset(() => setChosen(null));
  const lang = chosen?.language;
  return (
    <div className={`ink-frame ${styles.purposePage}`}>
      <div className={styles.purposeNav}>
        <button type="button" className="ink-link" id="a04-back" data-back="" lang={lang}>{words("back", lang)}</button>
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      </div>
      <div className={styles.purposeSheet}>
        <header className="purpose-heading">
          <p className="ink-text greeting" id="a04-hello" lang={lang}>{chosen && words("a04_hello", lang, { name: chosen.name })}</p>
          <h2 className="ink-title" id="a04-title" tabIndex={-1} lang={lang}>{words("a04_title", lang)}</h2>
        </header>
        <button type="button" className="ink-link" id="kind-practice" lang={lang} hidden={!chosen?.sheet}
          onClick={() => { if (chosen?.sheet) choose("explore", true); }}>{chosen?.sheet && words("practice_sheet", lang, { title: chosen.sheet.title })}</button>
        <div className={styles.choiceGrid} id="kinds" role="group" aria-labelledby="a04-title">
          {chosen && KINDS.map(tile => (
            <button type="button" key={tile.kind} className="choice" data-kind={tile.kind} id={tile.kind === REVIEW.kind ? "kind-review" : undefined}
              aria-pressed={tile.kind === chosen.kind} onClick={() => choose(tile.kind)}>
              <span className="icon" data-icon={tile.icon} aria-hidden="true"></span>
              <span className={styles.choiceWords} lang={lang}>{words(tile.key, lang)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
