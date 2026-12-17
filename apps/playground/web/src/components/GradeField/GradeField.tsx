import type { Ref } from "preact";
import { useState } from "preact/hooks";
import { GRADES } from "../../contracts/student.ts";
import { useOnShow, useT } from "../../hooks.ts";

type Props = {
  id: "child-grade" | "student-grade";
  selectRef?: Ref<HTMLSelectElement>;
  onChoose?: (grade: string) => void;
};

/** Both forms check validity after the name, including when the session will start later. */
export function GradeField({ id, selectRef, onChoose }: Props) {
  const t = useT();
  const [missing, setMissing] = useState(false);
  useOnShow(id === "child-grade" ? "p10-name" : "editor", () => setMissing(false));
  return (
    <div className="field">
      <label htmlFor={id} data-i18n="child.grade_label">{t("child.grade_label")}</label>
      <select id={id} required ref={selectRef} aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-error` : undefined}
        onInvalid={() => setMissing(true)}
        onChange={(event) => {
          setMissing(false);
          onChoose?.(event.currentTarget.value);
        }}>
        <option value="" disabled selected data-i18n="child.grade_choose">{t("child.grade_choose")}</option>
        {GRADES.map((code) => <option key={code} value={code} data-i18n={`grade.${code}`}>{t(`grade.${code}`)}</option>)}
      </select>
      <p className="field-error" id={`${id}-error`} role="alert" hidden={!missing} data-i18n="child.grade_error">{t("child.grade_error")}</p>
    </div>
  );
}
