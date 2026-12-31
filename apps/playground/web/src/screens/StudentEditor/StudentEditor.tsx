import type { ComponentChildren } from "preact";

import styles from "../../Playground.module.css";
import { GradeField } from "../../components/GradeField/GradeField.tsx";
import { EditStatistics } from "../../components/LearningStatistics.tsx";
import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { useT, type Say } from "../../hooks.ts";
import { openTold, removeStudent, restartRapport, saveStudent } from "../../students.ts";

const RELATIONSHIPS = ["MTH", "FTH", "STPMTH", "STPFTH", "GRMTH", "GRFTH", "AUNT", "UNCLE", "SIB", "GUARD", "FAMMEMB"];

// Name, grade and language stay in sight. The rest is folded by what it is for, and what erases comes last (D76).
function Part({ name, t, children }: { name: "classes" | "memory" | "restart"; t: Say; children: ComponentChildren }) {
  return (
    <details className="editor-part" id={`editor-${name}`}>
      <summary>
        <span>
          <b data-i18n={`editor.${name}`}>{t(`editor.${name}`)}</b>
          <small data-i18n={`editor.${name}_about`}>{t(`editor.${name}_about`)}</small>
        </span>
      </summary>
      <div className="controls editor-fields">{children}</div>
    </details>
  );
}

export function StudentEditor() {
  const t = useT();
  return (
    <form className="frame" id="student-editor" onSubmit={saveStudent} noValidate autoComplete="off">
      <ScreenHead t={t} back wordmark={false} />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="editor-title" tabIndex={-1}></h2>
        </div>
        <div className="controls editor-fields">
          <div className="field">
            <label htmlFor="student-name" data-i18n="editor.name_label">{t("editor.name_label")}</label>
            <input id="student-name" type="text" maxLength={40} required autoComplete="off" aria-describedby="student-name-typed" />
            <p className={`small-help ${styles.typedNote}`} id="student-name-typed" hidden></p>
          </div>
          <GradeField id="student-grade" />
          <div className="field">
            <label htmlFor="student-relationship"><span id="relationship-label"></span>{" "}<span className="optional" data-i18n="common.optional">{t("common.optional")}</span></label>
            <select id="student-relationship">
              <option value="" data-i18n="editor.prefer_not">{t("editor.prefer_not")}</option>
              {RELATIONSHIPS.map(code => <option key={code} value={code} data-i18n={`relationship.${code}`}>{t(`relationship.${code}`)}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="student-language" data-i18n="editor.language">{t("editor.language")}</label>
            <select id="student-language">
              <option value="es" lang="es">Español</option>
              <option value="en" lang="en">English</option>
            </select>
          </div>
          <EditStatistics />
          <div className="editor-parts">
            <Part name="classes" t={t}>
              <fieldset id="subjects-field" className="group" hidden>
                <legend data-i18n="editor.subjects">{t("editor.subjects")}</legend>
                <div id="student-subjects" className={styles.chips}></div>
              </fieldset>
              {/* Web-only (FIGMA.md D54): how the student's school teaches each subject the platform has methods
                   for. students.js builds one Campo/Línea 160:1355 per subject, a list with «No lo sé» first and
                   a line of help under it. A list, never a box to write in: the school's name is not asked. */}
              <div id="student-methods" className="controls editor-fields" hidden></div>
              <fieldset className="group">
                <legend data-i18n="editor.likes">{t("editor.likes")}</legend>
                <div id="student-interests" className={styles.chips}></div>
                <div className="add-row">
                  <input id="interest-new" type="text" maxLength={40} placeholder={t("editor.interest_placeholder")} aria-label={t("editor.interest_label")} aria-describedby="interest-new-typed" data-i18n-attr="placeholder:editor.interest_placeholder aria-label:editor.interest_label" />
                  <button type="button" className="small" id="interest-add" data-i18n="editor.add">{t("editor.add")}</button>
                </div>
                <p className={`small-help ${styles.typedNote}`} id="interest-new-typed" hidden></p>
                <p className="small-help" data-i18n="editor.interests_help">{t("editor.interests_help")}</p>
              </fieldset>
              <fieldset className="group">
                <legend data-i18n="editor.tone_legend">{t("editor.tone_legend")}</legend>
                <div id="student-tone" className="tones" role="radiogroup" aria-label={t("editor.tone_label")} data-i18n-attr="aria-label:editor.tone_label"></div>
                <div className="field">
                  <label htmlFor="student-note"><span data-i18n="editor.note">{t("editor.note")}</span>{" "}<span className="optional" data-i18n="common.optional">{t("common.optional")}</span></label>
                  <input id="student-note" type="text" maxLength={200} placeholder={t("editor.note_placeholder")} aria-describedby="student-note-typed" data-i18n-attr="placeholder:editor.note_placeholder" />
                  <p className={`small-help ${styles.typedNote}`} id="student-note-typed" hidden></p>
                </div>
              </fieldset>
              <section className="group" aria-labelledby="told-title">
                <h3 id="told-title" data-i18n="editor.told_title">{t("editor.told_title")}</h3>
                <p className="small-help" data-i18n="editor.told_help">{t("editor.told_help")}</p>
                <div className="add-row">
                  <button type="button" className="small" id="open-told" onClick={openTold} data-i18n="editor.told_open">{t("editor.told_open")}</button>
                </div>
              </section>
            </Part>
            <Part name="memory" t={t}>
              <fieldset className="group">
                <legend data-i18n="editor.kept">{t("editor.kept")}</legend>
                <label className="check">
                  <input id="student-remembers" type="checkbox" />
                  <span className="box" aria-hidden="true"></span>
                  <span data-i18n="consent.keep_memory">{t("consent.keep_memory")}</span>
                </label>
                <label className="check">
                  <input id="student-transcripts" type="checkbox" />
                  <span className="box" aria-hidden="true"></span>
                  <span data-i18n="consent.keep_transcripts">{t("consent.keep_transcripts")}</span>
                </label>
                {/* Shown once its answer has been read (students.ts). */}
                <label className="check" id="student-improve-row" hidden>
                  <input id="student-improve" type="checkbox" />
                  <span className="box" aria-hidden="true"></span>
                  <span data-i18n="consent.improve">{t("consent.improve")}</span>
                </label>
                <p className="small-help" data-i18n="editor.kept_note">{t("editor.kept_note")}</p>
              </fieldset>
              {/* What is kept about a student who already has sessions, to read and to prune. */}
              <section id="known" className="known" hidden>
                <h3 id="known-title" tabIndex={-1}></h3>
                <p id="progress-known" className="small-help"></p>
                <ul id="memories" aria-label={t("editor.memories")} data-i18n-attr="aria-label:editor.memories"></ul>
                <p id="memory-status" className="small-help" role="status"></p>
                <button type="button" className="link" id="memory-newer" data-i18n="editor.newer_memories" hidden>{t("editor.newer_memories")}</button>
                <button type="button" className="link" id="memory-older" data-i18n="editor.older_memories" hidden>{t("editor.older_memories")}</button>
                <button type="button" className="link" id="memory-retry" data-i18n="summary.retry" hidden>{t("summary.retry")}</button>
              </section>
            </Part>
            <Part name="restart" t={t}>
              <section className="group" aria-labelledby="rapport-settings">
                <h3 id="rapport-settings" data-i18n="editor.rapport_title">{t("editor.rapport_title")}</h3>
                <p className="small-help" data-i18n="editor.rapport_help">{t("editor.rapport_help")}</p>
                <div className="add-row">
                  <button type="button" className="small" id="restart-rapport" onClick={() => restartRapport(false)} data-i18n="editor.rapport_start">{t("editor.rapport_start")}</button>
                </div>
                <button type="button" className="link danger" id="erase-learning" onClick={() => restartRapport(true)} data-i18n="editor.rapport_erase">{t("editor.rapport_erase")}</button>
              </section>
              <button type="button" className="link danger" id="remove-student" onClick={removeStudent} data-i18n="editor.remove">{t("editor.remove")}</button>
            </Part>
          </div>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="submit" className="primary" id="save-student" data-i18n="common.save">{t("common.save")}</button>
      </div>
    </form>
  );
}
