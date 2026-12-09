import styles from "../../Playground.module.css";
// Figma: web-only, after P15 Escríbenos (archived, and deleted on 1 Dec 2026; in the file's version history; no Vigente
// counterpart); built from Pregunta/Base 161:2101, Botón/Principal 160:1392
import { useState } from "preact/hooks";

import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { useOnShow, useT } from "../../hooks.ts";
import { signIn } from "../../signin-page.ts";

// Help by email, with the address that was tried already written in.
const HELP = "support@meetaule.com";
const MAILTO = `mailto:${HELP}`;

export function WriteUs() {
  const t = useT();
  const [href, setHref] = useState(MAILTO);
  // Written as the screen shows, in the language it shows in.
  useOnShow("p15", () => {
    const subject = encodeURIComponent(t("entry.mail_subject"));
    const address = signIn.state.get().email;
    const body = address ? `&body=${encodeURIComponent(`${t("entry.mail_body")} ${address}.`)}` : "";
    setHref(`${MAILTO}?subject=${subject}${body}`);
  });
  return (
    <div className="frame">
      <ScreenHead t={t} back />
      <div className="screen-body">
        <div className="question">
          <p className="question-step" data-i18n="entry.help_step">{t("entry.help_step")}</p>
          <h2 className="question-title" id="p15-title" tabIndex={-1} data-i18n="entry.help_title">{t("entry.help_title")}</h2>
          <p className="question-help" data-i18n="entry.help_text">{t("entry.help_text")}</p>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <a className="primary" id="write-us" href={href}><span><span data-i18n="entry.write_us">{t("entry.write_us")}</span>{` ${HELP}`}</span></a>
      </div>
    </div>
  );
}
