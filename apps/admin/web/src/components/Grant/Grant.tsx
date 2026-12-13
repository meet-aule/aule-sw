// What the team does to a family's plan and its place in the closed beta, the
// same on «Familias» and on a family's page: «Regalar plan» in its dialog
// (days, the beta's plan, why), «Quitar», and «Aceptar en la beta» and
// «Quitar de la beta», each asked first. Each page holds the dialog once.

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { dialogName, get, post, reason, statusOf } from "../../api.ts";
import { TIER_ID } from "../../labels.ts";
import type { Standing, Tier } from "../../platform.ts";
import { Message, panel } from "../Page/Page.tsx";
import styles from "./Grant.module.css";

const MAX_DAYS = 366;
// The tier a grant gives when none is named (the platform's plans::DEFAULT_TIER).
const DEFAULT_TIER = "paid";

/** A family as its plan's buttons need it: its id, its name, its plan and where it stands in the beta. */
export type Grantee = { id?: unknown; name?: unknown; standing?: Standing | null; beta_accepted_at?: string | null };
/** What a page does once a family's plan or place changed: it shows the family as it is now. */
type Done = () => unknown;
/** The page's own message line. */
type Say = (text: string) => void;

const path = (id: unknown, action: string) => `/api/families/${encodeURIComponent(String(id))}/${action}`;

/** Whether the platform says where a family stands in the beta: an older one does not, and then no button is offered. */
export const knowsBeta = (family: Grantee | null | undefined): boolean => (family ? Object.hasOwn(family, "beta_accepted_at") : false);

/** Asks first, writes, then calls `done`; a failure is said in the page's message line, a conflict in its own words. */
async function confirmed(question: string, action: string, family: Grantee, failed: string, done: Done, say: Say, conflict = failed) {
  if (!window.confirm(question)) return;
  try {
    await post(path(family.id, action), {});
    say("");
    await done();
  } catch (error) {
    if (reason(error) !== "signed_out") say(statusOf(error) === 409 ? conflict : failed);
  }
}

/** What a page can do to a family's plan and its place in the beta, and the grant's dialog it holds. */
export type Grants = {
  /** «Regalar plan»: opens the dialog for this family; `done` runs once the plan is granted. */
  grant(family: Grantee, done: Done): void;
  /** «Quitar»: ends a granted plan once confirmed, then calls `done`. */
  ungrant(family: Grantee, done: Done): Promise<void>;
  /** «Aceptar en la beta»: the family leaves the waiting list and can start sessions on its plan. */
  acceptBeta(family: Grantee, done: Done): Promise<void>;
  /** «Quitar de la beta»: in closed mode the family waits again. */
  removeBeta(family: Grantee, done: Done): Promise<void>;
};

/** The family the dialog is open for, and what to do once its plan is granted. */
type Granting = { family: Grantee; done: Done };

/** A page's grants, saying a failure in its message line, and the dialog to draw once on it. */
export function useGrants(say: Say): { grants: Grants; dialog: ReactNode } {
  const [granting, setGranting] = useState<Granting | null>(null);
  const grants: Grants = {
    grant: (family, done) => setGranting({ family, done }),
    ungrant: (family, done) =>
      confirmed(`¿Quitar el plan regalado a ${dialogName(family.name)}?`, "ungrant", family, "No se pudo quitar el plan. Inténtalo otra vez.", done, say),
    acceptBeta: (family, done) =>
      confirmed(
        `¿Aceptar a ${dialogName(family.name)} en la beta?\n\nSi la beta está cerrada, saldrá de la lista de espera. Se mantienen los límites de su plan.`,
        "beta",
        family,
        "No se pudo aceptar a la familia en la beta. Inténtalo otra vez.",
        done,
        say,
      ),
    removeBeta: (family, done) =>
      confirmed(
        `¿Quitar a ${dialogName(family.name)} de la beta?\n\nMientras la beta esté cerrada, vuelve a la lista de espera desde su próxima sesión.`,
        "unbeta",
        family,
        "No se pudo quitar a la familia de la beta. Inténtalo otra vez.",
        done,
        say,
        "Esta familia paga un plan: no se puede quitar de la beta mientras lo pague.",
      ),
  };
  return { grants, dialog: <GrantDialog granting={granting} closed={() => setGranting(null)} say={say} /> };
}

/** A plan of the beta that can be granted: on sale, with an id the platform takes. */
type OnSale = { id: string; name: string };

/**
 * «Regalar plan», a native modal dialog: «Cancelar», Esc and the back gesture
 * close it; the browser keeps focus inside while it is open and returns it to
 * the button that opened it. Nobody can pay in the app yet, so the pilot's
 * numbers count a plan granted after a family's first 7 days as paid; the
 * dialog says so before granting one.
 */
function GrantDialog({ granting, closed, say }: { granting: Granting | null; closed: () => void; say: Say }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const days = useRef<HTMLInputElement>(null);
  const note = useRef<HTMLInputElement>(null);
  const tier = useRef<HTMLSelectElement>(null);
  // What is said under the dialog's buttons, and whether it is the days' mistake.
  const [said, setSaid] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [tiers, setTiers] = useState<OnSale[]>([]);
  const [chosen, setChosen] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  // Only the answer to the latest ask for the plans fills the choice.
  const askedTiers = useRef(0);

  // Each time it opens for a family: a month, no reason, no mistake, the modal
  // with the days' box focused, and the beta's plans asked for again.
  useEffect(() => {
    if (!granting) return;
    if (days.current) days.current.value = "30";
    if (note.current) note.current.value = "";
    wrong("");
    if (!dialog.current?.open) dialog.current?.showModal();
    days.current?.focus();
    const mine = ++askedTiers.current;
    setTiers([]);
    void showTiers(mine);
  }, [granting]);

  /**
   * The beta's plans that can be granted, the active ones, in their order, with
   * the platform's own default chosen. With none, or a platform that does not
   * say, the choice is hidden and the platform grants its default.
   */
  async function showTiers(mine: number) {
    let all: Tier[] = [];
    try {
      const answer = await get<{ tiers?: unknown } | null>("/api/tiers");
      all = Array.isArray(answer?.tiers) ? answer.tiers : [];
    } catch (failure) {
      if (reason(failure) === "signed_out") return;
    }
    if (mine !== askedTiers.current) return;
    const onSale = all
      .filter((one): one is Tier & { id: string } => one?.active === true && typeof one.id === "string" && TIER_ID.test(one.id))
      .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
      .map((one) => ({ id: one.id, name: typeof one.name === "string" && one.name ? one.name : one.id }));
    setTiers(onSale);
    setChosen(onSale.some(({ id }) => id === DEFAULT_TIER) ? DEFAULT_TIER : (onSale[0]?.id ?? ""));
  }

  /**
   * The days' mistake said under the dialog's buttons and the field marked, or
   * both cleared. The error is in the field's description only while it shows:
   * a description is read out even when hidden.
   */
  function wrong(text: string) {
    setSaid(text);
    setInvalid(Boolean(text));
  }

  /** «Regalar plan» in the dialog: whole days from 1 to 366, then the plan is granted and the dialog closes. */
  async function send(event: FormEvent<HTMLFormElement>) {
    // «Cancelar» closes the dialog by itself (method="dialog").
    if (((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "cancel") return;
    event.preventDefault();
    if (!granting || busy.current) return;
    const typed = days.current?.value.trim() ?? "";
    const count = /^\d{1,3}$/.test(typed) ? Number(typed) : NaN;
    if (!(count >= 1 && count <= MAX_DAYS)) {
      wrong(`Escribe los días, un número entero de 1 a ${MAX_DAYS}.`);
      return days.current?.focus();
    }
    const tierId = tiers.length === 0 ? "" : (tier.current?.value ?? "");
    const { family, done } = granting;
    busy.current = true;
    setSending(true);
    try {
      await post(path(family.id, "grant"), { days: count, note: note.current?.value ?? "", ...(tierId ? { tier_id: tierId } : {}) });
      dialog.current?.close();
      say("");
      await done();
    } catch (failure) {
      if (reason(failure) === "signed_out") return;
      setSaid(statusOf(failure) === 400 ? "El servidor no aceptó este regalo. Revisa los días y el plan." : "No se pudo regalar el plan. Inténtalo otra vez.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <dialog id="grant-dialog" className={styles.dialog} aria-labelledby="grant-title" ref={dialog} onClose={closed}>
      <form id="grant-form" method="dialog" noValidate onSubmit={(event) => void send(event)}>
        <h2 id="grant-title">Regalar plan</h2>
        <p id="grant-family" className={panel.lead}>
          {granting ? `Para ${dialogName(granting.family.name)}.` : ""}
        </p>
        <div className={panel.field}>
          <label htmlFor="grant-days">Días</label>
          <input
            id="grant-days"
            name="days"
            type="text"
            inputMode="numeric"
            maxLength={3}
            required
            autoComplete="off"
            aria-invalid={invalid ? "true" : "false"}
            aria-describedby={invalid ? "grant-days-hint grant-error" : "grant-days-hint"}
            ref={days}
            // A mistake is cleared as soon as it is being fixed, and said again only on «Regalar plan».
            onInput={() => wrong("")}
          />
          <p id="grant-days-hint" className={panel.hint}>
            Un número entero de 1 a 366.
          </p>
        </div>
        <div id="grant-tier-field" className={panel.field} hidden={tiers.length === 0}>
          <label htmlFor="grant-tier">Plan de la beta</label>
          <select id="grant-tier" name="tier" value={chosen} onChange={(event) => setChosen(event.target.value)} ref={tier}>
            {tiers.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className={panel.field}>
          <label htmlFor="grant-note">Por qué (opcional)</label>
          <input id="grant-note" name="note" type="text" maxLength={500} autoComplete="off" placeholder="Pagó con Yape o Plin, beca, equipo…" ref={note} />
        </div>
        <p className={panel.lead}>
          Regalar un plan también acepta a la familia en la beta. En las cifras del piloto, un plan activado después de los primeros 7 días de la
          familia cuenta como pagado, aunque sea un regalo.
        </p>
        <Message id="grant-error" text={said} role="alert" />
        <p className={panel.actions}>
          <button type="submit" id="grant-save" value="grant" className={panel.primary} disabled={sending}>
            Regalar plan
          </button>{" "}
          <button type="submit" value="cancel" formNoValidate className={panel.quiet}>
            Cancelar
          </button>
        </p>
      </form>
    </dialog>
  );
}

/**
 * A table row's «Regalar plan», «Quitar» on a granted plan, and the beta's
 * button: «Aceptar en la beta» to record acceptance, «Quitar de la beta» to
 * clear it. `family` carries its standing and its beta_accepted_at.
 */
export function FamilyButtons({ family, done, grants }: { family: Grantee; done: Done; grants: Grants }) {
  return (
    <td>
      <button type="button" onClick={() => grants.grant(family, done)}>
        Regalar plan
      </button>
      {family.standing?.plan === "granted" && (
        <button type="button" className={panel.quiet} onClick={() => void grants.ungrant(family, done)}>
          Quitar
        </button>
      )}
      {knowsBeta(family) &&
        (family.beta_accepted_at ? (
          <button type="button" className={panel.quiet} onClick={() => void grants.removeBeta(family, done)}>
            Quitar de la beta
          </button>
        ) : (
          <button type="button" onClick={() => void grants.acceptBeta(family, done)}>
            Aceptar en la beta
          </button>
        ))}
    </td>
  );
}
