// The team's Spanish voice and the timing for primary school sessions.

import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { get, post, reason, statusOf } from "../../api.ts";
import { Message, Page, cx, panel } from "../../components/Page/Page.tsx";
import { SpanishVoice } from "./TutoringVoice.tsx";
import { ui } from "../../language.ts";
import styles from "./Tutoring.module.css";

const PATH = "/api/settings/primary-pace";

/** The timing as the platform answers it. */
type Policy = { planned_minutes: number; extra_minutes: number; ceiling_minutes: number };
type Pair = { planned_minutes?: unknown; extra_minutes?: unknown };

const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);

function valid(pair: Pair | null | undefined, ceiling: unknown): boolean {
  return (
    whole(pair?.planned_minutes) &&
    pair.planned_minutes >= 1 &&
    whole(pair.extra_minutes) &&
    pair.extra_minutes >= 0 &&
    whole(ceiling) &&
    pair.planned_minutes + pair.extra_minutes <= ceiling
  );
}

export function Tutoring() {
  const [status, setStatus] = useState(ui.loadingSettings);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(false);
  const [formShown, setFormShown] = useState(false);
  const [ceiling, setCeiling] = useState<number | null>(null);
  const [saveDisabled, setSaveDisabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const planned = useRef<HTMLInputElement>(null);
  const extra = useRef<HTMLInputElement>(null);
  // The timing the platform kept, and whether a save is on its way.
  const current = useRef<Policy | null>(null);
  const sending = useRef(false);

  const values = () => ({
    planned_minutes: planned.current?.value.trim() === "" ? NaN : Number(planned.current?.value),
    extra_minutes: extra.current?.value.trim() === "" ? NaN : Number(extra.current?.value),
  });

  function showPolicy(policy: Partial<Policy> | null) {
    if (!policy || !valid(policy, policy.ceiling_minutes)) throw new Error("invalid_policy");
    const kept = policy as Policy;
    current.current = kept;
    setRetry(false);
    if (planned.current) planned.current.value = String(kept.planned_minutes);
    if (extra.current) extra.current.value = String(kept.extra_minutes);
    setCeiling(kept.ceiling_minutes);
    setSaveDisabled(true);
    setFormShown(true);
  }

  function edit() {
    const policy = current.current;
    if (!policy) return;
    const pair = values();
    const allowed = valid(pair, policy.ceiling_minutes);
    setMessage(allowed ? "" : ui.invalidMinutes(policy.ceiling_minutes));
    setStatus("");
    setSaveDisabled(!allowed || (pair.planned_minutes === policy.planned_minutes && pair.extra_minutes === policy.extra_minutes));
  }

  async function load() {
    setRetry(false);
    setStatus(ui.loadingSettings);
    setMessage("");
    try {
      showPolicy(await get<Partial<Policy>>(PATH));
      setStatus("");
    } catch (error) {
      if (reason(error) === "signed_out") return;
      setFormShown(false);
      setRetry(true);
      setStatus("");
      setMessage(ui.settingsFailed);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const policy = current.current;
    if (!policy || sending.current || saveDisabled) return;
    const pair = values();
    if (!valid(pair, policy.ceiling_minutes)) return edit();
    sending.current = true;
    setSaving(true);
    setSaveDisabled(true);
    setMessage("");
    setStatus(ui.saving);
    try {
      showPolicy(await post<Partial<Policy>>(`${PATH}/save`, pair));
      setStatus(ui.settingsSaved);
    } catch (error) {
      if (reason(error) === "signed_out") return;
      setStatus("");
      setMessage(
        statusOf(error) === 400
          ? ui.settingsRefused
          : ui.saveUnconfirmed,
      );
      setRetry(statusOf(error) === 400);
      setSaveDisabled(false);
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  const start = useEffectEvent(() => void load());
  useEffect(() => start(), []);

  return (
    <Page title={ui.tutoringTitle} current="/tutoring">
      <section className={styles.settings} aria-labelledby="pace-title">
        <h2 id="pace-title">{ui.primaryLength}</h2>
        <p className={cx(panel.lead, styles.lead)}>{ui.primaryHint}</p>
        <p id="status" role="status" hidden={!status}>
          {status}
        </p>
        <Message text={message} role="alert" />
        <div className={panel.actions}>
          <button
            id="retry"
            type="button"
            hidden={!retry}
            onClick={() => {
              setFormShown(false);
              void load();
            }}
          >
            {ui.reload}
          </button>
        </div>
        <form id="pace-form" hidden={!formShown} onInput={edit} onSubmit={(event) => void save(event)}>
          <div className={styles.fields}>
            <label htmlFor="planned">
              {ui.plannedDuration}
              <span className={styles.minutes}>
                <input
                  id="planned"
                  type="number"
                  inputMode="numeric"
                  required
                  min="1"
                  max={ceiling ?? undefined}
                  step="1"
                  aria-describedby="ceiling"
                  disabled={saving}
                  ref={planned}
                /> min
              </span>
            </label>
            <label htmlFor="extra">
              {ui.extraMinutes}
              <span className={styles.minutes}>
                <input
                  id="extra"
                  type="number"
                  inputMode="numeric"
                  required
                  min="0"
                  max={ceiling === null ? undefined : ceiling - 1}
                  step="1"
                  aria-describedby="extra-hint ceiling"
                  disabled={saving}
                  ref={extra}
                /> min
              </span>
            </label>
          </div>
          <p className={cx(panel.lead, styles.lead)} id="extra-hint">
            {ui.extraHint}
          </p>
          <p className={cx(panel.lead, styles.lead)} id="ceiling">
            {ceiling === null ? "" : ui.ceiling(ceiling)}
          </p>
          <div className={panel.actions}>
            <button id="save" type="submit" disabled={saveDisabled}>
              {ui.saveChanges}
            </button>
          </div>
        </form>
      </section>
      <SpanishVoice />
    </Page>
  );
}
