// «Passkeys»: the passkeys the signed-in team member enters the console with.
// A name, then the browser's own dialog makes one; the platform checks it and
// keeps only its public half. Each one shows its name and dates, and can be
// deleted. The browser's WebAuthn JSON methods do the encoding, so the page
// needs no library; where they are missing, it says so and offers nothing.

import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { dialogName, get, post, reason, statusOf, thrown } from "../../api.ts";
import { Message, Page, cx, panel } from "../../components/Page/Page.tsx";
import { type Made, credentialJSON } from "../../credential.ts";
import { dayTime, dayYear, text } from "../../labels.ts";
import type { Passkey } from "../../platform.ts";
import styles from "./Passkeys.module.css";

const MAX_PASSKEYS = 10;
const MAX_NAME = 60;

const WORDS = {
  created: "Listo: ya puedes entrar con esta passkey.",
  no_name: "Ponle un nombre a la passkey.",
  long_name: "El nombre tiene hasta 60 letras, en una línea.",
  sign_in_again: "Por seguridad, para crear una passkey tienes que haber entrado hace poco. Sal y vuelve a entrar, y créala enseguida.",
  not_made: "No se creó la passkey.",
  already_here: "Este dispositivo ya tiene una passkey tuya.",
  blocked: "Este navegador no permitió crear la passkey aquí.",
  unreadable: "Tu gestor de contraseñas no pudo completar la passkey. Si la guardó, bórrala allí y prueba con el llavero del navegador.",
  failed: "No se pudo crear la passkey. Inténtalo otra vez.",
  left_behind: "Si tu dispositivo o tu gestor de contraseñas guardó una passkey de Aule que no está en esta lista, bórrala allí.",
  not_deleted: "No se pudo borrar la passkey. Inténtalo otra vez.",
  not_loaded: "No se pudieron cargar tus passkeys. Recarga la página.",
};

/** The words for what went wrong, the console's answer or the browser's; `made` says whether the browser had made the passkey by then. */
function failure(error: unknown, made: boolean): string {
  if (thrown(error, "message") === "unreadable") return WORDS.unreadable;
  // A cancel, a timeout or a device that could not verify the person.
  if (thrown(error, "name") === "NotAllowedError") return WORDS.not_made;
  // The device already holds one of this member's passkeys.
  if (thrown(error, "name") === "InvalidStateError") return WORDS.already_here;
  // This browser will not make one here, however often it is asked.
  if (thrown(error, "name") === "SecurityError") return WORDS.blocked;
  const said = thrown(error, "message") === "sign_in_again" ? WORDS.sign_in_again : WORDS.failed;
  // The device may now keep a passkey the console never kept.
  return made ? `${said} ${WORDS.left_behind}` : said;
}

/** Whether the console surely did not keep the passkey: it refused it, or it never got it. */
const notKept = (error: unknown) => ["sign_in_again", "signed_out", "unreadable"].includes(String(thrown(error, "message"))) || statusOf(error) === 400;

/** A passkey the browser made, and the relying party the platform named for it. */
type Kept = { rpId: unknown; credential: Credential | null };
/** The browser's way to forget a passkey, where it has it. */
type Signals = { signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void> };

/**
 * Asks the browser to forget a passkey it has just made and the console did
 * not keep, where it can (signalUnknownCredential): otherwise the device
 * offers one that opens nothing. The words say to delete it in any case.
 */
function forget({ rpId, credential }: Kept) {
  try {
    const browser = PublicKeyCredential as unknown as Signals;
    if (typeof browser.signalUnknownCredential !== "function" || typeof rpId !== "string") return;
    browser.signalUnknownCredential({ rpId, credentialId: (credential as Credential).id }).catch(() => {});
  } catch {
    // Nothing more the page can do.
  }
}

export function Passkeys() {
  // The browser's own parser for the platform's options; the credential's JSON
  // has a way around a password manager that cannot write it (credential.ts).
  const [supported] = useState(() => typeof PublicKeyCredential === "function" && typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function");
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState("");
  const name = useRef<HTMLInputElement>(null);
  const count = passkeys.length;

  async function load() {
    try {
      const answer = await get<{ passkeys?: unknown }>("/api/passkeys");
      setPasskeys((Array.isArray(answer.passkeys) ? answer.passkeys : []) as Passkey[]);
      setLoaded(true);
    } catch (error) {
      if (reason(error) !== "signed_out") setMessage(WORDS.not_loaded);
    }
  }

  /**
   * «Borrar», once confirmed. The platform ends the sessions the passkey
   * opened, this page's own if it did, which then goes to the sign-in. The
   * device keeps its copy until the person deletes it there too.
   */
  async function remove(passkey: Passkey) {
    const asked = `¿Borrar la passkey ${dialogName(passkey.label)}? Ya no podrás entrar con ella y se cerrarán las sesiones que abrió, incluida esta si entraste con ella. Bórrala también de tu dispositivo o de tu gestor de contraseñas.`;
    if (!window.confirm(asked)) return;
    setDone("");
    try {
      await post(`/api/passkeys/${encodeURIComponent(String(passkey.id))}/delete`, {});
      setMessage("");
      await load();
    } catch (error) {
      if (reason(error) !== "signed_out") setMessage(WORDS.not_deleted);
    }
  }

  /** «Crear passkey»: the name, then the platform's options, the browser's dialog, and the passkey sent back. */
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supported || working.current || count >= MAX_PASSKEYS) return;
    setMessage("");
    setDone("");
    const typed = name.current?.value.trim() ?? "";
    if (!typed) return setMessage(WORDS.no_name);
    if ([...typed].length > MAX_NAME || /\p{Cc}/u.test(typed)) return setMessage(WORDS.long_name);
    working.current = true;
    setBusy(true);
    // The passkey the browser made, once it has: from then on a failure may leave it on the device.
    let made: Kept | null = null;
    try {
      const { publicKey } = await post<{ publicKey: PublicKeyCredentialCreationOptionsJSON }>("/api/passkeys/options", {});
      const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(publicKey) });
      made = { rpId: publicKey.rp?.id, credential };
      // The browser's PublicKeyCredential, or a password manager's stand-in for it.
      await post("/api/passkeys/create", { label: typed, credential: credentialJSON(credential as Made | null) });
      if (name.current) name.current.value = "";
      setDone(WORDS.created);
      await load();
    } catch (error) {
      if (made && notKept(error)) forget(made);
      if (reason(error) === "signed_out") return;
      setMessage(failure(error, made !== null));
      // Whether it was kept after all, the list says.
      if (made) await load();
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const first = useEffectEvent(() => void load());
  useEffect(() => first(), []);

  return (
    <Page title="Aule · Panel del equipo · Passkeys" current="/passkeys">
      <Message text={message} role="alert" />

      <section aria-labelledby="passkeys-title">
        <h2 id="passkeys-title">Tus passkeys</h2>
        <p className={panel.lead}>
          Con una passkey (llave de acceso) entras al panel sin código, con la huella, la cara o el PIN de tu dispositivo. El código por correo
          sigue funcionando. Para crear una, tienes que haber entrado al panel en los últimos 15 minutos.
        </p>
        <Message id="unsupported" text="Este navegador no puede crear passkeys." hidden={supported} />
        {/* A name first, then the browser's own dialog makes the passkey. */}
        <form id="create-form" className={cx(panel.filters, styles.create)} noValidate onSubmit={(event) => void create(event)}>
          <label htmlFor="label">Nombre</label>
          <input id="label" name="label" type="text" maxLength={MAX_NAME} placeholder="Por ejemplo: MacBook de Ana" autoComplete="off" className={styles.name} ref={name} />
          <button type="submit" id="create" disabled={busy || !supported || count >= MAX_PASSKEYS}>
            Crear passkey
          </button>
        </form>
        <Message id="done" text={done} role="status" tone="info" />
        <p id="full" className={panel.lead} hidden={count < MAX_PASSKEYS}>
          Tienes 10 passkeys, el máximo. Borra una para crear otra.
        </p>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Creada</th>
                <th>Último uso</th>
                <th></th>
              </tr>
            </thead>
            <tbody id="passkeys">
              {passkeys.map((passkey, index) => (
                <tr key={index}>
                  <td>{text(passkey.label)}</td>
                  <td>{dayYear(passkey.created_at)}</td>
                  <td>{dayTime(passkey.last_used_at)}</td>
                  <td>
                    <button type="button" onClick={() => void remove(passkey)}>
                      Borrar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p id="none" className={panel.lead} hidden={!loaded || count > 0}>
          Todavía no tienes passkeys.
        </p>
      </section>
    </Page>
  );
}
