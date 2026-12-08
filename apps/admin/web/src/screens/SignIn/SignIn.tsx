// The team's sign-in: an address, then the code that comes by mail, or a
// passkey, where the browser can use one. The page says the same whatever
// address is typed; the console sends a code only to one of the team's, and
// the platform checks the code or the passkey. Signed in, it goes to the
// panel, a fixed address: it takes no address to go back to.

import { type FormEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Message, Page, cx, panel } from "../../components/Page/Page.tsx";
import { type Made, credentialJSON } from "../../credential.ts";
import styles from "./SignIn.module.css";

const WORDS: Readonly<Record<string, string>> = {
  bad_email: "Escribe un correo válido.",
  bad_code: "El código tiene 12 letras y números, como en el correo.",
  wrong_code: "El código no es correcto o ya venció.",
  too_many: "Demasiados intentos. Espera unos minutos.",
  passkey_failed: "No pudimos confirmar esa passkey. Entra con tu correo.",
  failed: "No se pudo. Inténtalo otra vez.",
};

// What the browser's own failure with a passkey means here.
const PASSKEY_WORDS = {
  // A cancel, a timeout, or no passkey for this console on the device.
  cancelled: "No se completó el ingreso con passkey. Si no tienes una aquí, entra con tu correo.",
  // This browser will not use one here, however often it is asked.
  blocked: "Este navegador no permitió usar la passkey aquí. Entra con tu correo.",
  // A password manager's credential the page or the console could not read.
  unreadable: "Tu gestor de contraseñas no pudo completar la passkey. Prueba con el llavero del navegador o entra con tu correo.",
};

const LEAD = "Entra con tu correo del equipo de Aule. Te enviamos un código.";
const LEAD_WITH_PASSKEY = "Entra con tu passkey o con un código que te enviamos a tu correo del equipo.";

// The team's code as the platform keeps it: twelve letters and digits with no
// look-alikes (no 0, 1, I or O). Typed or pasted in either case, with the
// hyphens the mail groups it by, with spaces, or with neither. Null for
// anything else, which is not sent: it is no guess at a code.
function teamCode(typed: string): string | null {
  const code = typed.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-HJ-NP-Z2-9]{12}$/.test(code) ? code : null;
}

// The words for an error the console answered with; any other is a failure.
const wordsFor = (error: string): string => (Object.hasOwn(WORDS, error) ? WORDS[error]! : WORDS.failed!);

/** The status and the error code of a write, and a passkey's options; never anything else from the answer. */
async function post(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer: { error?: unknown; publicKey?: unknown } = await response.json().catch(() => ({}));
  const publicKey = typeof answer.publicKey === "object" && answer.publicKey !== null ? (answer.publicKey as PublicKeyCredentialRequestOptionsJSON) : null;
  return { status: response.status, error: typeof answer.error === "string" ? answer.error : "", publicKey };
}

/** A property of whatever was thrown, if it has one. */
const thrown = (error: unknown, name: "name" | "message"): unknown =>
  typeof error === "object" && error !== null ? (error as Record<string, unknown>)[name] : undefined;

/** The words for the browser's own failure with a passkey, or the page's; any other is a failure. */
function passkeyTrouble(error: unknown): string {
  if (thrown(error, "name") === "NotAllowedError") return PASSKEY_WORDS.cancelled;
  if (thrown(error, "name") === "SecurityError") return PASSKEY_WORDS.blocked;
  if (thrown(error, "message") === "unreadable") return PASSKEY_WORDS.unreadable;
  return WORDS.failed!;
}

export function SignIn() {
  // The browser's own parser for the platform's options, which the passkey
  // needs: no library. The answer's JSON has a way around a password manager
  // that cannot write it (credential.ts).
  const [passkeys] = useState(() => typeof PublicKeyCredential === "function" && typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function");
  const [step, setStep] = useState<"email" | "code">("email");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"email" | "code" | "passkey" | null>(null);
  const emailBox = useRef<HTMLInputElement>(null);
  const codeBox = useRef<HTMLInputElement>(null);
  // The address the code was sent to.
  const email = useRef("");

  /** One step on screen, the other hidden, nothing said, and the step's box focused. */
  function showStep(next: "email" | "code") {
    flushSync(() => {
      setStep(next);
      setMessage("");
    });
    (next === "email" ? emailBox : codeBox).current?.focus();
  }

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = emailBox.current?.value.trim() ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed)) return setMessage(WORDS.bad_email!);
    setBusy("email");
    try {
      const { status, error } = await post("/api/signin/start", { email: typed });
      if (status === 202) {
        email.current = typed;
        if (codeBox.current) codeBox.current.value = "";
        return showStep("code");
      }
      setMessage(wordsFor(error));
    } catch {
      setMessage(WORDS.failed!);
    } finally {
      setBusy(null);
    }
  }

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = teamCode(codeBox.current?.value ?? "");
    if (!code) return setMessage(WORDS.bad_code!);
    setBusy("code");
    try {
      const { status, error } = await post("/api/signin/verify", { email: email.current, code });
      if (status === 200) return location.replace("/");
      setMessage(wordsFor(error));
    } catch {
      setMessage(WORDS.failed!);
    } finally {
      setBusy(null);
    }
  }

  // «Entrar con passkey»: the console's options, the browser's own picker, and
  // its answer back. No address is typed; the passkey says whose it is.
  async function withPasskey() {
    setMessage("");
    setBusy("passkey");
    try {
      const { status, error, publicKey } = await post("/api/signin/passkey/start", {});
      if (status !== 200 || !publicKey) return setMessage(wordsFor(error));
      const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(publicKey) });
      // The browser's PublicKeyCredential, or a password manager's stand-in for it.
      const finished = await post("/api/signin/passkey/finish", { credential: credentialJSON(credential as Made | null) });
      if (finished.status === 200) return location.replace("/");
      // A 400 is an answer the console could not read: trying again gives the same.
      setMessage(finished.status === 400 ? PASSKEY_WORDS.unreadable : wordsFor(finished.error));
    } catch (error) {
      setMessage(passkeyTrouble(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Page
      title="Aule · Panel del equipo · Entrar"
      nav={false}
      className={styles.signin}
      header={
        <p className={panel.lead} id="lead">
          {passkeys ? LEAD_WITH_PASSKEY : LEAD}
        </p>
      }
    >
      {/* With a passkey: no address, the browser's own picker. Shown only where the browser can. */}
      <div id="passkey-box" className={styles.passkey} hidden={!passkeys}>
        <button type="button" id="passkey" disabled={busy === "passkey"} onClick={() => void withPasskey()}>
          Entrar con passkey
        </button>
        <p className={styles.hint}>¿Aún no tienes una passkey (llave de acceso)? Entra con tu correo y créala en «Passkeys».</p>
        <p className={styles.or}>O entra con un código por correo:</p>
      </div>

      {/* Step one: the address. Every address gets the same answer. */}
      <form id="email-form" className={styles.form} hidden={step !== "email"} noValidate onSubmit={(event) => void sendCode(event)}>
        <label htmlFor="email">Correo</label>
        <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required ref={emailBox} />
        <button type="submit" id="send" disabled={busy === "email"}>
          Enviar código
        </button>
      </form>

      {/* Step two: the code from the mail, twelve letters and digits in groups of four (K7QF-2MXP-9RTA).
          What it looks like is said above the box, where a keyboard does not cover it. The box takes it
          typed or pasted, with its hyphens or spaces or without, so it is longer than the code. */}
      <form id="code-form" className={styles.form} hidden={step !== "code"} noValidate onSubmit={(event) => void enter(event)}>
        <Message
          id="sent"
          tone="info"
          className={styles.sent}
          text="Si es un correo del equipo, te enviamos un código de 12 letras y números. Vale 10 minutos."
        />
        <label htmlFor="code">Código</label>
        <input
          id="code"
          name="code"
          type="text"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck="false"
          maxLength={32}
          aria-describedby="sent"
          required
          ref={codeBox}
        />
        <button type="submit" id="enter" disabled={busy === "code"}>
          Entrar
        </button>
        <button type="button" className={cx(panel.link, styles.again)} id="again" disabled={busy === "code"} onClick={() => showStep("email")}>
          Usar otro correo
        </button>
      </form>

      <Message text={message} role="alert" />
    </Page>
  );
}
