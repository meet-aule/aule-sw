import styles from "../Playground.module.css";
import { comment } from "./Document.tsx";

export function EnglishGuide() {
  return (
    <>
      <h1>A guide for families</h1>
      <p className={styles.guideLead}>
        Aule is an AI tutor that talks with your child by voice, helps with homework and practises maths with them
        without giving away the answer.
      </p>

      <section id="sign-in" aria-labelledby="sign-in-title">
        <h2 id="sign-in-title"><span className={styles.guideNumber}>1</span>How to sign in</h2>
        <ol>
          <li>Open <a href="./?lang=en">playground.meetaule.com/session</a> on a phone, a tablet or a computer.</li>
          <li>Sign in with your Google account or with the code we email you. No password needed.</li>
          <li>Give your consent, enter their preferred name and choose their grade.</li>
          <li>Tell us about your child, or skip those questions, and pass them the device.</li>
        </ol>
      </section>

      <section id="trial" aria-labelledby="trial-title">
        {comment("free-access")}
        <h2 id="trial-title"><span className={styles.guideNumber}>2</span>Free access</h2>
        <p>
          <strong>Tutoring is free for now.</strong> No card is needed. Sessions do not count against a plan.
        </p>
        {comment("/access")}
        {comment("paid-access")}
        <h2 id="trial-title"><span className={styles.guideNumber}>2</span>The free trial</h2>
        <p>
          In the open beta you can start without an invitation, <strong>free and with no card</strong>. What the
          trial includes today is at <a href="https://meetaule.com/en/pricing">meetaule.com/en/pricing</a>; when it
          starts and whether it later asks for a card is in the <a href="https://meetaule.com/en/legal/terms">Terms</a>.
        </p>
        <p>
          If there is a waiting list, you can start when the Aule team gives your family access.
        </p>
        {comment("/access")}
      </section>

      <section id="session" aria-labelledby="session-title">
        <h2 id="session-title"><span className={styles.guideNumber}>3</span>What a session is like</h2>
        <ul>
          <li>Choose your child and what they want to do today: finish homework, review for a test or learn something new.</li>
          <li>Allow the microphone when the browser asks. The camera is optional: it lets your child show their notebook to Aule.</li>
          <li>Your child talks with Aule by voice. If <span lang="es">«Mantén pulsado para hablar»</span> (hold to talk) appears, they hold the bar while they speak. They can also type.</li>
          <li>Aule shows exercises and gives hints, without giving away the answer.</li>
          <li>To finish, they say goodbye or tap <span lang="es">«Herramientas»</span> (tools), <span lang="es">«Salir»</span> (leave) and <span lang="es">«Terminar»</span> (end).</li>
          <li>Afterwards, tap <span lang="es">«Ver resúmenes»</span> (see summaries) to read what they did and what to work on.</li>
        </ul>
        <p>It helps to have a quiet place, and their notebook and a pencil at hand. Headphones are optional.</p>
      </section>

      <section id="plan" aria-labelledby="plan-title">
        <h2 id="plan-title"><span className={styles.guideNumber}>4</span>The Aule plan</h2>
        {comment("web-payments")}
        {comment("free-access")}
        <p>When free access ends, you can choose this plan to continue tutoring.</p>
        {comment("/access")}
        <p>
          The price and what the plan includes are at <a href="https://meetaule.com/en/pricing">meetaule.com/en/pricing</a>.
        </p>
        {comment("/web-payments")}
        <p>
          A session that ends in under two minutes doesn't count. Sessions belong to the family: if you have more than
          one child, they share them. There may be a daily limit on the number of sessions your family can start.
        </p>
      </section>

      <section id="continue" aria-labelledby="continue-title">
        <h2 id="continue-title"><span className={styles.guideNumber}>5</span>Where to check your payments</h2>
        <p>
          {comment("web-payments")}
          Under “Account”, open “Billing” to see your options.
          {" "}{comment("free-access")}
          You won’t be charged during free access. Monthly renewal requires your authorisation.
          {" "}{comment("/access")}
          {comment("paid-access")}
          If you see “Continue to Mercado Pago”, you can review the monthly renewal before you authorise it. With “Pay
          for one month” you pay for a single one, with Yape, a card or cash, and we email you before it ends.
          {" "}{comment("/access")}
          {comment("/web-payments")}
          If you need help with your plan, <a href="mailto:support@meetaule.com">contact us</a>.
        </p>
      </section>

      <section id="privacy" aria-labelledby="privacy-title">
        <h2 id="privacy-title"><span className={styles.guideNumber}>6</span>Your privacy</h2>
        <p>
          Aule uses your child's voice, and the image of their notebook if they turn the camera on, to talk with them
          and check their exercises, and doesn't store the session's audio or video. What we keep and how to delete it
          is in our <a href="https://meetaule.com/legal/privacy">privacy policy</a>.
        </p>
      </section>

      <div className={styles.guideFoot}>
        <a href="resources?lang=en">Open fraction activities for fifth grade</a>
        <a className="primary" href="./?lang=en">Open Aule</a>
        <p>Questions? Write to <a href="mailto:support@meetaule.com">support@meetaule.com</a>.</p>
        <p className={styles.guideNote}>
          This page uses no advertising cookies. If you came through an invitation link, a cookie of our own remembers
          it until you sign in.
        </p>
      </div>
    </>
  );
}
