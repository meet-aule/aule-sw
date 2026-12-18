import { useLayoutEffect, useState } from "preact/hooks";
import { call } from "../api.ts";
import { STATISTICS_POLICY, type ReportedSex, type StatisticsChoice } from "../contracts/student.ts";
import { useOnShow, useT } from "../hooks.ts";
import { locale } from "../i18n.ts";
import { onHide } from "../screens.ts";
import { editingStudent } from "../students.ts";
import { useFamilyReset } from "../useFamilyReset.ts";

type Props = { onChoose: (choice?: StatisticsChoice) => void } | { studentId: string };

// Mount only for the open editor. An answer never follows the family to a different profile.
export function EditStatistics() {
  const [id, setId] = useState<string>();
  useOnShow("editor", () => setId(editingStudent()?.id));
  useLayoutEffect(() => onHide("editor", () => setId(undefined)), []);
  useFamilyReset(() => setId(undefined));
  return id ? <LearningStatistics key={id} studentId={id} /> : null;
}

// A new child's choice travels with the form, never with the tab's saved draft.
// Existing children have an independent save so an incomplete profile cannot block withdrawal.
export function LearningStatistics(props: Props) {
  const t = useT();
  const editing = "studentId" in props;
  const [saved, setSaved] = useState<ReportedSex | null | undefined>(editing ? undefined : null);
  const [selected, setSelected] = useState<ReportedSex | null>();
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const policy = { policy_version: STATISTICS_POLICY, locale: locale() };

  async function load() {
    if (!editing || busy || saved !== undefined) return;
    setBusy(true);
    setMessage("");
    try {
      const { sex } = await call("api/student/statistics", { student_id: props.studentId });
      if (sex !== null && sex !== "female" && sex !== "male") throw new Error("invalid answer");
      setSaved(sex);
      setSelected(sex ?? undefined);
    } catch {
      setMessage("statistics.failed");
    } finally {
      setBusy(false);
    }
  }

  function choose(sex: ReportedSex | null, grant: boolean) {
    setSelected(sex);
    setAuthorized(grant);
    setMessage("");
    if (!editing) props.onChoose(sex && grant ? { ...policy, granted: true, sex } : undefined);
  }

  async function save(sex: ReportedSex | null) {
    if (!editing || busy || (sex && !authorized)) return;
    setBusy(true);
    setMessage("");
    try {
      const statistics: StatisticsChoice = sex ? { ...policy, granted: true, sex } : { ...policy, granted: false };
      const result = await call("api/student/statistics", { student_id: props.studentId, statistics });
      if (result.granted !== statistics.granted) throw new Error("unconfirmed");
      setSaved(sex);
      choose(sex, false);
      setMessage(sex ? "statistics.saved" : "statistics.removed");
    } catch {
      setMessage("common.save_failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="learning-statistics" onToggle={event => { if (event.currentTarget.open) void load(); }}>
      <summary>{t("statistics.title")} <span className="optional">({t("common.optional")})</span></summary>
      <p>{t("statistics.about")} <a href="https://meetaule.com/legal/privacy" target="_blank" rel="noopener">{t("consent.privacy")}</a></p>
      {saved === undefined ? (
        <button type="button" className="link" disabled={busy} onClick={load}>{t(busy ? "statistics.loading" : "summary.retry")}</button>
      ) : (
        <fieldset className="group" disabled={busy}>
          <legend className="sr-only">{t("statistics.title")}</legend>
          <div className="statistics-options">
            {(["female", "male", null] as const).map(sex => sex || !saved ? (
              <label key={sex ?? "skip"}>
                <input type="radio" name={editing ? "edit-sex" : "new-sex"} value={sex ?? ""} checked={selected === sex}
                  onChange={() => choose(sex, false)} />
                {t(`statistics.${sex ?? "skip"}`)}
              </label>
            ) : null)}
          </div>
          {selected && selected !== saved && (
            <label className="check">
              <input type="checkbox" checked={authorized} onChange={event => choose(selected, event.currentTarget.checked)} />
              <span className="box" aria-hidden="true" />
              <span>{t("statistics.permission")}</span>
            </label>
          )}
          {!editing && selected && <p role="status">{t(authorized ? "statistics.withdraw" : "statistics.unsaved")}</p>}
          {editing && selected && selected !== saved && (
            <button type="button" className="primary" disabled={!authorized} onClick={() => save(selected)}>{t("statistics.save")}</button>
          )}
          {saved && <button type="button" className="link danger" onClick={() => save(null)}>{t("statistics.revoke")}</button>}
        </fieldset>
      )}
      <p role="status" hidden={!message}>{message && t(message)}</p>
    </details>
  );
}
