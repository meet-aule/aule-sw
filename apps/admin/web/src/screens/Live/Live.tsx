// «En vivo»: who is in a session now, and the one line that says whether a
// deploy can go. It asks again every 15 seconds while the tab is in view, and
// at once when it comes back into view. A failed or late answer never leaves
// an older «se puede desplegar» standing, and neither does an old one: a line
// older than 20 seconds gives way to «Comprobando…» while the next is asked.

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { get, reason } from "../../api.ts";
import { FamilyLink } from "../../components/FamilyLink/FamilyLink.tsx";
import { Message, Page, panel } from "../../components/Page/Page.tsx";
import { NONE, STATUSES, clockSeconds, label, mode, since, text, verdict, way } from "../../labels.ts";
import type { Live as Open, Session } from "../../platform.ts";
import styles from "./Live.module.css";

const EVERY_MS = 15_000;
// Past this, the line on screen no longer says whether a deploy can go now.
const FRESH_MS = 20_000;

/** A session as its row draws it, with the time since it opened worked out when it was drawn. */
type Row = { session: Session; since: string };

function SessionRow({ session, since: opened }: Row) {
  const state = label(STATUSES, session.status) + (session.overdue ? " · ¿colgada?" : "");
  return (
    <tr data-overdue={session.overdue ? "true" : undefined}>
      {/* A family's name links to its page; the team's own tests have no family. */}
      <td>{session.family_id ? <FamilyLink id={session.family_id} name={session.family} /> : session.audience === "operator" ? "prueba del equipo" : NONE}</td>
      <td>{text(session.child ?? NONE)}</td>
      <td>{opened}</td>
      <td>{state}</td>
      <td>{mode(session.engine)}</td>
      <td>{way(session.via)}</td>
    </tr>
  );
}

export function Live() {
  const [message, setMessage] = useState("");
  // The line, and whether it shows: it is hidden, not emptied, while the next is asked.
  const [line, setLine] = useState<{ safe: boolean; text: string } | null>(null);
  const [lineShown, setLineShown] = useState(false);
  const [updated, setUpdated] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [more, setMore] = useState(false);
  // When the line on screen was drawn, and the time it says it was.
  const shownAt = useRef(Number.NEGATIVE_INFINITY);
  const drawn = useRef("");
  // Only the answer to the latest request is drawn: an earlier one that comes late is dropped.
  const asked = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);

  async function refresh() {
    const mine = ++asked.current;
    // Back in view after a while, or after an answer that never came: the old
    // line goes until the new one is drawn.
    if (Date.now() - shownAt.current > FRESH_MS) {
      setLineShown(false);
      setUpdated("Comprobando…");
    }
    try {
      const live = await get<Open>("/api/sessions/open");
      if (mine !== asked.current) return;
      setMessage("");
      const said = verdict(live);
      const now = Date.now();
      const sessions: Session[] = Array.isArray(live.sessions) ? live.sessions : [];
      setLine(said);
      setLineShown(true);
      setRows(sessions.map((session) => ({ session, since: since(session.created_at, now) })));
      setMore(live.more === true);
      drawn.current = `Actualizado a las ${clockSeconds(new Date())}`;
      setUpdated(drawn.current);
      shownAt.current = Date.now();
    } catch (error) {
      if (mine !== asked.current) return;
      if (reason(error) === "signed_out") {
        clearInterval(timer.current);
        return;
      }
      setLineShown(false);
      setUpdated(drawn.current);
      setMessage("No se pudo saber quién está en una sesión. Vuelve a intentarlo con «Actualizar».");
    }
  }
  const ask = useEffectEvent(() => void refresh());

  useEffect(() => {
    // Every 15 seconds and when the tab comes back, while it is in view.
    const again = () => {
      if (document.visibilityState === "visible") ask();
    };
    document.addEventListener("visibilitychange", again);
    timer.current = setInterval(again, EVERY_MS);
    ask();
    return () => {
      document.removeEventListener("visibilitychange", again);
      clearInterval(timer.current);
    };
  }, []);

  return (
    <Page title="Aule · Panel del equipo · En vivo" current="/live">
      <Message text={message} role="alert" />

      <section aria-labelledby="live-title">
        <h2 id="live-title">En vivo</h2>
        {/* Whether a deploy can go now: in ink when it can, in red when it cannot (labels.ts verdict). */}
        <p id="verdict" className={styles.verdict} data-safe={line ? String(line.safe) : undefined} role="status" hidden={!lineShown}>
          {line?.text}
        </p>
        <p className={styles.refresh}>
          <span id="updated">{updated}</span>
          <button type="button" id="refresh" onClick={() => void refresh()}>
            Actualizar
          </button>
        </p>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Familia</th>
                <th>Alumno</th>
                <th>Desde</th>
                <th>Estado</th>
                <th>Modo</th>
                <th>Vía</th>
              </tr>
            </thead>
            <tbody id="sessions" className={styles.sessions}>
              {rows.map((row, index) => (
                <SessionRow key={index} {...row} />
              ))}
            </tbody>
          </table>
        </div>
        <p id="more" className={panel.lead} hidden={!more}>
          Hay más de 100 sesiones abiertas: se muestran las 100 más nuevas.
        </p>
        <ul className={panel.notes}>
          <li>
            Reiniciar el playground o el agente termina las sesiones en curso. Cuentan todas las sesiones abiertas, también las pruebas del
            equipo.
          </li>
          <li>La página se actualiza sola cada 15 segundos mientras está a la vista.</li>
        </ul>
      </section>
    </Page>
  );
}
