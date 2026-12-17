import styles from "../../Playground.module.css";
// Figma: S12 Escribe el código · Móvil 160:1604 / Escritorio 160:1768, and the Login's L03 454:531 / 454:565.
// Laid out as the entry is (D45).
import { useEffect, useState } from "preact/hooks";

import { TypedNote, useTypedNote } from "../../components/TypedNote/TypedNote.tsx";
import { useT } from "../../hooks.ts";
import { go } from "../../screens.ts";
import { signIn } from "../../signin-page.ts";
import { codeHelp, nameInvalid } from "../../signin.ts";
import { useStore } from "../../store.ts";

const BOXES = [0, 1, 2, 3, 4, 5];

export function Code() {
  const t = useT();
  const state = useStore(signIn.state);
  // The boxes mirror the field: a digit in each, and the copper border on the
  // next one to fill while the field has the focus (Dígito/Base · Foco).
  const [focused, setFocused] = useState(false);
  // Under the guardian's name, as it is typed, what will be kept of it (typed.js).
  const typed = useTypedNote();
  useEffect(() => typed.reset(), [state.cleared]);

  // The line under the title, for the address the code went to (signin.ts codeHelp).
  const help = codeHelp(state, (key, values) => t(`entry.${key}`, values));

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void signIn.verify();
  }

  return (
    <form className="frame" id="email-verify" noValidate autoComplete="off" onSubmit={submit}>
      <header className="screen-head">
        <div className="head-row">
          <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
        </div>
        <ol className="progress" aria-label={t("progress.label")} data-i18n-attr="aria-label:progress.label"></ol>
      </header>
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p03-title" tabIndex={-1} data-i18n="entry.code_title">{t("entry.code_title")}</h2>
          <p className="question-help" id="code-help" data-i18n="entry.code_help">{help}</p>
        </div>
        <div className="controls entry-card">
          {/* Figma: Dígito/Base 160:1405 (Vacío 160:1406, Foco 160:1408, Lleno 160:1410): one real field over six boxes. */}
          <div className="digits">
            <label className="sr-only" htmlFor="email-code" data-i18n="entry.code_label">{t("entry.code_label")}</label>
            <input
              id="email-code"
              className={styles.digitsInput}
              inputMode="numeric"
              autoComplete="one-time-code"
              enterkeyhint="go"
              spellcheck={false}
              value={state.code}
              disabled={state.verifying}
              onInput={(event) => signIn.typeCode(event.currentTarget.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
            <div className="digit-boxes" aria-hidden="true">
              {BOXES.map((index) => (
                <span key={index} className={focused && state.code.length < 6 && index === state.code.length ? "focus" : undefined}>
                  {state.code[index] ?? ""}
                </span>
              ))}
            </div>
          </div>
          {/* What the code is, since it can be taken for a password (AUL-10): it comes each time, and is not one to keep. */}
          <p className="small-help entry-legal" id="code-every-time" data-i18n="entry.code_every_time">{t("entry.code_every_time")}</p>
          {/* Only a valid code for a new account, on a platform that still needs a name (D2), reveals this field. The platform rechecks the code when it is sent (D42). */}
          <div className="field" id="email-name-field" hidden={!state.asking}>
            <label id="email-name-label" htmlFor="email-name" data-i18n="entry.name">{t("entry.name")}</label>
            <input
              id="email-name"
              type="text"
              autoComplete="name"
              maxLength={120}
              placeholder={t("entry.name_placeholder")}
              data-i18n-attr="placeholder:entry.name_placeholder"
              aria-describedby="code-help email-name-error email-name-typed"
              aria-invalid={nameInvalid(state)}
              value={state.name}
              onInput={(event) => {
                signIn.typeName(event.currentTarget.value);
                typed.onInput(event);
              }}
              onPaste={typed.onPaste}
              onBlur={typed.onBlur}
            />
            <p className="field-error" id="email-name-error" role="alert" data-i18n="entry.name_error" hidden={!state.nameError}>{t("entry.name_error")}</p>
            <TypedNote id="email-name-typed" typed={typed} words={(says, values) => t(`typed.${says}`, values)} />
          </div>
          <p className="wait" id="code-wait" role="status" data-i18n="entry.code_wait" hidden={!state.verifying}>{t("entry.code_wait")}</p>
          <div className={styles.entrySays} data-message=""></div>
          <button type="submit" className="primary" id="code-continue" data-i18n="entry.continue" disabled={state.verifying}>{t("entry.continue")}</button>
          <div className="links">
            <button type="button" className="link" id="code-resend" data-i18n="entry.resend" disabled={state.resting} onClick={() => void signIn.resend()}>
              {t("entry.resend")}
            </button>
            <button type="button" className="link" id="code-missing" data-i18n="entry.missing" onClick={() => go("p14")}>{t("entry.missing")}</button>
          </div>
        </div>
        {/* «← Atrás» is the one action under the card (D45). */}
        <button type="button" className="entry-pill" data-back="">
          <span aria-hidden="true">←</span>{" "}<span data-i18n="common.back">{t("common.back")}</span>
        </button>
      </div>
    </form>
  );
}
