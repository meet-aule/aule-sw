import { useState } from "preact/hooks";
import { words, languageOf } from "../../first-steps.js";
import { confirmHandoff, correctHandoff, handoffStudent } from "../../home.js";
import { useOnShow } from "../../hooks.ts";
import { useFamilyReset } from "../../useFamilyReset.ts";

export function Handoff() {
  const [student, setStudent] = useState<{ name: string; language?: string } | null>(null);
  useOnShow("a02", () => setStudent(handoffStudent() ?? null));
  useFamilyReset(() => setStudent(null));
  const lang = student ? languageOf(student.language) : undefined;
  return (
    <div className="ink-frame purpose-page">
      <div className="purpose-nav">
        <button type="button" className="ink-link" id="a02-back" data-back="" lang={lang}>{words("back", lang)}</button>
        <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
      </div>
      <div className="purpose-sheet">
        <header className="purpose-heading">
          <h2 className="ink-title" id="a02-title" tabIndex={-1} lang={lang}>{student && words("handoff_title", lang, { name: student.name })}</h2>
        </header>
        <div className="choice-grid" role="group" aria-labelledby="a02-title">
          <button type="button" className="choice handoff" id="a02-yes" lang={lang} onClick={confirmHandoff}>{words("handoff_yes", lang)}</button>
          <button type="button" className="choice handoff" id="a02-no" lang={lang} onClick={correctHandoff}>{words("handoff_no", lang)}</button>
        </div>
      </div>
    </div>
  );
}
