// «Resumen», the team's overview: how Aule is used and what it costs, how
// many families there are, and the pilot's four numbers. The families
// themselves, with their plans, are on «Familias». The console signs the team
// in; the platform decides who is on the team on every call.

import { useEffect, useState } from "react";

import { get, reason } from "../../api.ts";
import { Build, Message, Page, panel } from "../../components/Page/Page.tsx";
import { text } from "../../labels.ts";
import styles from "./Overview.module.css";
import { type Counts, type Weekly, byWeek, bySource, childFigures, outOf, share, transferFigures, weekLabel, zoneLabel } from "./pilot.ts";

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
  transfer: Figure[];
  /** A week's total, in bold, then a line per link when its families came by more than one. */
  weeks: { total: boolean; cells: string[] }[];
  sources: string[][];
  said: string;
};

const money = (value: unknown) => (typeof value === "number" ? value.toFixed(2) : "");

function overview(metrics: Daily, familiesTotal: unknown): Shown {
  const days = metrics.days ?? [];
  const total = (pick: (row: Day) => number | null | undefined) => days.reduce((sum, row) => sum + (pick(row) ?? 0), 0);
  const costs = metrics.paid_family_costs_30d;
  const dollars = (value: unknown) => (typeof value === "number" ? `USD ${money(value)}` : "—");
  return {
    figures: [
      ["sesiones", total((row) => row.sessions?.started)],
      ["minutos medidos", Math.round(total((row) => row.cost_usd?.minutes))],
      ["USD en servicios", money(total((row) => row.cost_usd?.total))],
      ["familias", Number.isInteger(familiesTotal) ? (familiesTotal as number) : "—"],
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
            ["mediana por familia", dollars(costs.median_usd)],
            ["percentil 90 por familia", dollars(costs.p90_usd)],
          ],
          coverage: costs.families
            ? `La muestra incluye ${text(costs.complete_families)} de ${text(costs.families)} familias (${text(costs.no_sessions)} sin sesiones). Se registró el uso de ${text(costs.measured_sessions)} de ${text(costs.sessions)} sesiones.`
            : "Aún no hay familias con un pago de tutoría confirmado en este período.",
        }
      : null,
  };
}

// The pilot: a line per week with its total, and under it a line per link
// when its families came by more than one; then each link over all the weeks.
const NO_LINK = "sin enlace";

function pilotCells(line: Counts, hasProfileCounts: boolean): string[] {
  return [
    String(line.families),
    hasProfileCounts ? share(line.with_profile, line.families) : "—",
    share(line.started, line.families),
    outOf(line.repeated, line.week1_over),
    outOf(line.week4, line.week4_over),
    outOf(line.paying, line.week1_over),
  ];
}

function pilot(weekly: Weekly): Pilot {
  const cohorts = weekly.cohorts ?? [];
  const hasProfileCounts = cohorts.every((line) => Number.isInteger(line.with_profile));
  return {
    zone: zoneLabel(weekly.timezone_offset_minutes),
    // The children back within a week, and how much a child talks in a session.
    figures: childFigures(weekly),
    transfer: transferFigures(weekly.fraction_transfer),
    weeks: byWeek(cohorts).flatMap((week) => {
      // A week whose families all came the same way names it on its own line.
      const [only, ...others] = week.sources;
      const split = others.length > 0;
      const name = split ? "todos" : only ? (only.source ?? NO_LINK) : NO_LINK;
      const lines = split ? week.sources : [];
      return [
        { total: true, cells: [weekLabel(week.week), name, ...pilotCells(week.total, hasProfileCounts)] },
        ...lines.map((line) => ({ total: false, cells: ["", line.source ?? NO_LINK, ...pilotCells(line, hasProfileCounts)] })),
      ];
    }),
    sources: bySource(cohorts).map((line) => [line.source ?? NO_LINK, ...pilotCells(line, hasProfileCounts)]),
    said: cohorts.length ? "" : "Todavía no hay familias en estas semanas.",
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

/** A row of the pilot's tables: its link's code whole on one line. */
function PilotRow({ cells, total, link }: { cells: string[]; total?: boolean; link: number }) {
  return (
    <tr className={total ? styles.week : undefined}>
      {cells.map((cell, index) => (
        <td key={index} className={index === link ? panel.code : undefined}>
          {cell}
        </td>
      ))}
    </tr>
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
        if (current && reason(error) !== "signed_out") setMessage("No se pudo cargar el panel. Recarga la página.");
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
          setNumbers({ zone: "en hora de Perú", figures: [], transfer: [], weeks: [], sources: [], said: "No se pudieron cargar las cifras del piloto. Recarga la página." });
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
  return (
    <Page title="Aule · Panel del equipo" current="/" header={<Build text={build} />}>
      <Message text={message} role="alert" />

      <section id="overview" hidden={!shown} aria-labelledby="overview-title">
        <h2 id="overview-title">Últimos 14 días</h2>
        <Figures id="figures" figures={shown?.figures ?? []} />
        <p className={styles.see}>
          <a href="/families">Ver las familias</a>
        </p>
        <div className={panel.scroll}>
          <table>
            <thead>
              <tr>
                <th>Día</th>
                <th>Códigos enviados</th>
                <th>Accesos con código</th>
                <th>Sesiones</th>
                <th>Alumnos</th>
                <th>Minutos</th>
                <th>Costo (USD)</th>
                <th>Costo por hora</th>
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
          Cada reenvío aceptado por el servicio de correo cuenta como otro código. Cada acceso cuenta una verificación exitosa el día en que
          ocurrió. Se excluyen las cuentas del equipo. Un guion indica que no hay actividad de acceso registrada para ese día.
        </p>
      </section>

      <section id="paid-costs" hidden={!costs} aria-labelledby="paid-costs-title">
        <h2 id="paid-costs-title">Costo estimado por familia con plan pagado · últimos 30 días</h2>
        <p className={panel.lead}>
          USD a precios de lista por tutor, transcripción, voz y uso registrado del supervisor. Cuenta las tutorías iniciadas durante el período
          pagado. Cada familia con medición completa pesa igual.
        </p>
        <Figures id="paid-cost-figures" figures={costs?.figures ?? []} />
        <p id="paid-cost-coverage" className={panel.lead}>
          {costs?.coverage}
        </p>
      </section>

      {/* The pilot's four numbers per week of sign-up and per link (pilot.ts). */}
      <section id="pilot" hidden={!numbers} aria-labelledby="pilot-title">
        <h2 id="pilot-title">Piloto: las cuatro cifras</h2>
        <p className={panel.lead}>
          Las familias por semana de registro y por el enlace con el que llegaron (<code>?src=</code>). Las semanas van de lunes a domingo,{" "}
          <span id="pilot-zone">{numbers?.zone ?? "en hora de Perú"}</span>. No cuentan las familias del equipo.
        </p>
        <Message id="pilot-message" text={numbers?.said ?? ""} />
        {/* Two figures about the children of the weeks shown (pilot.ts childFigures). */}
        <Figures id="pilot-figures" figures={numbers?.figures ?? []} />
        <section id="fraction-transfer" hidden={!numbers?.transfer.length} aria-labelledby="transfer-title">
          <h3 id="transfer-title">Fracciones una semana después</h3>
          <p className={panel.lead}>
            Desde el primer ejercicio calificado de cada alumno, buscamos entre los días 6 y 8 otro ejercicio de la misma habilidad en una sesión
            posterior. Tomamos su primera respuesta abierta a un ejercicio sin intentos previos registrados. La ventana se cierra al cumplirse 9
            días.
          </p>
          <Figures id="transfer-figures" figures={numbers?.transfer ?? []} />
        </section>
        <div className={panel.scroll}>
          <table className={styles.pilot}>
            <thead>
              <tr>
                <th>Semana</th>
                <th>Enlace</th>
                <th>Familias</th>
                <th>Con alumno</th>
                <th>Empezaron</th>
                <th>Volvieron</th>
                <th>Activas en la 4.ª semana</th>
                <th>Pagan</th>
              </tr>
            </thead>
            <tbody id="weeks">
              {numbers?.weeks.map((row, index) => (
                <PilotRow key={index} cells={row.cells} total={row.total} link={1} />
              ))}
            </tbody>
          </table>
        </div>
        <h3>Por enlace</h3>
        <div className={panel.scroll}>
          <table className={styles.pilot}>
            <thead>
              <tr>
                <th>Enlace</th>
                <th>Familias</th>
                <th>Con alumno</th>
                <th>Empezaron</th>
                <th>Volvieron</th>
                <th>Activas en la 4.ª semana</th>
                <th>Pagan</th>
              </tr>
            </thead>
            <tbody id="sources">
              {numbers?.sources.map((cells, index) => (
                <PilotRow key={index} cells={cells} link={0} />
              ))}
            </tbody>
          </table>
        </div>
        <ul className={panel.notes}>
          <li>
            <b>Con alumno:</b> familias que tienen al menos un perfil de alumno.
          </li>
          <li>
            <b>Empezaron:</b> tuvieron una sesión de 10 minutos o más, de todas las familias de la fila.
          </li>
          <li>
            <b>Volvieron:</b> 3 sesiones o más en los 7 días desde su primera sesión, de las familias que ya terminaron esos 7 días.
          </li>
          <li>
            <b>Activas en la 4.ª semana:</b> con una sesión entre los días 21 y 27 desde su primera sesión, de las familias que ya terminaron esa
            semana.
          </li>
          <li>
            <b>Pagan:</b> de las familias que ya terminaron esos 7 días. Todavía no se puede pagar en la app: por ahora cuenta las familias a las
            que el equipo les activó el plan («Regalar plan») después de esos 7 días, también si fue un regalo. Un plan activado en esos 7 días, o
            quitado antes de un día, no cuenta.
          </li>
          <li>
            Una sesión cuenta como para el plan: cuando el tutor la empieza, salvo que termine antes de dos minutos. «—»: ninguna familia de la
            fila ha llegado tan lejos todavía.
          </li>
          <li>
            <b>Niños que volvieron en 7 días:</b> con una segunda sesión en los 7 días desde su primera, de los niños cuya primera sesión fue en
            estas semanas y hace 7 días o más; «hasta hoy» cuenta a todos, también a los que aún están en esos 7 días.
          </li>
          <li>
            <b>Turnos del niño por minuto:</b> la mediana, sesión por sesión, de los turnos del niño entre los minutos de la sesión (con sus
            pausas), en las sesiones de estas semanas que cuentan y cuya duración se conoce. Solo cifras: ni palabras ni nombres.
          </li>
        </ul>
      </section>
    </Page>
  );
}
