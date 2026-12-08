// «Planes»: the closed beta's plans, each with its price, its hours a month
// and its sessions a week, made and changed here. The form shows soles and
// hours; the platform keeps cents and minutes (labels.ts converts both ways,
// and is tested). A plan is never deleted: it is turned off.

import { type FormEvent, type InputHTMLAttributes, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { get, post, reason, statusOf } from "../../api.ts";
import { Message, Page, panel } from "../../components/Page/Page.tsx";
import { type TierField, hours, price, readTier, text, tierFields } from "../../labels.ts";
import type { Tier } from "../../platform.ts";
import styles from "./Plans.module.css";

/** Each field of the form, by the name readTier gives a mistake, in the form's order: its id, label, hint and box. */
const FIELDS: { name: TierField; label: string; hint: string; box: InputHTMLAttributes<HTMLInputElement> }[] = [
  { name: "name", label: "Nombre", hint: "Como lo ve la familia, hasta 60 letras.", box: { type: "text", maxLength: 60, required: true } },
  {
    name: "id",
    label: "Código",
    hint: "En minúsculas, con números, «-» o «_», como «basico». No cambia después de crearlo.",
    box: { type: "text", maxLength: 32, required: true, autoCapitalize: "none", autoCorrect: "off", spellCheck: "false" },
  },
  { name: "price", label: "Precio en soles", hint: "Como 49.90. Escribe 0 para un plan gratis.", box: { type: "text", inputMode: "decimal", maxLength: 8, required: true } },
  {
    name: "hours",
    label: "Horas al mes",
    hint: "Como 10 o 7.5, contadas en cualquier periodo de 30 días. Vacío: sin tope de horas.",
    box: { type: "text", inputMode: "decimal", maxLength: 7 },
  },
  { name: "sessions", label: "Sesiones por semana", hint: "Un número entero. Vacío: sin tope de sesiones.", box: { type: "text", inputMode: "numeric", maxLength: 3 } },
  { name: "position", label: "Orden", hint: "Los planes se muestran de menor a mayor.", box: { type: "text", inputMode: "numeric", maxLength: 4, required: true } },
];

const noCap = (value: unknown, shown: (value: unknown) => string) => (value === null || value === undefined ? "Sin tope" : shown(value));

export function Plans() {
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState(false);
  // The plan being changed, or null for a new one; and whether the form shows.
  const [editing, setEditing] = useState<Tier | null>(null);
  const [formShown, setFormShown] = useState(false);
  // The field marked wrong and what is said under the form.
  const [wrong, setWrong] = useState<TierField | "">("");
  const [said, setSaid] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const boxes = {
    name: useRef<HTMLInputElement>(null),
    id: useRef<HTMLInputElement>(null),
    price: useRef<HTMLInputElement>(null),
    hours: useRef<HTMLInputElement>(null),
    sessions: useRef<HTMLInputElement>(null),
    position: useRef<HTMLInputElement>(null),
  } satisfies Record<TierField, RefObject<HTMLInputElement | null>>;
  const active = useRef<HTMLInputElement>(null);
  const newTier = useRef<HTMLButtonElement>(null);

  /**
   * One field marked wrong with its mistake said under the form, or every
   * field cleared. The mistake is in the field's description only while it
   * shows: a description is read out even when hidden.
   */
  function mark(field: TierField | "", words = "") {
    setWrong(field);
    setSaid(words);
  }

  async function load() {
    setRetry(false);
    try {
      const answer = await get<{ tiers?: unknown } | null>("/api/tiers");
      const listed = ((Array.isArray(answer?.tiers) ? answer.tiers : []) as Tier[])
        .filter((tier) => typeof tier?.id === "string")
        .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
      setTiers(listed);
      setLoaded(true);
      setMessage("");
    } catch (error) {
      if (reason(error) === "signed_out") return;
      setRetry(true);
      setMessage("No se pudieron cargar los planes.");
    }
  }

  /** The form for a plan, or for a new one; a plan's code stays as it was made. */
  function openForm(tier: Tier | null = null) {
    const values = tierFields(tier);
    // A new plan goes after the others.
    if (!tier) values.position = String(tiers.reduce((most, { position }) => Math.max(most, Number.isInteger(position) ? (position as number) + 1 : 0), 0));
    for (const { name } of FIELDS) {
      const box = boxes[name].current;
      if (box) box.value = values[name];
    }
    if (active.current) active.current.checked = values.active;
    flushSync(() => {
      setEditing(tier);
      mark("");
      setStatus("");
      setFormShown(true);
    });
    boxes.name.current?.focus();
  }

  function closeForm() {
    setEditing(null);
    setFormShown(false);
    mark("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const typed = Object.fromEntries(FIELDS.map(({ name }) => [name, boxes[name].current?.value]));
    const read = readTier({ ...typed, active: active.current?.checked }, typeof editing?.currency === "string" && editing.currency ? editing.currency : "PEN");
    if (!read.tier) {
      mark(read.field, read.error);
      return boxes[read.field].current?.focus();
    }
    // A new plan with a code that is taken would change that plan instead.
    if (!editing && tiers.some(({ id }) => id === read.tier.id)) {
      mark("id", "Ya hay un plan con ese código. Cámbialo, o edita ese plan en la lista.");
      return boxes.id.current?.focus();
    }
    busy.current = true;
    setSaving(true);
    setStatus("Guardando…");
    try {
      await post(`/api/tiers/${encodeURIComponent(read.tier.id)}/save`, read.tier);
      closeForm();
      setStatus(`Plan «${read.tier.name}» guardado.`);
      await load();
      newTier.current?.focus();
    } catch (error) {
      if (reason(error) === "signed_out") return;
      setStatus("");
      setSaid(statusOf(error) === 400 ? "El servidor no aceptó este plan. Revisa los valores." : "No se pudo guardar el plan. Inténtalo otra vez.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const first = useEffectEvent(() => void load());
  useEffect(() => first(), []);

  return (
    <Page title="Aule · Panel del equipo · Planes" current="/plans">
      <Message text={message} role="alert" />

      <section aria-labelledby="tiers-title">
        <h2 id="tiers-title">Planes</h2>
        <p className={panel.lead}>
          Los planes de la beta cerrada: cuánto cuesta cada uno y cuánto se puede usar. Un plan no se borra: se desactiva y deja de ofrecerse;
          las familias que ya lo tienen lo siguen teniendo.
        </p>
        <p id="status" role="status" hidden={!status}>
          {status}
        </p>
        <p className={panel.actions}>
          <button type="button" id="retry" hidden={!retry} onClick={() => void load()}>
            Volver a cargar
          </button>
        </p>
        <div className={panel.scroll}>
          <table className={panel.facts}>
            <thead>
              <tr>
                <th>Orden</th>
                <th>Plan</th>
                <th>Código</th>
                <th>Precio</th>
                <th>Horas al mes</th>
                <th>Sesiones por semana</th>
                <th>Estado</th>
                <th></th>
              </tr>
            </thead>
            <tbody id="tiers">
              {tiers.map((tier) => (
                <tr key={String(tier.id)}>
                  <td>{text(tier.position ?? "")}</td>
                  <td>{text(tier.name)}</td>
                  <td className={panel.code}>{text(tier.id)}</td>
                  <td>{price(tier.price_cents, tier.currency)}</td>
                  <td>{noCap(tier.minutes_per_month, hours)}</td>
                  <td>{noCap(tier.sessions_per_week, String)}</td>
                  <td>{tier.active === false ? "Inactivo" : "Activo"}</td>
                  <td>
                    {/* Every row's button says «Editar»: its name says which plan. */}
                    <button type="button" aria-label={`Editar ${text(tier.name ?? tier.id)}`} onClick={() => openForm(tier)}>
                      Editar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p id="empty" className={panel.lead} hidden={!loaded || tiers.length > 0}>
          Todavía no hay planes.
        </p>
        <p className={panel.actions}>
          <button type="button" id="new-tier" ref={newTier} onClick={() => openForm()}>
            Nuevo plan
          </button>
        </p>
      </section>

      {/* One plan, new or changed: it is checked before anything is sent. */}
      <section id="tier-section" className={styles.section} hidden={!formShown} aria-labelledby="tier-title">
        <h2 id="tier-title">{editing ? `Editar ${text(editing.name ?? editing.id)}` : "Nuevo plan"}</h2>
        <form
          id="tier-form"
          className={styles.form}
          aria-labelledby="tier-title"
          noValidate
          onSubmit={(event) => void save(event)}
          // A mistake is cleared as soon as it is being fixed, and said again only on «Guardar plan».
          onInput={() => mark("")}
        >
          {FIELDS.map(({ name, label, hint, box }) => (
            <div key={name} className={panel.field}>
              <label htmlFor={`tier-${name}`}>{label}</label>
              <input
                id={`tier-${name}`}
                name={name}
                autoComplete="off"
                {...box}
                readOnly={name === "id" && editing !== null}
                aria-invalid={wrong === name ? "true" : "false"}
                aria-describedby={wrong === name ? `tier-${name}-hint tier-error` : `tier-${name}-hint`}
                ref={boxes[name]}
              />
              <p id={`tier-${name}-hint`} className={panel.hint}>
                {hint}
              </p>
            </div>
          ))}
          <div className={styles.choice}>
            <input id="tier-active" name="active" type="checkbox" ref={active} />
            <label htmlFor="tier-active">Activo: se puede regalar y, si tiene precio, comprar</label>
          </div>
          <Message id="tier-error" text={said} role="alert" />
          <p className={panel.actions}>
            <button type="submit" id="tier-save" className={panel.primary} disabled={saving}>
              Guardar plan
            </button>{" "}
            <button
              type="button"
              id="tier-cancel"
              className={panel.quiet}
              onClick={() => {
                closeForm();
                newTier.current?.focus();
              }}
            >
              Cancelar
            </button>
          </p>
        </form>
      </section>
    </Page>
  );
}
