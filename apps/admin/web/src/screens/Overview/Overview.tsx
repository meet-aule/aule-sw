// «Resumen», the team's overview: how Aule is used and what it costs, how
// many families there are, and the pilot's numbers. The families
// themselves, with their plans, are on «Familias». The console signs the team
// in; the platform decides who is on the team on every call.

import { useEffect, useState } from "react";

import { get, reason } from "../../api.ts";
import { Build, Message, Page, panel } from "../../components/Page/Page.tsx";
import { text } from "../../labels.ts";
import { familiesPath, ui } from "../../language.ts";
import styles from "./Overview.module.css";
import { type Counts, type Weekly, byWeek, bySource, childFigures, outcomeTotals, outOf, share, transferFigures, weekLabel, zoneLabel } from "./pilot.ts";

/** A figure in a box: [its label, its value]. */
type Figure = [string, string | number];

/** One day of the platform's daily answer. */
type Day = {
  day?: unknown;
  email_access?: { issued?: unknown; redeemed?: unknown } | null;
  sessions?: { started?: number | null; students?: unknown } | null;
  cost_usd?: { minutes?: number | null; total?: number | null; per_hour?: number | null } | null;
};
type PaidCosts = {
  median_usd?: unknown;
  p90_usd?: unknown;
  families?: unknown;
  complete_families?: unknown;
  no_sessions?: unknown;
  measured_sessions?: unknown;
  sessions?: unknown;
};
type Daily = { days?: Day[] | null; paid_family_costs_30d?: PaidCosts | null };
/** Which build of the console and of the platform answer. */
type Builds = { admin?: { version?: unknown; commit?: string | null } | null; platform?: { version?: unknown; commit?: string | null } | null };

/** The overview as it is drawn, worked out from the platform's answers before anything is shown. */
type Shown = {
  figures: Figure[];
  days: unknown[][];
  costs: { figures: Figure[]; coverage: string } | null;
};
/** The pilot's section as it is drawn. */
type Pilot = {
  zone: string;
  figures: Figure[];
  outcomes: Figure[];
  transfer: Figure[];
  /** A week's total, in bold, then a line per link when its families came by more than one. */
  weeks: PilotRow[];
  sources: PilotRow[];
  said: string;
};
type PilotRow = { total?: boolean; cells: string[] };

const money = (value: unknown) => (typeof value === "number" ? value.toFixed(2) : "");

function overview(metrics: Daily, familiesTotal: unknown): Shown {
  const days = metrics.days ?? [];
  const total = (pick: (row: Day) => number | null | undefined) => days.reduce((sum, row) => sum + (pick(row) ?? 0), 0);
  const costs = metrics.paid_family_costs_30d;
  const dollars = (value: unknown) => (typeof value === "number" ? `USD ${money(value)}` : "—");
  return {
    figures: [
      [ui.sessionsLabel, total((row) => row.sessions?.started)],
      [ui.measuredMinutes, Math.round(total((row) => row.cost_usd?.minutes))],
      [ui.serviceDollars, money(total((row) => row.cost_usd?.total))],
      [ui.familiesLabel, Number.isInteger(familiesTotal) ? (familiesTotal as number) : "—"],
    ],
    days: days.map((row) => [
      row.day,
      row.email_access?.issued ?? "—",
      row.email_access?.redeemed ?? "—",
      row.sessions?.started ?? 0,
      row.sessions?.students ?? 0,
      row.cost_usd?.minutes ?? "",
      money(row.cost_usd?.total),
      money(row.cost_usd?.per_hour),
    ]),
    costs: costs
      ? {
          figures: [
            [ui.medianFamily, dollars(costs.median_usd)],
            [ui.percentileFamily, dollars(costs.p90_usd)],
          ],
          coverage: costs.families
            ? ui.sampleCoverage(text(costs.complete_families), text(costs.families), text(costs.no_sessions), text(costs.measured_sessions), text(costs.sessions))
            : ui.noPaidFamilies,
        }
      : null,
  };
}

// The pilot: a line per week with its total, and under it a line per link
// when its families came by more than one; then each link over all the weeks.
const NO_LINK = ui.noLink;

function pilotCells(line: Counts, hasProfileCounts: boolean, verified: boolean): string[] {
  return [
    String(line.families),
    hasProfileCounts ? share(line.with_profile, line.families, ui) : "—",
    share(line.started, line.families, ui),
    outOf(line.repeated, line.week1_over, ui),
    outOf(line.week4, line.week4_over, ui),
    ...(verified
      ? [share(line.trial_completed, line.families, ui), share(line.paid, line.families, ui), outOf(line.renewed, line.first_month_over, ui)]
      : [outOf(line.paying, line.week1_over, ui)]),
  ];
}

function pilot(weekly: Weekly): Pilot {
  const cohorts = weekly.cohorts ?? [];
  const hasProfileCounts = cohorts.every((line) => Number.isInteger(line.with_profile));
  const totals = outcomeTotals(cohorts);
  const cells = (line: Counts) => pilotCells(line, hasProfileCounts, totals !== null);
  return {
    zone: zoneLabel(weekly.timezone_offset_minutes, ui),
    // The children back within a week, and how much a child talks in a session.
    figures: childFigures(weekly, ui),
    outcomes: totals
      ? [
          [ui.trialCompleted, outOf(totals.trial_completed, totals.families, ui)],
          [ui.purchased, outOf(totals.paid, totals.families, ui)],
          [ui.renewed, outOf(totals.renewed, totals.first_month_over, ui)],
        ]
      : [],
    transfer: transferFigures(weekly.fraction_transfer, ui),
    weeks: byWeek(cohorts).flatMap((week) => {
      // A week whose families all came the same way names it on its own line.
      const [only, ...others] = week.sources;
      const split = others.length > 0;
      const name = split ? ui.allSources : (only?.source ?? NO_LINK);
      const lines = split ? week.sources : [];
      return [
        { total: true, cells: [weekLabel(week.week, ui), name, ...cells(week.total)] },
        ...lines.map((line) => ({ total: false, cells: ["", line.source ?? NO_LINK, ...cells(line)] })),
      ];
    }),
    sources: bySource(cohorts).map((line) => ({ cells: [line.source ?? NO_LINK, ...cells(line)] })),
    said: cohorts.length ? "" : ui.noWeeklyFamilies,
  };
}

// Which builds answer: the console's and the platform's, as their logs name them.
function buildLine(build: Builds): string {
  const named = (name: string, part: Builds["admin"]) => `${name} ${text(part?.version ?? "?")} (${(part?.commit ?? "?").slice(0, 7)})`;
  return `${named("aule-admin", build.admin)} · ${named("aule-platform", build.platform)}`;
}

/** Figures in their boxes, each its value over its label. */
function Figures({ id, figures }: { id: string; figures: Figure[] }) {
  return (
    <div id={id} className={styles.figures}>
      {figures.map(([label, value]) => (
        <div key={label} className={styles.figure}>
          <strong>{value}</strong>
          {label}
        </div>
      ))}
    </div>
  );
}

function PilotTable({ id, rows, verified }: { id: "weeks" | "sources"; rows: PilotRow[]; verified: boolean }) {
  const weeks = id === "weeks";
  const columns = [
    ...(weeks ? [ui.week] : []),
    ui.source, ui.families, ui.withStudent, ui.started, ui.returned, ui.weekFour,
    ...(verified ? [ui.trialCompleted, ui.purchased, ui.renewed] : [ui.legacyAccess]),
  ];
  return (
    <>
      <h3 id={`${id}-title`}>{weeks ? ui.byWeek : ui.byLink}</h3>
      <div className={panel.scroll} tabIndex={0} role="region" aria-labelledby={`${id}-title`}>
        <table className={styles.pilot}>
          <thead>
            <tr>{columns.map((label) => <th scope="col" key={label}>{label}</th>)}</tr>
          </thead>
          <tbody id={id}>
            {rows.map(({ total, cells }, index) => (
              <tr className={total ? styles.week : undefined} key={index}>
                {cells.map((cell, column) => (
                  <td key={column} className={column === (weeks ? 1 : 0) ? panel.code : undefined}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Overview() {
  const [message, setMessage] = useState("");
  const [build, setBuild] = useState("");
  const [shown, setShown] = useState<Shown | null>(null);
  const [numbers, setNumbers] = useState<Pilot | null>(null);

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        // One family is enough to be told how many there are.
        const [list, metrics] = await Promise.all([get<{ total?: unknown }>("/api/families?limit=1"), get<Daily>("/api/metrics/daily")]);
        const drawn = overview(metrics, list.total);
        if (current) setShown(drawn);
      } catch (error) {
        if (current && reason(error) !== "signed_out") setMessage(ui.overviewError);
        return;
      }
      // The pilot's numbers come on their own: without them the rest still shows.
      get<Weekly>("/api/metrics/weekly").then(
        (weekly) => {
          const drawn = pilot(weekly);
          if (current) setNumbers(drawn);
        },
        (error: unknown) => {
          if (!current || reason(error) === "signed_out") return;
          setNumbers({ zone: ui.peruTime, figures: [], outcomes: [], transfer: [], weeks: [], sources: [], said: ui.pilotError });
        },
      );
      // The panel works without this line: a failure leaves it out.
      get<Builds>("/api/build").then(
        (answer) => {
          const line = buildLine(answer);
          if (current) setBuild(line);
        },
        () => {},
      );
    }
    void load();
    return () => {
      current = false;
    };
  }, []);

  const costs = shown?.costs ?? null;
  const outcomes = numbers?.outcomes ?? [];
  const verified = outcomes.length > 0;
  return (
    <Page title={ui.overviewTitle} current="/" header={<Build text={build} />}>
      <Message text={message} role="alert" />

      <section id="overview" hidden={!shown} aria-labelledby="overview-title">
        <h2 id="overview-title">{ui.lastTwoWeeks}</h2>
        <Figures id="figures" figures={shown?.figures ?? []} />
        <p className={styles.see}>
          <a href={familiesPath}>{ui.seeFamilies}</a>
        </p>
        <div className={panel.scroll}>
          <table>
            <thead>
              <tr>
                <th>{ui.day}</th>
                <th>{ui.codesSent}</th>
                <th>{ui.codesUsed}</th>
                <th>{ui.sessions}</th>
                <th>{ui.students}</th>
                <th>{ui.minutes}</th>
                <th>{ui.cost}</th>
                <th>{ui.hourlyCost}</th>
              </tr>
            </thead>
            <tbody id="days">
              {shown?.days.map((row, index) => (
                <tr key={index}>
                  {row.map((value, column) => (
                    <td key={column}>{text(value)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={panel.lead}>
          {ui.codeHint}
        </p>
      </section>

      <section id="paid-costs" hidden={!costs} aria-labelledby="paid-costs-title">
        <h2 id="paid-costs-title">{ui.paidCost}</h2>
        <p className={panel.lead}>
          {ui.costHint}
        </p>
        <Figures id="paid-cost-figures" figures={costs?.figures ?? []} />
        <p id="paid-cost-coverage" className={panel.lead}>
          {costs?.coverage}
        </p>
      </section>

      <section id="pilot" className={styles.cohorts} hidden={!numbers} aria-labelledby="pilot-title">
        <h2 id="pilot-title">{ui.pilotTitle}</h2>
        <p className={panel.lead}>
          {ui.registrationGroups}<code>?src=</code>{ui.weekStart}{" "}
          <span id="pilot-zone">{numbers?.zone ?? ui.peruTime}</span>{ui.excludeTeam}
        </p>
        <Message id="pilot-message" text={numbers?.said ?? ""} />
        {verified && <Figures id="outcome-figures" figures={outcomes} />}
        <Figures id="pilot-figures" figures={numbers?.figures ?? []} />
        <section id="fraction-transfer" hidden={!numbers?.transfer.length} aria-labelledby="transfer-title">
          <h3 id="transfer-title">{ui.fractionsLater}</h3>
          <p className={panel.lead}>
            {ui.fractionsHint}
          </p>
          <Figures id="transfer-figures" figures={numbers?.transfer ?? []} />
        </section>
        <PilotTable id="weeks" rows={numbers?.weeks ?? []} verified={verified} />
        <PilotTable id="sources" rows={numbers?.sources ?? []} verified={verified} />
        <details className={styles.definitions}>
          <summary>{ui.howCounted}</summary>
          <ul className={panel.notes}>
            <li><b>{ui.withStudent}</b> {ui.withStudentHelp}</li>
            <li><b>{ui.started}</b> {ui.startedHelp}</li>
            <li><b>{ui.returned}</b> {ui.returnedHelp}</li>
            <li><b>{ui.weekFour}</b> {ui.weekFourHelp}</li>
            {verified ? (
              <>
                <li><b>{ui.trialCompleted}</b> {ui.trialHelp}</li>
                <li><b>{ui.purchased}</b> {ui.purchaseHelp}</li>
                <li><b>{ui.renewed}</b> {ui.renewalHelp}</li>
              </>
            ) : (
              <li><b>{ui.legacyAccess}</b> {ui.legacyAccessHelp}</li>
            )}
            <li>{ui.sessionRule}</li>
            <li><b>{ui.returnedChildrenLabel}</b> {ui.returnedChildrenHelp}</li>
            <li><b>{ui.turnsLabel}</b> {ui.turnsHelp}</li>
          </ul>
        </details>
      </section>
    </Page>
  );
}
