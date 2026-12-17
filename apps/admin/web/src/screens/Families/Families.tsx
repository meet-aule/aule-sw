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
import { english, labels, ui } from "../../language.ts";
import { text } from "../../labels.ts";
import type { FamilyPage, FamilyRow } from "../../platform.ts";
import styles from "./Families.module.css";

const { BETA_HINT, PLANS, betaText, day, hoursText, planText } = labels;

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
  const options: [string, string][] = [["", ui.allSources]];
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
      if (reason(error) !== "signed_out") say(ui.planUpdateFailed);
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
  const [filters, setFilters] = useState(() => query(start));
  const [message, setMessage] = useState("");
  const [rows, setRows] = useState<{ key: string; family: FamilyRow }[]>([]);
  const [sources, setSources] = useState(() => sourceOptions([], start.source));
  const [source, setSource] = useState(start.source);
  const [status, setStatus] = useState(start.status);
  const [count, setCount] = useState("");
  const [more, setMore] = useState({ shown: false, words: ui.moreFamilies });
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
    if (typeof total === "number" && Number.isInteger(total)) {
      const found = ui.familyCount(total);
      return shown.current < total ? ui.showing(found, shown.current) : found;
    }
    // With a plan asked for, the platform looks at the families a page at a time.
    const listed = ui.familyCount(shown.current);
    const which = status === WAITLIST ? ui.waitlisted : ui.withPlan;
    return next.current ? ui.matched(listed, which) : `${listed} ${which}`;
  }

  /** The first page for the filters chosen, or the next one with `more`. */
  async function load(more = false) {
    const values = more ? current.current : chosen();
    if (!more) {
      setFilters(query(values));
      const written = query({ ...values, lang: english ? "en" : "" });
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
      setMore({ shown: next.current !== null, words: values.status && families.length < PAGE ? ui.keepSearching : ui.moreFamilies });
      setMessage("");
    } catch (error) {
      if (mine !== asked.current || reason(error) === "signed_out") return;
      setMessage(ui.familiesFailed);
    }
  }

  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!goodSearch(search.current?.value.trim() ?? "")) return setMessage(ui.invalidSearch);
    void load();
  }

  const first = useEffectEvent(() => void load());
  useEffect(() => first(), []);

  return (
    <Page title={ui.familiesTitle} current="/families" languageParams={filters}>
      <Message text={message} role="alert" />

      <section aria-labelledby="families-title">
        <h2 id="families-title">{ui.families}</h2>
        <p className={panel.lead}>{BETA_HINT}</p>
        {/* The filters are kept in the page's address. */}
        <form id="filters" className={panel.filters} role="search" noValidate onSubmit={find}>
          <input
            id="q"
            type="search"
            placeholder={ui.searchHelp}
            aria-label={ui.searchHelp}
            maxLength={100}
            defaultValue={start.q}
            className={styles.search}
            ref={search}
          />
          <select
            id="source"
            aria-label={ui.source}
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
            aria-label={ui.plan}
            className={styles.choice}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              void load();
            }}
            ref={statusBox}
          >
            <option value="">{ui.allPlans}</option>
            <option value="trial">{ui.trial}</option>
            <option value="paid">{ui.paid}</option>
            <option value="granted">{ui.granted}</option>
            <option value="none">{ui.noPlan}</option>
            <option value="team">{ui.team}</option>
            <option value="free">{ui.freeUnlimited}</option>
            <option value="waitlist">{ui.waitingBeta}</option>
          </select>
          <button type="submit" id="search">
            {ui.search}
          </button>
        </form>
        <p id="count" className={panel.lead}>
          {count}
        </p>
        <div className={panel.scroll}>
          <table>
            <thead>
              <tr>
                <th>{ui.family}</th>
                <th>{ui.source}</th>
                <th>{ui.emails}</th>
                <th>{ui.students}</th>
                <th>{ui.plan}</th>
                <th>{ui.beta}</th>
                <th>{ui.hours30}</th>
                <th>{ui.days7}</th>
                <th>{ui.days30}</th>
                <th>{ui.minutes30}</th>
                <th>{ui.lastSession}</th>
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
