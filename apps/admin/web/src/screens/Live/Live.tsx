// «En vivo»: who is in a session now, and the one line that says whether a
// deploy can go. It asks again every 15 seconds while the tab is in view, and
// at once when it comes back into view. A failed or late answer never leaves
// an older «se puede desplegar» standing, and neither does an old one: a line
// older than 20 seconds gives way to «Comprobando…» while the next is asked.

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { dialogName, FAMILY_ID, get, reason } from "../../api.ts";
import { FamilyLink } from "../../components/FamilyLink/FamilyLink.tsx";
import { Message, Page, panel } from "../../components/Page/Page.tsx";
import { NONE, label, text } from "../../labels.ts";
import { labels, ui } from "../../language.ts";
import type { Live as Open, Session } from "../../platform.ts";
import { TeacherCall, type Phase } from "./LiveCall.ts";
import styles from "./Live.module.css";

const { STATUSES, clockSeconds, mode, since, verdict, way } = labels;

const EVERY_MS = 15_000;
// Past this, the line on screen no longer says whether a deploy can go now.
const FRESH_MS = 20_000;

/** A session as its row draws it, with the time since it opened worked out when it was drawn. */
type Row = { session: Session; since: string };

type Invitation = { name: string; offer: string };
type Select = (invitation: Invitation) => void;
function SessionRow({ session, since: opened, select }: Row & { select: Select | null }) {
  const offer = session.teacher_offer;
  const name = dialogName(session.child ?? NONE);
  const state = label(STATUSES, session.status) + (session.overdue ? ui.stalled : "");
  return (
    <tr data-overdue={session.overdue ? "true" : undefined}>
      {/* A family's name links to its page; the team's own tests have no family. */}
      <td>{session.family_id ? <FamilyLink id={session.family_id} name={session.family} /> : session.audience === "operator" ? ui.teamTest : NONE}</td>
      <td>
        {text(session.child ?? NONE)}
        {select && typeof offer === "string" && FAMILY_ID.test(offer) && (
          <button type="button" className={styles.join} aria-label={ui.teacherLead + " · " + name}
            onClick={() => select({ offer, name })}>
            {ui.teacherLead}
          </button>
        )}
      </td>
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
  const current = useRef<TeacherCall | null>(null);
  const [selected, setSelected] = useState<Invitation | null>(null);
  const [phase, setPhase] = useState<Phase>("confirm");
  const [notice, setNotice] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);

  function choose(invitation: Invitation) {
    if (current.current) return;
    setNotice("");
    setSelected(invitation);
    setPhase("confirm");
    const call = new TeacherCall(setPhase, (reason, released) => {
      if (current.current !== call) return;
      current.current = null;
      setSelected(null);
      setNotice(reason);
      refreshButton.current?.focus();
      // A refresh racing the leave can miss the next offer for a full polling
      // interval. Hide the spent offer immediately and read after the leave.
      if (released) {
        setRows(rows => rows.map(row => row.session.teacher_offer === invitation.offer
          ? { ...row, session: { ...row.session, teacher_offer: undefined } } : row));
      }
      void Promise.resolve(released).then(() => {
        if (refreshButton.current && !current.current) void refresh();
      });
    });
    current.current = call;
  }

  useEffect(() => {
    if (selected) title.current?.focus();
  }, [selected]);

  const active = phase === "active" || phase === "muted";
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
      setUpdated(ui.checking);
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
      drawn.current = ui.updated(clockSeconds(new Date()));
      setUpdated(drawn.current);
      shownAt.current = Date.now();
    } catch (error) {
      if (mine !== asked.current) return;
      if (reason(error) === "signed_out") {
        current.current?.stop(ui.teacherLost);
        clearInterval(timer.current);
        return;
      }
      setLineShown(false);
      setUpdated(drawn.current);
      setMessage(ui.liveFailed);
    }
  }
  const ask = useEffectEvent(() => void refresh());

  useEffect(() => {
    // Every 15 seconds and when the tab comes back, while it is in view.
    const again = () => {
      if (document.visibilityState === "visible") ask();
    };
    const end = () => current.current?.stop();
    window.addEventListener("pagehide", end);
    document.addEventListener("visibilitychange", again);
    timer.current = setInterval(again, EVERY_MS);
    ask();
    return () => {
      window.removeEventListener("pagehide", end);
      const call = current.current;
      current.current = null;
      call?.stop();
      asked.current++;
      document.removeEventListener("visibilitychange", again);
      clearInterval(timer.current);
    };
  }, []);

  return (
    <Page title={ui.liveTitle} current="/live">
      <Message text={message} role="alert" />

      <section aria-labelledby="live-title">
        <h2 id="live-title">{ui.live}</h2>
        {/* Whether a deploy can go now: in ink when it can, in red when it cannot (labels.ts verdict). */}
        <p id="verdict" className={styles.verdict} data-safe={line ? String(line.safe) : undefined} role="status" hidden={!lineShown}>
          {line?.text}
        </p>
        <p className={styles.refresh}>
          <span id="updated">{updated}</span>
          <button type="button" id="refresh" ref={refreshButton} onClick={() => void refresh()}>
            {ui.refresh}
          </button>
        </p>
        <p role="status" className={panel.lead} hidden={!notice}>{notice}</p>
        {selected ? (
          <section className={styles.call} aria-labelledby="teacher-title">
            <h3 tabIndex={-1} ref={title} id="teacher-title">
              {active ? ui.teacherActive : ui.teacherLead} · {selected.name}
            </h3>
            <div id="teacher-state" role="status" aria-atomic="true">
              {phase === "confirm" && <p>{ui.teacherConfirm}</p>}
              {phase === "audio" && <p>{ui.teacherAudio}</p>}
              {phase === "waiting" && <p>{ui.teacherWaiting}</p>}
              {active && <p>{phase === "active" ? ui.teacherOn : ui.teacherOff}</p>}
            </div>
            <div id="teacher-controls" className={panel.actions + " " + styles.controls}>
              {!active && (
                <button type="button" className={panel.primary} disabled={phase !== "confirm"}
                  onClick={() => void current.current?.invite(selected.offer)}>
                  {ui.teacherRequest}
                </button>
              )}
              {active && (
                <button type="button" className={panel.primary} aria-describedby="teacher-state" onClick={() => current.current?.toggle()}>
                  {phase === "active" ? ui.teacherMute : ui.teacherUnmute}
                </button>
              )}
              <button type="button" onClick={() => current.current?.stop()}>{active ? ui.teacherReturn : ui.teacherCancel}</button>
            </div>
          </section>
        ) : (
          <>
            <div className={panel.scroll}>
              <table className={panel.facts}>
                <thead>
                  <tr>
                    <th>{ui.family}</th>
                    <th>{ui.student}</th>
                    <th>{ui.since}</th>
                    <th>{ui.status}</th>
                    <th>{ui.mode}</th>
                    <th>{ui.via}</th>
                  </tr>
                </thead>
                <tbody id="sessions" className={styles.sessions}>
                  {rows.map((row, index) => (
                    <SessionRow key={row.session.teacher_offer ?? index} {...row} select={message ? null : choose} />
                  ))}
                </tbody>
              </table>
            </div>
            <p id="more" className={panel.lead} hidden={!more}>
              {ui.tooManySessions}
            </p>
            <ul className={panel.notes}>
              <li>{ui.restartWarning}</li>
              <li>{ui.refreshHint}</li>
            </ul>
          </>
        )}
      </section>
    </Page>
  );
}
