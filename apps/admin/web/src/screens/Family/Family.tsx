// A family's page: its adults, its children with what each kind of consent
// says now, its plan with the trial, the month's hours and every plan it has
// had, its place in the closed beta, the provider that recognizes its speech,
// its sessions and the notices it was sent. Never what was said: the platform
// does not send it. The family is the one in the page's address, checked to
// be a family's id before anything is asked.

import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { FAMILY_ID, get, post, reason, statusOf } from "../../api.ts";
import { type Grantee, knowsBeta, useGrants } from "../../components/Grant/Grant.tsx";
import { Message, Page, panel } from "../../components/Page/Page.tsx";
import {
  BETA_HINT,
  CONSENTS,
  HEARINGS,
  LANGUAGES,
  NONE,
  NOTICES,
  PLANS,
  age,
  betaText,
  consentText,
  day,
  dayTime,
  dayYear,
  ending,
  grantedBy,
  hoursText,
  label,
  length,
  mode,
  noticesBy,
  planDays,
  planText,
  serverHearing,
  text,
  trialText,
  way,
} from "../../labels.ts";
import type { FamilyPage, Hearing, Notice, Session } from "../../platform.ts";
import styles from "./Family.module.css";

const PAGE = 20;

/**
 * The provider's choices as the page draws them: the one in force, and each
 * [what it sends, its words]. `drawn` counts each time the platform says them:
 * the choices are drawn anew then, and what was marked and not saved goes.
 */
type Choices = { chosen: string; options: [string, string][]; drawn: number };

/** The family's page as it is drawn, worked out from the platform's answer before anything is shown. */
type Shown = {
  name: string;
  facts: string;
  guardians: string[][];
  children: string[][];
  plan: string;
  trial: string;
  granted: boolean;
  hours: string;
  beta: string;
  knowsBeta: boolean;
  accepted: boolean;
  plans: string[][];
  sessions: string;
};

function shown(family: FamilyPage): Shown {
  const facts = [family.source ? `Enlace: ${text(family.source)}` : "Sin enlace", `Se registró el ${dayYear(family.created_at)}`];
  const sessions = family.sessions ?? {};
  const started = sessions.started === 1 ? "1 sesión empezada" : `${sessions.started ?? 0} sesiones empezadas`;
  const last = sessions.last_started_at ? `; la última el ${dayTime(sessions.last_started_at)}` : "";
  const open = (sessions.open ?? 0) > 0 ? `; ${sessions.open} abierta${sessions.open === 1 ? "" : "s"} ahora` : "";
  return {
    name: text(family.name),
    facts: facts.join(" · "),
    guardians: (family.guardians ?? []).map((guardian) => [
      text(guardian.name),
      text(guardian.email),
      label(LANGUAGES, guardian.language),
      noticesBy(guardian),
      day(guardian.created_at),
    ]),
    children: (family.children ?? []).map((child) => [
      text(child.nickname),
      age(child.age),
      text(child.grade ?? NONE),
      ...Object.keys(CONSENTS).map((purpose) => consentText(child.consent?.[purpose])),
      day(child.created_at),
    ]),
    plan: planText(family.standing),
    trial: trialText(family.trial),
    granted: family.standing?.plan === "granted",
    hours: hoursText(family.standing),
    beta: betaText(family),
    knowsBeta: knowsBeta(family),
    accepted: Boolean(family.beta_accepted_at),
    plans: (family.plans ?? []).map((plan) => [
      label(PLANS, plan.plan),
      day(plan.starts_at),
      day(plan.ends_at),
      planDays(plan),
      text(plan.note ?? NONE),
      grantedBy(plan),
    ]),
    sessions: `${started}${last}${open}.`,
  };
}

/**
 * The provider that recognizes the family's speech: the server's own first,
 * then each one the platform says a family can be given, with the one in
 * force marked. Null from a platform that says nothing of it.
 */
function choices(hearing: Hearing | null | undefined): Omit<Choices, "drawn"> | null {
  if (!Array.isArray(hearing?.choices)) return null;
  const names = (hearing.choices as unknown[]).filter((name): name is string => typeof name === "string" && Boolean(name));
  return {
    chosen: typeof hearing.choice === "string" ? hearing.choice : "",
    options: [["", serverHearing(hearing.default)], ...names.map((name): [string, string] => [name, label(HEARINGS, name)])],
  };
}

/** A table body's rows, each as its cells' text. */
function Rows({ id, rows }: { id: string; rows: string[][] }) {
  return (
    <tbody id={id}>
      {rows.map((cells, index) => (
        <tr key={index}>
          {cells.map((cell, column) => (
            <td key={column}>{cell}</td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

/** A list a page at a time: its rows drawn by `draw`, and its «Más» button while there are more. */
function usePaged<T>(path: string, list: string, draw: (item: T) => string[], say: (text: string) => void) {
  const [rows, setRows] = useState<string[][]>([]);
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState(false);
  const next = useRef<string | null>(null);
  const busy = useRef(false);
  async function load(first = false) {
    if (busy.current) return;
    busy.current = true;
    setAsking(true);
    try {
      const params = new URLSearchParams({ limit: String(PAGE) });
      if (!first && next.current) params.set("before", next.current);
      const answer = await get<Record<string, unknown>>(`${path}?${params}`);
      const items = answer[list];
      const drawn = Array.isArray(items) ? (items as T[]).map(draw) : [];
      setRows((before) => (first ? drawn : [...before, ...drawn]));
      next.current = typeof answer.next === "string" ? answer.next : null;
      setMore(next.current !== null);
    } catch (error) {
      if (reason(error) !== "signed_out") say("No se pudo cargar todo. Recarga la página.");
    } finally {
      busy.current = false;
      setAsking(false);
    }
  }
  return { rows, more, asking, load };
}

export function Family() {
  const [id] = useState(() => new URLSearchParams(location.search).get("id") ?? "");
  const known = FAMILY_ID.test(id);
  const [message, setMessage] = useState(known ? "" : "Esa familia no existe.");
  const [page, setPage] = useState<Shown | null>(null);
  // The family as the grant's buttons need it, once it is known to exist.
  const family = useRef<Grantee | null>(null);
  const { grants, dialog } = useGrants(setMessage);
  // The provider's choices, and whether the platform says them.
  const [hearing, setHearing] = useState<Choices | null>(null);
  const [hearingShown, setHearingShown] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [hearingError, setHearingError] = useState("");
  const [hearingDone, setHearingDone] = useState("");

  const sessions = usePaged<Session>(`/api/families/${id}/sessions`, "sessions", (session) => [
    dayTime(session.created_at),
    text(session.child),
    length(session.seconds),
    ending(session),
    mode(session.engine),
    way(session.via),
    // The provider its agent said heard it, at the session's end: none before.
    label(HEARINGS, session.hearing),
  ], setMessage);
  const notices = usePaged<Notice>(`/api/families/${id}/notices`, "notices", (notice) => [
    dayTime(notice.created_at),
    label(NOTICES, notice.kind),
    text(notice.child ?? NONE),
    dayTime(notice.read_at),
    dayTime(notice.emailed_at),
    dayTime(notice.pushed_at),
  ], setMessage);

  /** The provider's choices drawn, or the block hidden with a platform that says nothing of it. */
  function showHearing(said: Hearing | null | undefined) {
    const drawn = choices(said);
    setHearingShown(drawn !== null);
    if (!drawn) return;
    setHearing((before) => ({ ...drawn, drawn: (before?.drawn ?? 0) + 1 }));
  }

  /** The family's page, drawn; false when there is none to draw. */
  async function load(): Promise<boolean> {
    try {
      const answer = await get<FamilyPage>(`/api/families/${id}`);
      setPage(shown(answer));
      showHearing(answer.hearing);
      family.current = { id, name: answer.name };
      return true;
    } catch (error) {
      if (reason(error) === "not_found") setMessage("Esa familia ya no existe.");
      else if (reason(error) !== "signed_out") setMessage("No se pudo cargar la familia. Recarga la página.");
      return false;
    }
  }

  /** «Guardar cambios»: the marked provider goes to this family, and the page shows what the platform kept. */
  async function saveHearing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const marked = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input[name="hearing"]')].find((input) => input.checked);
    if (busy.current || !marked) return;
    busy.current = true;
    setSaving(true);
    setHearingDone("");
    setHearingError("");
    try {
      showHearing(await post<Hearing>(`/api/families/${id}/hearing`, { hearing: marked.value || null }));
      setHearingDone("Guardado. Vale desde la próxima sesión de esta familia.");
    } catch (error) {
      if (reason(error) !== "signed_out") {
        const refused = statusOf(error) === 400;
        setHearingError(refused ? "El servidor no acepta ese proveedor. Recarga la página." : "No se pudo guardar el reconocimiento de voz. Inténtalo otra vez.");
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  // Granting and ending a plan, and letting the family into the beta or out
  // of it, work here as on «Familias»; the page then shows the family as it is.
  const done = () => load();
  const act = (what: (family: Grantee) => unknown) => () => {
    if (family.current) void what(family.current);
  };

  const first = useEffectEvent(async () => {
    if (!known) return;
    if (await load()) void Promise.all([sessions.load(true), notices.load(true)]);
  });
  useEffect(() => void first(), []);

  return (
    <Page title="Aule · Panel del equipo · Familia">
      <p className={styles.back}>
        <a href="/families">← Familias</a>
      </p>
      <Message text={message} role="alert" />

      {/* One family: drawn from the platform's answer, every value as text. */}
      <section id="family" className={styles.family} hidden={!page} aria-labelledby="family-name">
        <h2 id="family-name">{page?.name}</h2>
        <p id="family-facts" className={panel.lead}>
          {page?.facts}
        </p>

        <h3>Adultos</h3>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Correo</th>
                <th>Idioma</th>
                <th>Avisos</th>
                <th>Desde</th>
              </tr>
            </thead>
            <Rows id="guardians" rows={page?.guardians ?? []} />
          </table>
        </div>

        <h3>Alumnos</h3>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Alumno</th>
                <th>Edad</th>
                <th>Grado</th>
                <th>Voz</th>
                <th>Transcripciones</th>
                <th>Memoria</th>
                <th>Desde</th>
              </tr>
            </thead>
            <Rows id="children" rows={page?.children ?? []} />
          </table>
        </div>

        <h3>Plan</h3>
        <p id="plan">{page?.plan}</p>
        <p id="trial" className={panel.lead}>
          {page?.trial}
        </p>
        <p id="hours" className={panel.lead} hidden={!page || page.hours === NONE}>
          {page ? `Horas en los últimos 30 días: ${page.hours}.` : ""}
        </p>
        <p className={panel.actions}>
          <button type="button" id="grant" onClick={act((one) => grants.grant(one, done))}>
            Regalar plan
          </button>{" "}
          <button type="button" id="ungrant" className={panel.quiet} hidden={!page?.granted} onClick={act((one) => grants.ungrant(one, done))}>
            Quitar
          </button>
        </p>

        {/* Its place in the closed beta: hidden with a platform that does not say. */}
        <div id="beta-block" hidden={!page?.knowsBeta}>
          <h3>Beta</h3>
          <p className={panel.lead}>{BETA_HINT}</p>
          <p id="beta">{page?.beta}</p>
          <p className={panel.actions}>
            <button type="button" id="beta-accept" hidden={!page?.knowsBeta || page.accepted} onClick={act((one) => grants.acceptBeta(one, done))}>
              Aceptar en la beta
            </button>{" "}
            <button
              type="button"
              id="beta-remove"
              className={panel.quiet}
              hidden={!page?.knowsBeta || !page.accepted}
              onClick={act((one) => grants.removeBeta(one, done))}
            >
              Quitar de la beta
            </button>
          </p>
        </div>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Plan</th>
                <th>Desde</th>
                <th>Hasta</th>
                <th>Días</th>
                <th>Nota</th>
                <th>Por</th>
              </tr>
            </thead>
            <Rows id="plans" rows={page?.plans ?? []} />
          </table>
        </div>

        {/* Which provider recognizes this family's speech: its choices come from the platform,
            and the block stays hidden with a platform that does not say. */}
        <div id="hearing-block" hidden={!hearingShown}>
          <h3 id="hearing-title">Reconocimiento de voz</h3>
          <form id="hearing-form" className={styles.hearing} aria-labelledby="hearing-title" noValidate onSubmit={(event) => void saveHearing(event)}>
            <fieldset aria-describedby="hearing-hint">
              <legend>Proveedor que reconoce lo que dicen los alumnos de esta familia</legend>
              <div id="hearing-options" key={hearing?.drawn}>
                {hearing?.options.map(([value, words], index) => (
                  <div key={index} className={styles.choice}>
                    <input type="radio" name="hearing" id={`hearing-${index}`} value={value} defaultChecked={value === hearing.chosen} />
                    <label htmlFor={`hearing-${index}`}>{words}</label>
                  </div>
                ))}
              </div>
            </fieldset>
            <p id="hearing-hint" className={panel.lead}>
              La voz de los alumnos de esta familia se envía a ese proveedor para reconocer lo que dicen, desde la próxima sesión. Una sesión ya
              abierta sigue con el que tenía.
            </p>
            <p className={panel.actions}>
              <button type="submit" id="hearing-save" disabled={saving}>
                Guardar cambios
              </button>
            </p>
          </form>
          {/* Said here, by the control, and not at the top of a long page. */}
          <Message id="hearing-error" text={hearingError} role="alert" />
          <Message id="hearing-done" text={hearingDone} role="status" tone="info" />
        </div>

        <h3>Sesiones</h3>
        <p id="sessions-summary" className={panel.lead}>
          {page?.sessions}
        </p>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Alumno</th>
                <th>Duración</th>
                <th>Cómo terminó</th>
                <th>Modo</th>
                <th>Vía</th>
                <th>Reconocimiento</th>
              </tr>
            </thead>
            <Rows id="sessions" rows={sessions.rows} />
          </table>
        </div>
        <p className={panel.more}>
          <button type="button" id="more-sessions" hidden={!sessions.more} disabled={sessions.asking} onClick={() => void sessions.load()}>
            Más sesiones
          </button>
        </p>

        <h3>Avisos</h3>
        <p className={panel.lead}>Lo que se le envió a la familia: el tipo y cuándo, nunca el texto.</p>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Tipo</th>
                <th>Alumno</th>
                <th>Leído</th>
                <th>Por correo</th>
                <th>Al teléfono</th>
              </tr>
            </thead>
            <Rows id="notices" rows={notices.rows} />
          </table>
        </div>
        <p className={panel.more}>
          <button type="button" id="more-notices" hidden={!notices.more} disabled={notices.asking} onClick={() => void notices.load()}>
            Más avisos
          </button>
        </p>
      </section>
      {dialog}
    </Page>
  );
}
