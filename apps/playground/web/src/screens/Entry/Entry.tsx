import styles from "../../Playground.module.css";
// Figma: S10 Crea tu cuenta · Móvil 160:1636 / Escritorio 160:1455, with S11 Tu correo 160:1624 / 160:1755, and the
// Login's L01 Entra a tu cuenta 160:1674 / 160:1920 and L02 Tu correo 454:520 / 454:553: one entry for both (D42).
// The layout is web-only (D45): the title over one card of ways in, beside Aule's face.
import type { ComponentChild } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { useAccount } from "../../account.ts";
import { openedFromCampaign } from "../../campaign.ts";
import { LanguagePicker } from "../../components/LanguagePicker/LanguagePicker.tsx";
import { useLanguageChange, useOnShow, useT } from "../../hooks.ts";
import { current, onHide } from "../../screens.ts";
import { returning, signIn } from "../../signin-page.ts";
import { type CodeProvider, emailInvalid, providerLink, waysFor } from "../../signin.ts";
import { openedInSocialBrowser } from "../../social-browser.ts";
import { useStore } from "../../store.ts";
import { googleTrouble, needGoogle, renderGoogle } from "./google.ts";
import { entryHelp } from "./help.ts";
import { greeting } from "./lines.ts";
import { DrawnAs, type Opened, campaignKeys, saysFree, shownWays } from "./opened.ts";

// The rows of GitHub, Apple and Facebook, with their marks.
const ROWS: { provider: CodeProvider; mark: ComponentChild }[] = [
  {
    provider: "github",
    mark: (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"></path>
      </svg>
    ),
  },
  {
    provider: "apple",
    mark: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"></path>
      </svg>
    ),
  },
  {
    provider: "meta",
    mark: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#0866FF" d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.413c0-3.026 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.971H15.83c-1.491 0-1.956.93-1.956 1.886v2.264h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"></path>
      </svg>
    ),
  },
];


export function Entry() {
  const t = useT();
  const account = useAccount();
  const state = useStore(signIn.state);
  // The eyebrow's line, picked as the entry shows (lines.ts); the markup's welcome until then.
  const [eyebrow, setEyebrow] = useState<string | null>(null);
  // Where the entry was opened (opened.ts, FIGMA.md D60), read as it shows, as the eyebrow's line is picked.
  const drawnAs = useContext(DrawnAs);
  const [shown, setShown] = useState<Opened>(drawnAs);
  // Whether the beta is closed comes with the account, which may change while the entry shows.
  const opened: Opened = { ...shown, closedBeta: shown.closedBeta || account.closed_beta === true };
  const campaign = opened.campaign;
  const said = campaignKeys(opened);
  const title = campaign ? said.title : "entry.title";
  // D01's «Cómo funciona», in its order.
  const steps = [said.step_1, "campaign.step_2", "campaign.step_3", "campaign.step_4"];
  const ways = shownWays(waysFor(account, state.googleFailed), opened, ROWS.map(({ provider }) => provider));

  useOnShow("p01", () => {
    const now: Opened = { campaign: openedFromCampaign(), returning: returning(), social: openedInSocialBrowser(), closedBeta: false };
    setShown(now);
    setEyebrow(greeting(now.returning, t));
    // Google refuses to sign in inside Facebook's or Instagram's browser: its script is not even loaded there.
    if (now.social) return;
    needGoogle();
    renderGoogle();
    googleTrouble();
  });
  // A language just picked: the eyebrow is said again in it, and Google's button too. A complaint about the
  // address goes: it is said again, in the new language, the next time it holds.
  useLanguageChange((said) => {
    signIn.emailError(false);
    if (current() !== "p01") return;
    setEyebrow(greeting(returning(), said));
    renderGoogle();
  });

  // The explanation stays out of the heading; hover, keyboard focus or a tap reveals it (help.ts).
  const [helpOpen, setHelpOpen] = useState(false);
  const help = useMemo(() => entryHelp(setHelpOpen), []);
  const helpControl = useRef<HTMLDivElement>(null);
  const helpTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => onHide("p01", () => help.close()), []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => help.key(event.key);
    const elsewhere = (event: PointerEvent) => help.press(Boolean(helpControl.current?.contains(event.target as Node)));
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", elsewhere);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", elsewhere);
    };
  }, []);

  function send(event: SubmitEvent) {
    event.preventDefault();
    void signIn.startEmail();
  }

  return (
    <div className="frame">
      <header className="screen-head">
        <div className="head-row">
          <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
          {/* The language picker: each language by its own name. */}
          <LanguagePicker />
        </div>
        <ol className="progress" aria-label={t("progress.label")} data-i18n-attr="aria-label:progress.label"></ol>
      </header>
      <div className="screen-body">
        {/* In Facebook's or Instagram's browser, first on the screen, before anything else is read or tried: how to
            open the link where Aule can hear and Google can sign in (D60). */}
        {opened.social && <p className="entry-browser" data-i18n="entry.open_in_browser">{t("entry.open_in_browser")}</p>}
        <div className={campaign ? "question campaign" : "question"}>
          {campaign
            ? <p className="question-step" id="entry-greeting" data-i18n={said.eyebrow}>{t(said.eyebrow)}</p>
            : <p className="question-step" id="entry-greeting" data-i18n="lines.welcome">{eyebrow ?? t("lines.welcome")}</p>}
          <h2 className="question-title" id="p01-title" tabIndex={-1} data-i18n={title}>{t(title)}</h2>
          {campaign && <p className="question-help" data-i18n="campaign.help">{t("campaign.help")}</p>}
        </div>
        {/* Figma: D01 Tu diagnóstico de matemática 1199:2, its «Cómo funciona» 1199:16. */}
        {campaign && (
          <section className="campaign-how" aria-labelledby="campaign-how">
            <h3 id="campaign-how" data-i18n="campaign.how">{t("campaign.how")}</h3>
            <ol>
              {steps.map((step) => <li key={step} data-i18n={step}>{t(step)}</li>)}
            </ol>
          </section>
        )}
        {/* The card (D45, D46): the ways in, each a row of the same size, then the email field and its action. */}
        <div className="controls ways entry-card">
          {/* Figma: Botón/Google 168:991. Google's own button is drawn by Google's script in a frame of its own, at
              most 400 px wide and 40 tall: it cannot be given the size of the other rows. So the row that shows is
              ours, drawn as the others are, and Google's button lies over it, unseen and stretched to the row's
              size (google.ts fitGoogle): a click anywhere on the row is a click on Google's button, and the
              sign-in is Google's, unchanged. What shows is hidden from a screen reader, which finds one button,
              Google's own in its frame; the keyboard reaches that one too, and the row draws its ring. */}
          <div className="provider google-row" data-google="" hidden={!ways.google}>
            <span className="provider-face" aria-hidden="true">
              <svg viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
              </svg>
              <span data-i18n="entry.google">{t("entry.google")}</span>
            </span>
            <div className="google-slot" id="google-p01"></div>
          </div>
          {/* GitHub, Apple and Facebook always have their row (D46). Set up on the server, a row is a link to that
              provider's sign-in. Not yet, it stays in its place with «Pronto» at its end and is no link at all: no
              address, so nothing to follow or to reach with Tab, and said as unavailable. */}
          {ROWS.filter(({ provider }) => ways.rows.includes(provider)).map(({ provider, mark }) => {
            const on = ways.links[provider];
            return (
              <a
                key={provider}
                className="provider"
                data-provider={provider}
                {...providerLink(provider, on)}
              >
                <span className="provider-face">
                  {mark}
                  <span data-i18n={`entry.${provider}`}>{t(`entry.${provider}`)}</span>
                </span>
                <span className="provider-soon" data-i18n="entry.soon" hidden={on}>{t("entry.soon")}</span>
              </a>
            );
          })}
          <p className="ways-or" id="ways-or" data-i18n="entry.or" hidden={!ways.or}>{t("entry.or")}</p>
          {/* S11's email field and action, on the same screen as the other ways in (D42). */}
          <form id="email-start" className={styles.emailEntry} noValidate autoComplete="on" hidden={!ways.email} onSubmit={send}>
            <div className="field">
              <label className="sr-only" id="email-label" htmlFor="email-address" data-i18n="entry.email">{t("entry.email")}</label>
              {/* The field, and at its end the help that says what this way in is: shown on hover, focus or a tap. */}
              <div className="entry-email">
                <input
                  id="email-address"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder={t("entry.email_placeholder")}
                  data-i18n-attr="placeholder:entry.email_placeholder"
                  maxLength={254}
                  aria-describedby="email-error"
                  aria-invalid={emailInvalid(state)}
                  value={state.typed}
                  onInput={(event) => signIn.typeEmail(event.currentTarget.value)}
                />
                <div
                  className="entry-help-control"
                  id="entry-help-control"
                  ref={helpControl}
                  onPointerEnter={(event) => help.enter(event.pointerType)}
                  onPointerLeave={() => help.leave(document.activeElement === helpTrigger.current)}
                >
                  <button
                    className="entry-help-trigger"
                    id="entry-help-trigger"
                    type="button"
                    aria-describedby="entry-help"
                    aria-expanded={helpOpen ? "true" : "false"}
                    aria-controls="entry-help"
                    ref={helpTrigger}
                    onFocus={help.focus}
                    onBlur={help.blur}
                    onClick={help.tap}
                  >
                    <span className="sr-only" data-i18n="entry.help_label">{t("entry.help_label")}</span>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <circle cx="12" cy="12" r="9"></circle>
                      <path d="M12 11v6"></path>
                      <circle cx="12" cy="7.5" r=".75" fill="currentColor" stroke="none"></circle>
                    </svg>
                  </button>
                  <p className="entry-tooltip" id="entry-help" data-i18n="entry.help" role="tooltip" hidden={!helpOpen}>{t("entry.help")}</p>
                </div>
              </div>
              <p className="field-error" id="email-error" role="alert" data-i18n="entry.email_invalid" hidden={!state.emailError}>
                {t(`entry.${state.emailError ?? "email_invalid"}`)}
              </p>
            </div>
            <button type="submit" className="primary" id="email-send" data-i18n="entry.send" disabled={state.sending}>{t("entry.send")}</button>
          </form>
          {/* The message line shows here, inside the card (screens.js). */}
          <div className={styles.entrySays} data-message=""></div>
          {/* The small print (D46): the owner's words, and the policy S13 links too. */}
          <p className="small-help entry-legal">
            <span data-i18n="entry.privacy_lead">{t("entry.privacy_lead")}</span>{" "}
            <a href="https://meetaule.com/legal/privacy" target="_blank" rel="noopener" data-i18n="entry.privacy_link">{t("entry.privacy_link")}</a>.
          </p>
        </div>
        {saysFree(opened) && <p className="small-help entry-free" data-i18n="campaign.free">{t("campaign.free")}</p>}
      </div>
    </div>
  );
}
