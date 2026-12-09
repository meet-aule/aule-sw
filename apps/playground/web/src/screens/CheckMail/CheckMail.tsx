import styles from "../../Playground.module.css";
// Figma: L04 Revisa tu correo · Móvil 160:1688 / Escritorio 160:1948
import { useState } from "preact/hooks";

import { ScreenHead } from "../../components/ScreenHead/ScreenHead.tsx";
import { useOnShow, useT } from "../../hooks.ts";
import { go } from "../../screens.js";
import { signIn } from "../../signin-page.ts";
import { maskEmail } from "../../steps.js";

export function CheckMail() {
  const t = useT();
  // Where the code went, masked, as the screen shows.
  const [masked, setMasked] = useState("");
  useOnShow("p14", () => setMasked(maskEmail(signIn.state.get().email)));
  return (
    <div className="frame">
      <ScreenHead t={t} back />
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="p14-title" tabIndex={-1} data-i18n="entry.check_title">{t("entry.check_title")}</h2>
          <p className="question-help" data-i18n="entry.check_help">{t("entry.check_help")}</p>
        </div>
        <div className="controls">
          <p className="sent-to">
            <span data-i18n="entry.sent_to">{t("entry.sent_to")}</span> <span id="masked-email">{masked}</span>
          </p>
          <button type="button" className={`link ${styles.linkSmall}`} id="write-us-go" data-i18n="entry.still_missing" onClick={() => go("p15")}>
            {t("entry.still_missing")}
          </button>
        </div>
      </div>
      <div className={styles.screenFoot}>
        <button type="button" className="primary" id="other-email" data-i18n="entry.other_email" onClick={() => signIn.otherEmail()}>
          {t("entry.other_email")}
        </button>
      </div>
    </div>
  );
}
