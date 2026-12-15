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
          <li>Open <a href="./">playground.meetaule.com/session</a> in the browser of a phone, a tablet or a computer.</li>
          <li>Sign in with your Google account or with your email (we send you a six-digit code). No password needed. For a new account, we ask for your name on the same screen after checking the code.</li>
          <li>Give your consent and write the name they like to be called and, if you like, their grade.</li>
          <li>Tap <span lang="es">«Empezar su primera sesión»</span> (start their first session) and hand the phone or the computer to your child: the screen asks them <span lang="es">«¿Eres tú?»</span> (is this you?).</li>
        </ol>
        <p>
          When you come back in the same browser, the page greets you with <span lang="es">«¡Qué bueno que estés de vuelta!»</span>{" "}
          (good to have you back): sign in the same way, including from another browser.
        </p>
      </section>

      <section id="trial" aria-labelledby="trial-title">
        {comment("free-access")}
        <h2 id="trial-title"><span className={styles.guideNumber}>2</span>Free access</h2>
        <p>
          <strong>Tutoring is free for now.</strong> No card is needed. Sessions do not count against a plan.
          There may be a daily limit on the number of sessions your family can start.
        </p>
        {comment("/access")}
        {comment("paid-access")}
        <h2 id="trial-title"><span className={styles.guideNumber}>2</span>The free trial</h2>
        <p>
          In the open beta you can start without an invitation. The trial includes <strong>4 free sessions</strong>,
          no card needed, within 30 days. The 30 days start with the first session that lasts at least two minutes.
          If your family had sessions of two minutes or more during free access or under a plan,
          those sessions also count toward the four-session limit.
        </p>
        <p>
          If there is a waiting list, the trial starts when the Aule team gives your family access.
          In that case, days and sessions covered by a plan do not count against the trial.
        </p>
        {comment("/access")}
      </section>

      <section id="session" aria-labelledby="session-title">
        <h2 id="session-title"><span className={styles.guideNumber}>3</span>What a session is like</h2>
        <ul>
          <li>With your account open, choose your child and what they want to do today: finish homework, review for a test or learn something new.</li>
          <li>Before starting, the browser asks to use the microphone. If the bar moves when your child talks, Aule can hear them.</li>
          <li>The camera is optional, and the browser asks for it only when it is turned on: it lets your child show their notebook to Aule.</li>
          <li>Your child talks with Aule by voice. If the bar <span lang="es">«Mantén pulsado para hablar»</span> (hold to talk) appears, they hold it while they speak. They can also type.</li>
          <li>Aule shows exercises on the screen and gives hints, without giving away the answer.</li>
          <li>The session ends when your child says goodbye, when they tap <span lang="es">«Herramientas»</span> (tools), then <span lang="es">«Salir»</span> (leave) and confirm with <span lang="es">«Terminar»</span> (end), or when the time is up.</li>
          <li>Afterwards, tap <span lang="es">«Ver resúmenes»</span> (see summaries) beside your child to read their latest sessions and what to work on next, without opening their settings.</li>
        </ul>
        <h3>What your child needs</h3>
        <ul>
          <li>A quiet place, with little noise.</li>
          <li>A phone, a tablet or a computer with a microphone.</li>
          <li>Headphones, if you like: they are optional.</li>
          <li>Their notebook and a pencil, if they want to work on paper.</li>
        </ul>
      </section>

      <section id="plan" aria-labelledby="plan-title">
        <h2 id="plan-title"><span className={styles.guideNumber}>4</span>The Aule plan</h2>
        {comment("web-payments")}
        {comment("free-access")}
        <p>When free access ends, you can choose this plan to continue tutoring.</p>
        {comment("/access")}
        <div className={styles.guidePlan}>
          <p className={styles.guidePrice}>S/59 <span>a month</span></p>
          <p>3 sessions in any 7 days for your family: each one comes back 7 days after it is used.</p>
        </div>
        {comment("/web-payments")}
        <p>
          A session counts once the tutor has started it. If it ends in under two minutes, it doesn't count: a slip of
          the finger doesn't use one up. Sessions belong to the family: if you have more than one child, they share
          them.
        </p>
      </section>

      <section id="continue" aria-labelledby="continue-title">
        <h2 id="continue-title"><span className={styles.guideNumber}>5</span>Where to check your payments</h2>
        <p>
          {comment("web-payments")}
          In the sidebar, open “Billing” to see your options.
          {" "}{comment("free-access")}
          You won’t be charged during free access. Monthly renewal requires your authorisation.
          {" "}{comment("/access")}
          {comment("paid-access")}
          If you see “Continue to Mercado Pago”, you can review the monthly renewal terms and decide whether to continue.
          If you would rather not authorise renewal, “Pay for one month” lets you pay for a single month with Yape, a
          card or cash, without a Mercado Pago account; we email you before it ends, and you can pay for another.
          {" "}{comment("/access")}
          {comment("/web-payments")}
          If you need help with your plan, <a href="mailto:support@meetaule.com">contact us</a>.
        </p>
      </section>

      <section id="privacy" aria-labelledby="privacy-title">
        <h2 id="privacy-title"><span className={styles.guideNumber}>6</span>Your privacy</h2>
        <p>
          Aule uses your child's voice, and the image of their notebook if they turn the camera on, to talk with them
          and check their exercises, and doesn't store the session's audio or video. We keep your name and email and,
          for each student, what you choose when you set them up, and you can delete your account with everything
          stored whenever you like: our <a href="https://meetaule.com/legal/privacy">privacy policy</a> explains it.
        </p>
      </section>

      <div className={styles.guideFoot}>
        <a href="resources?lang=en">Open fraction activities for fifth grade</a>
        <a className="primary" href="./">Open Aule</a>
        <p>Questions? Write to <a href="mailto:support@meetaule.com">support@meetaule.com</a>.</p>
        <p className={styles.guideNote}>
          This page uses no advertising cookies. If you came through an invitation link, a cookie of our own remembers
          it until you sign in.
        </p>
      </div>
    </>
  );
}
