// «Familias»: every family with its plan and the link it came from, found by
// a guardian's address or the family's name, and filtered by link and by plan
// (the closed beta's waiting list is one), a page at a time. The filters live
// in the page's address, so a reload or Back keeps them; each value read from
// it is checked as the console checks it, and one that is no good is left out.

import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { get, reason } from "../../api.ts";
import { FamilyLink } from "../../components/FamilyLink/FamilyLink.tsx";
import { FamilyButtons, type Grants, useGrants } from "../../components/Grant/Grant.tsx";
import { Message, Page, panel } from "../../components/Page/Page.tsx";
import { BETA_HINT, PLANS, betaText, day, hoursText, planText, text } from "../../labels.ts";
import type { FamilyPage, FamilyRow } from "../../platform.ts";
import styles from "./Families.module.css";

// As many as the console lets a page ask for.
const PAGE = 100;
const MAX_SEARCH = 100;
const SOURCE = /^[a-z][a-z0-9-]{0,23}$/;
// The families waiting to be let into the closed beta, counted apart.
const WAITLIST = "waitlist";

type Filters = { q: string; source: string; status: string };
/** A link the platform counts families for. */
type Source = { source?: unknown; families?: unknown };
type Answer = { families?: unknown; next?: unknown; total?: unknown; sources?: unknown };

const goodSearch = (typed: string) => [...typed].length <= MAX_SEARCH && !/\p{Cc}/u.test(typed);

/** The filters the page's address holds, each kept only when it is one. */
function fromAddress(): Filters {
  const query = new URLSearchParams(location.search);
  const q = (query.get("q") ?? "").trim();
  const source = query.get("source") ?? "";
  const status = query.get("status") ?? "";
  return {
    q: goodSearch(q) ? q : "",
    source: SOURCE.test(source) ? source : "",
    status: Object.hasOwn(PLANS, status) ? status : "",
  };
}

/** A query with the values that are set, written by URLSearchParams. */
function query(values: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) if (value) params.set(name, String(value));
  return params.toString();
}

/** One option per link, the most used first, keeping the chosen one even when no family has it any more. */
function sourceOptions(sources: unknown, wanted: string): [string, string][] {
  const options: [string, string][] = [["", "Todos los enlaces"]];
  for (const { source, families } of (Array.isArray(sources) ? sources : []) as Source[]) {
    if (typeof source === "string" && SOURCE.test(source)) options.push([source, `${source} (${text(families)})`]);
  }
  if (wanted && !options.some(([value]) => value === wanted)) options.push([wanted, wanted]);
  return options;
}

/**
 * A family's row. After «Regalar plan», «Quitar» or a change in the beta, this
 * row alone shows the family as it is now: the other rows, the pages already
 * loaded and the filters stay as they were.
 */
function Row({ family: listed, grants, say }: { family: FamilyRow; grants: Grants; say: (text: string) => void }) {
  const [family, setFamily] = useState(listed);
  const replan = async () => {
    try {
      const now = await get<FamilyPage>(`/api/families/${encodeURIComponent(String(listed.id))}`);
      const shown: FamilyRow = { ...listed, standing: now.standing };
      if (Object.hasOwn(now, "beta_accepted_at")) shown.beta_accepted_at = now.beta_accepted_at;
      setFamily(shown);
    } catch (error) {
      if (reason(error) !== "signed_out") say("No se pudo mostrar el plan nuevo de la familia. Recarga la página.");
    }
  };
  return (
    <tr>
      <td>
        <FamilyLink id={family.id} name={family.name} />
      </td>
      <td className={panel.code}>{text(family.source ?? "")}</td>
      <td>{text(family.emails)}</td>
      <td>{text(family.children)}</td>
      <td>{planText(family.standing)}</td>
      <td>{betaText(family)}</td>
      <td>{hoursText(family.standing)}</td>
      <td>{text(family.sessions_7d)}</td>
      <td>{text(family.sessions_30d)}</td>
      <td>{text(family.minutes_30d)}</td>
      <td>{day(family.last_session)}</td>
      <FamilyButtons family={family} done={replan} grants={grants} />
    </tr>
  );
}

export function Families() {
  const [start] = useState(fromAddress);
  const [message, setMessage] = useState("");
  const [rows, setRows] = useState<{ key: string; family: FamilyRow }[]>([]);
  const [sources, setSources] = useState(() => sourceOptions([], start.source));
  const [source, setSource] = useState(start.source);
  const [status, setStatus] = useState(start.status);
  const [count, setCount] = useState("");
  const [more, setMore] = useState({ shown: false, words: "Más familias" });
  const { grants, dialog } = useGrants(setMessage);
  const search = useRef<HTMLInputElement>(null);
  const sourceBox = useRef<HTMLSelectElement>(null);
  const statusBox = useRef<HTMLSelectElement>(null);
  const next = useRef<string | null>(null);
  const shown = useRef(0);
  // The filters the rows on screen were asked with: «Más familias» goes on
  // with them, whatever has been typed since.
  const current = useRef<Filters>({ q: "", source: "", status: "" });
  // Only the answer to the latest request is drawn; each list drawn names its rows anew.
  const asked = useRef(0);
  const lists = useRef(0);

  const chosen = (): Filters => ({
    q: search.current?.value.trim() ?? "",
    source: sourceBox.current?.value ?? "",
    status: statusBox.current?.value ?? "",
  });

  function countText(total: unknown, status: string): string {
    if (Number.isInteger(total)) {
      const found = total === 1 ? "1 familia" : `${String(total)} familias`;
      return shown.current < (total as number) ? `${found} · se muestran ${shown.current}` : found;
    }
    // With a plan asked for, the platform looks at the families a page at a time.
    const listed = shown.current === 1 ? "1 familia" : `${shown.current} familias`;
    const which = status === WAITLIST ? "en la lista de espera" : "con ese plan";
    return next.current ? `${listed} ${which} hasta ahora` : `${listed} ${which}`;
  }

  /** The first page for the filters chosen, or the next one with `more`. */
  async function load(more = false) {
    const values = more ? current.current : chosen();
    if (!more) {
      const written = query(values);
      history.replaceState(null, "", written ? `/families?${written}` : "/families");
    }
    const mine = ++asked.current;
    try {
      const answer = await get<Answer>(`/api/families?${query({ ...values, limit: PAGE, before: more ? next.current : "" })}`);
      if (mine !== asked.current) return;
      current.current = values;
      const families = (Array.isArray(answer.families) ? answer.families : []) as FamilyRow[];
      const list = more ? lists.current : ++lists.current;
      const from = more ? shown.current : 0;
      const drawn = families.map((family, index) => ({ key: `${list}-${from + index}`, family }));
      setRows((before) => (more ? [...before, ...drawn] : drawn));
      shown.current = from + families.length;
      next.current = typeof answer.next === "string" ? answer.next : null;
      setSources(sourceOptions(answer.sources, values.source));
      setSource(values.source);
      setCount(countText(answer.total, values.status));
      // A search by plan can come back short and still have more to look at.
      setMore({ shown: next.current !== null, words: values.status && families.length < PAGE ? "Seguir buscando" : "Más familias" });
      setMessage("");
    } catch (error) {
      if (mine !== asked.current || reason(error) === "signed_out") return;
      setMessage("No se pudieron cargar las familias. Inténtalo otra vez.");
    }
  }

  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!goodSearch(search.current?.value.trim() ?? "")) return setMessage("La búsqueda tiene hasta 100 letras, en una línea.");
    void load();
  }

  const first = useEffectEvent(() => void load());
  useEffect(() => first(), []);

  return (
    <Page title="Aule · Panel del equipo · Familias" current="/families">
      <Message text={message} role="alert" />

      <section aria-labelledby="families-title">
        <h2 id="families-title">Familias</h2>
        <p className={panel.lead}>{BETA_HINT}</p>
        {/* The filters are kept in the page's address. */}
        <form id="filters" className={panel.filters} role="search" noValidate onSubmit={find}>
          <input
            id="q"
            type="search"
            placeholder="Buscar por correo o nombre"
            aria-label="Buscar por correo o nombre"
            maxLength={100}
            defaultValue={start.q}
            className={styles.search}
            ref={search}
          />
          <select
            id="source"
            aria-label="Enlace"
            className={styles.choice}
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              void load();
            }}
            ref={sourceBox}
          >
            {sources.map(([value, words]) => (
              <option key={value} value={value}>
                {words}
              </option>
            ))}
          </select>
          <select
            id="status"
            aria-label="Plan"
            className={styles.choice}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              void load();
            }}
            ref={statusBox}
          >
            <option value="">Todos los planes</option>
            <option value="trial">Prueba</option>
            <option value="paid">Pagado</option>
            <option value="granted">Regalado</option>
            <option value="none">Sin plan</option>
            <option value="team">Equipo</option>
            <option value="free">Gratis ilimitado</option>
            <option value="waitlist">En espera de la beta</option>
          </select>
          <button type="submit" id="search">
            Buscar
          </button>
        </form>
        <p id="count" className={panel.lead}>
          {count}
        </p>
        <div className={panel.scroll}>
          <table>
            <thead>
              <tr>
                <th>Familia</th>
                <th>Enlace</th>
                <th>Correos</th>
                <th>Alumnos</th>
                <th>Plan</th>
                <th>Beta</th>
                <th>Horas (30 días)</th>
                <th>7 días</th>
                <th>30 días</th>
                <th>Minutos (30 días)</th>
                <th>Última sesión</th>
                <th></th>
              </tr>
            </thead>
            <tbody id="families">
              {rows.map(({ key, family }) => (
                <Row key={key} family={family} grants={grants} say={setMessage} />
              ))}
            </tbody>
          </table>
        </div>
        <p className={panel.more}>
          <button type="button" id="more" hidden={!more.shown} onClick={() => void load(true)}>
            {more.words}
          </button>
        </p>
      </section>
      {dialog}
    </Page>
  );
}
