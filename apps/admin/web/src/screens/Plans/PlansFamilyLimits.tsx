// What a family may use besides its plan: the trial's sessions and days, the
// sessions a family may start in a day, and the free days a card has when the
// team asks for one. The platform keeps them and everything else reads them
// there (apps/platform/src/family_limits.rs). A box left empty is no cap, or
// no card; the trial's days always have a number.

import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { get, post, reason, statusOf } from "../../api.ts";
import { panel } from "../../components/Page/Page.tsx";
import { ui } from "../../language.ts";
import styles from "./Plans.module.css";

const PATH = "/api/settings/family-limits";

/** `card_trial_days` is not there from a platform that has no card trial. */
type Limits = { trial_sessions: number | null; trial_days: number; sessions_per_day: number | null; card_trial_days?: number | null };
type Field = keyof Limits;

// The platform's own bounds: families are written to two days before the charge.
const MIN_CARD_TRIAL_DAYS = 3;
const MAX_CARD_TRIAL_DAYS = 30;

type Box = { name: Field; id: string; label: string; hint: string; optional: boolean; least?: number; most?: number; mistake?: string };
const FIELDS: Box[] = [
  { name: "trial_sessions", id: "trial-sessions", label: ui.trialSessions, hint: ui.trialSessionsHint, optional: true },
  { name: "trial_days", id: "trial-days", label: ui.trialDays, hint: ui.trialDaysHint, optional: false },
  { name: "sessions_per_day", id: "sessions-per-day", label: ui.sessionsPerDay, hint: ui.sessionsPerDayHint, optional: true },
  {
    name: "card_trial_days",
    id: "card-trial-days",
    label: ui.cardTrialDays,
    hint: ui.cardTrialDaysHint(MIN_CARD_TRIAL_DAYS, MAX_CARD_TRIAL_DAYS),
    optional: true,
    least: MIN_CARD_TRIAL_DAYS,
    most: MAX_CARD_TRIAL_DAYS,
    mistake: ui.invalidCardTrialDays(MIN_CARD_TRIAL_DAYS, MAX_CARD_TRIAL_DAYS),
  },
];

const count = (value: unknown, most = Infinity) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= most;

/**
 * The boxes for these limits. A platform from before the card trial leaves its
 * days out: their box is then neither shown nor sent, and the others work as
 * they did, since that platform refuses a limit it does not know.
 */
const boxesOf = (limits: object) => FIELDS.filter(({ name }) => name !== "card_trial_days" || Object.hasOwn(limits, name));

/**
 * The limits as the platform answers them; anything else is not shown, so it
 * cannot be saved over them. Fewer days than a card may be given now are shown.
 */
function readLimits(answer: Partial<Record<Field, unknown>> | null): Limits {
  if (!answer || !boxesOf(answer).every(({ name, optional, most }) => count(answer[name], most) || (optional && answer[name] === null))) throw new Error("invalid_limits");
  return answer as Limits;
}

/** Whether turning the card trial on or off, which changes what every new family gets, is confirmed; true when it stays as it was. */
function cardTrialAgreed(before: number | null | undefined, after: number | null | undefined): boolean {
  if ((before == null) === (after == null)) return true;
  return window.confirm(after == null ? ui.confirmCardTrialOff : ui.confirmCardTrialOn(after));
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
    if (pending.current || !limits) return;
    const typed: Partial<Record<Field, number | null>> = {};
    for (const { name, id, optional, least = 1, most, mistake } of boxesOf(limits)) {
      const value = box(id)?.value.trim() ?? "";
      const number = /^\d{1,4}$/.test(value) ? Number(value) : 0;
      if ((number < least || !count(number, most)) && !(optional && value === "")) {
        setWrong(name);
        setStatus(mistake ?? ui.invalidLimit);
        return box(id)?.focus();
      }
      typed[name] = value === "" ? null : number;
    }
    if (!cardTrialAgreed(limits.card_trial_days, typed.card_trial_days)) return;
    pending.current = true;
    setBusy(true);
    setStatus(ui.saving);
    let sent = false;
    try {
      // Every limit is sent, so a page opened before one was changed elsewhere
      // would undo it, unasked, by saving another.
      const now = readLimits(await get<Limits>(PATH));
      if (FIELDS.some(({ name }) => now[name] !== limits[name])) {
        for (const { name, id } of boxesOf(now)) {
          const shown = box(id);
          if (shown) shown.value = String(now[name] ?? "");
        }
        setLimits(now);
        // This page's own save, when its answer was lost, is what is there now.
        const saved = boxesOf(now).every(({ name }) => now[name] === typed[name]);
        return setStatus(saved ? ui.limitsSaved : ui.limitsChanged);
      }
      sent = true;
      setLimits(readLimits(await post<Limits>(`${PATH}/save`, typed)));
      setStatus(ui.limitsSaved);
    } catch (error) {
      if (reason(error) === "signed_out") return;
      const refused = statusOf(error);
      setStatus(!sent ? ui.limitsUnchecked : refused === 400 ? ui.limitsRejected : refused === 409 ? ui.cardTrialNotReady : ui.saveUnconfirmed);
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
          {boxesOf(limits).map(({ name, id, label, hint, optional }) => (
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
