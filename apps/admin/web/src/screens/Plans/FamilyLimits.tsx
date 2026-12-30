// What a family may use besides its plan: the trial's sessions and days, and
// the sessions a family may start in a day. The platform keeps them and
// everything else reads them there (apps/platform/src/family_limits.rs). A box
// left empty is no cap; the days always have a number.

import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { get, post, reason, statusOf } from "../../api.ts";
import { panel } from "../../components/Page/Page.tsx";
import { ui } from "../../language.ts";
import styles from "./Plans.module.css";

const PATH = "/api/settings/family-limits";

type Limits = { trial_sessions: number | null; trial_days: number; sessions_per_day: number | null };
type Field = keyof Limits;

const FIELDS: { name: Field; id: string; label: string; hint: string; optional: boolean }[] = [
  { name: "trial_sessions", id: "trial-sessions", label: ui.trialSessions, hint: ui.trialSessionsHint, optional: true },
  { name: "trial_days", id: "trial-days", label: ui.trialDays, hint: ui.trialDaysHint, optional: false },
  { name: "sessions_per_day", id: "sessions-per-day", label: ui.sessionsPerDay, hint: ui.sessionsPerDayHint, optional: true },
];

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** The limits as the platform answers them; anything else is not shown, so it cannot be saved over them. */
function readLimits(answer: Partial<Record<Field, unknown>> | null): Limits {
  if (!answer || !FIELDS.every(({ name, optional }) => count(answer[name]) || (optional && answer[name] === null))) throw new Error("invalid_limits");
  return answer as Limits;
}

export function FamilyLimits() {
  const [limits, setLimits] = useState<Limits | null>(null);
  const [status, setStatus] = useState("");
  const [wrong, setWrong] = useState<Field | "">("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const box = (id: string) => form.current?.querySelector<HTMLInputElement>(`#${id}`) ?? null;

  async function load() {
    setBusy(true);
    setStatus(ui.loadingSettings);
    try {
      setLimits(readLimits(await get<Limits>(PATH)));
      setStatus("");
    } catch (error) {
      if (reason(error) !== "signed_out") setStatus(ui.limitsFailed);
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const typed: Partial<Record<Field, number | null>> = {};
    for (const { name, id, optional } of FIELDS) {
      const value = box(id)?.value.trim() ?? "";
      const number = /^\d{1,4}$/.test(value) ? Number(value) : 0;
      if (number < 1 && !(optional && value === "")) {
        setWrong(name);
        setStatus(ui.invalidLimit);
        return box(id)?.focus();
      }
      typed[name] = value === "" ? null : number;
    }
    pending.current = true;
    setBusy(true);
    setStatus(ui.saving);
    try {
      setLimits(readLimits(await post<Limits>(`${PATH}/save`, typed)));
      setStatus(ui.limitsSaved);
    } catch (error) {
      if (reason(error) !== "signed_out") setStatus(statusOf(error) === 400 ? ui.limitsRejected : ui.saveUnconfirmed);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const start = useEffectEvent(() => void load());
  useEffect(() => start(), []);

  return (
    <section className={styles.section} aria-labelledby="limits-title">
      <h2 id="limits-title">{ui.familyLimits}</h2>
      <p className={panel.lead}>{ui.familyLimitsIntro}</p>
      {limits ? (
        <form id="limits-form" noValidate ref={form} onSubmit={(event) => void save(event)} onInput={() => { setWrong(""); setStatus(""); }}>
          {FIELDS.map(({ name, id, label, hint, optional }) => (
            <div key={id} className={panel.field}>
              <label htmlFor={id}>{label}</label>
              <input
                id={id}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                required={!optional}
                defaultValue={limits[name] ?? ""}
                aria-invalid={wrong === name ? "true" : "false"}
                aria-describedby={wrong === name ? `${id}-hint limits-status` : `${id}-hint`}
              />
              <p id={`${id}-hint`} className={panel.hint}>{hint}</p>
            </div>
          ))}
          <p className={panel.actions}>
            <button id="save-limits" type="submit" disabled={busy}>{ui.saveChanges}</button>
          </p>
        </form>
      ) : !busy && status ? <button type="button" id="reload-limits" onClick={() => void load()}>{ui.reload}</button> : null}
      <p id="limits-status" role="status" hidden={!status}>{status}</p>
    </section>
  );
}
