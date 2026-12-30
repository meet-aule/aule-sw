import styles from "../../Playground.module.css";
import { useAccount } from "../../account.ts";
import { planLine } from "../../steps.ts";
import { useLanguage, useT } from "../../hooks.ts";

// The account supplies the study allowance. billing.ts reads the payment status separately.
export function FamilyBilling() {
  const t = useT();
  const language = useLanguage();
  const { plan } = useAccount();
  const line = planLine(plan, language);
  // For a free grant the allowance itself is the billing status, and so are a card's free days until their sessions are used up.
  const showBalance = ["trial", "diagnosis", "paid"].includes(plan?.plan ?? "")
    || (plan?.plan === "granted" && plan.tier?.price_cents !== 0) || (plan?.plan === "card_trial" && !line.open);
  return (
    <div className="frame">
      <div className="screen-body">
        <div className="question">
          <h2 className="question-title" id="billing-title" tabIndex={-1} data-i18n="billing.title">{t("billing.title")}</h2>
        </div>
        <div className="controls" id="billing-panel">
          <div className={styles.billingNow}>
            {showBalance && <p id="billing-balance">{line.text}</p>}
            <p className="small-help" id="billing-state" role="status" aria-live="polite"></p>
            <button className="link" type="button" id="billing-cancel" hidden data-i18n="billing.cancel">{t("billing.cancel")}</button>
            <button className="link" type="button" id="billing-refund" hidden data-i18n="billing.refund">{t("billing.refund")}</button>
          </div>
          <div id="billing-offer" hidden>
            <div className={styles.billingPlan}>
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
              <ul className={styles.billingBenefits}>
                <li data-i18n="billing.benefit_shared">{t("billing.benefit_shared")}</li>
                <li data-i18n="billing.benefit_summary">{t("billing.benefit_summary")}</li>
              </ul>
            </div>
            <div className={styles.billingPay}>
              <fieldset id="billing-ways">
                <legend data-i18n="billing.ways">{t("billing.ways")}</legend>
                <label className={styles.billingWay}>
                  <input type="radio" name="billing-way" id="billing-way-card" value="card" checked />
                  <span>
                    <strong data-i18n="billing.way_card">{t("billing.way_card")}</strong>
                    <small data-i18n="billing.way_card_help">{t("billing.way_card_help")}</small>
                  </span>
                </label>
                <label className={styles.billingWay}>
                  <input type="radio" name="billing-way" id="billing-way-month" value="month" />
                  <span>
                    <strong data-i18n="billing.way_month">{t("billing.way_month")}</strong>
                    <small data-i18n="billing.way_month_help">{t("billing.way_month_help")}</small>
                  </span>
                </label>
              </fieldset>
              <p id="billing-trial" hidden></p>
              <label id="billing-renewal" className="check" hidden><input type="checkbox" id="billing-consent" aria-describedby="billing-consent-error" /><span className="box" aria-hidden="true"></span><span id="billing-consent-words"></span></label>
              <p id="billing-consent-error" role="alert"></p>
              <p id="billing-total" hidden><span data-i18n="billing.total">{t("billing.total")}</span>{" "}<strong id="billing-total-price"></strong></p>
              <button className="primary" type="button" id="billing-subscribe" disabled data-i18n="billing.subscribe">{t("billing.subscribe")}</button>
              <p className="small-help" id="billing-terms">
                <span data-i18n="billing.terms_lead">{t("billing.terms_lead")}</span>{" "}
                <a href="https://meetaule.com/legal/terms" target="_blank" rel="noopener" data-i18n="billing.terms_link">{t("billing.terms_link")}</a>.
              </p>
            </div>
          </div>
          <ul id="billing-devices"></ul>
          <h3 id="billing-history-title" hidden data-i18n="billing.history">{t("billing.history")}</h3>
          <ul id="billing-history" aria-labelledby="billing-history-title"></ul>
        </div>
      </div>
    </div>
  );
}
