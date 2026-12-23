import styles from "../../Playground.module.css";
import { useAccount } from "../../account.ts";
import { planLine } from "../../steps.ts";
import { useLanguage, useT } from "../../hooks.ts";

// The account supplies the study allowance. billing.ts reads the payment status separately.
export function FamilyBilling() {
  const t = useT();
  const language = useLanguage();
  const { plan } = useAccount();
  // For a free grant the allowance itself is the billing status.
  const showBalance = plan?.plan === "trial" || plan?.plan === "paid"
    || (plan?.plan === "granted" && plan.tier?.price_cents !== 0);
  return (
    <div className="frame">
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="billing-title" tabIndex={-1} data-i18n="billing.title">{t("billing.title")}</h2>
        </div>
        <div className="controls" id="billing-panel">
          {showBalance && <p id="billing-balance">{planLine(plan, language).text}</p>}
          <p className="small-help" id="billing-state" role="status" aria-live="polite"></p>
          <div id="billing-offer" hidden>
            <fieldset id="billing-plans">
              <legend data-i18n="billing.plans">{t("billing.plans")}</legend>
              <div id="billing-options"></div>
              <template id="billing-card">
                <label className="billing-card">
                  <input type="radio" name="billing-plan" />
                  <span className={styles.billingCardBody}>
                    <strong className="billing-name"></strong>
                    <span className={styles.billingPrice}><b></b>{" "}<small></small></span>
                    <span className="billing-includes"></span>
                  </span>
                </label>
              </template>
            </fieldset>
            <fieldset id="billing-ways">
              <legend data-i18n="billing.ways">{t("billing.ways")}</legend>
              <label className="billing-card">
                <input type="radio" name="billing-way" id="billing-way-card" value="card" checked />
                <span className={styles.billingCardBody}>
                  <strong className="billing-name" data-i18n="billing.way_card">{t("billing.way_card")}</strong>
                  <span className="billing-includes" data-i18n="billing.way_card_help">{t("billing.way_card_help")}</span>
                </span>
              </label>
              <label className="billing-card">
                <input type="radio" name="billing-way" id="billing-way-month" value="month" />
                <span className={styles.billingCardBody}>
                  <strong className="billing-name" data-i18n="billing.way_month">{t("billing.way_month")}</strong>
                  <span className="billing-includes" data-i18n="billing.way_month_help">{t("billing.way_month_help")}</span>
                </span>
              </label>
            </fieldset>
            <label id="billing-renewal" className="check" hidden><input type="checkbox" id="billing-consent" /><span className="box" aria-hidden="true"></span><span id="billing-consent-words"></span></label>
            <p className="small-help" id="billing-terms">
              <span data-i18n="billing.terms_lead">{t("billing.terms_lead")}</span>{" "}
              <a href="https://meetaule.com/legal/terms" target="_blank" rel="noopener" data-i18n="billing.terms_link">{t("billing.terms_link")}</a>.
            </p>
            <button className="primary" type="button" id="billing-subscribe" disabled data-i18n="billing.subscribe">{t("billing.subscribe")}</button>
          </div>
          <button className="link" type="button" id="billing-cancel" hidden data-i18n="billing.cancel">{t("billing.cancel")}</button>
          <button className="link" type="button" id="billing-refresh" data-i18n="billing.refresh">{t("billing.refresh")}</button>
          <ul id="billing-devices"></ul>
          <ul id="billing-history" aria-label={t("billing.history")} data-i18n-attr="aria-label:billing.history"></ul>
        </div>
      </div>
    </div>
  );
}
