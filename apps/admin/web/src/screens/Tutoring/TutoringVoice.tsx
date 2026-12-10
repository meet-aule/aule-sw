import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { get, post, reason } from "../../api.ts";
import { cx, panel } from "../../components/Page/Page.tsx";
import styles from "./Tutoring.module.css";

const path = "/api/settings/spanish-tutor-voice";
type Settings = { voice: string; default: string; voices: { id: string; name: string }[] };

export function SpanishVoice() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const pending = useRef(false);

  function show(saved: Settings) {
    if (!Array.isArray(saved.voices) || !saved.voices.some(({ id }) => id === saved.voice)) {
      throw new Error("Unknown saved voice");
    }
    setSettings(saved);
    setChoice(saved.voice);
  }

  async function load() {
    setBusy(true);
    setStatus("Cargando las voces…");
    try {
      show(await get<Settings>(path));
      setStatus("");
    } catch (error) {
      if (reason(error) !== "signed_out") setStatus("No se pudieron cargar las voces.");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || choice === settings.voice || pending.current) return;
    pending.current = true;
    setBusy(true);
    setStatus("Guardando…");
    try {
      show(await post<Settings>(`${path}/save`, { voice: choice }));
      setStatus("Voz guardada para las próximas tutorías.");
    } catch (error) {
      if (reason(error) !== "signed_out") setStatus("No se pudo confirmar el cambio. Vuelve a intentarlo.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const start = useEffectEvent(() => void load());
  useEffect(() => start(), []);

  return (
    <section className={styles.settings} aria-labelledby="voice-title">
      <h2 id="voice-title">Voz del tutor en español</h2>
      <p className={cx(panel.lead, styles.lead)}>Se aplica a las próximas tutorías en español que usen AssemblyAI para hablar.</p>
      {settings ? (
        <form id="voice-form" onSubmit={save}>
          <label htmlFor="spanish-voice">Voz</label>
          <select id="spanish-voice" value={choice} disabled={busy} onChange={(e) => { setChoice(e.target.value); setStatus(""); }}>
            {settings.voices.map(({ id, name }) => (
              <option key={id} value={id}>{name}{id === settings.default ? " (predeterminada)" : ""}</option>
            ))}
          </select>
          <div className={panel.actions}>
            <button id="save-voice" type="submit" disabled={busy || choice === settings.voice}>Guardar voz</button>
          </div>
        </form>
      ) : !busy && status ? <button type="button" onClick={() => void load()}>Volver a cargar las voces</button> : null}
      <p id="voice-status" role="status" hidden={!status}>{status}</p>
    </section>
  );
}
