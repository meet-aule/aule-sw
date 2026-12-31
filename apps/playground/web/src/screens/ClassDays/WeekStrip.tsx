import { useEffect, useReducer } from "preact/hooks";

import type { Student } from "../../account.ts";
import { FamilyIcon as Icon } from "../../components/FamilyIcon.tsx";
import { nextLine, weekOf, weekWords } from "../../class-days.ts";
import { openDays } from "../../days.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { signatureOf } from "../../signature.ts";
import { Signature } from "./Signature.tsx";

/** The student's week on their card, or the way to choose its days; nothing where the platform keeps none. */
export function WeekStrip({ student }: { student: Student }) {
  const t = useT();
  const language = useLanguage();
  // A page left open overnight comes back on another day.
  const [, look] = useReducer((looks: number) => looks + 1, 0);
  useEffect(() => {
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  const { id, name, classPlan: plan } = student;
  if (plan === undefined) return null;
  if (plan === null) {
    return (
      <button type="button" className="week-choose" aria-label={t("days.choose_for", { name })} onClick={() => openDays(id)}>
        <Icon><path d="M4 6h16v14H4zM4 10h16M8 3v5m8-5v5" /></Icon>
        <span>{t("days.choose")}</span>
      </button>
    );
  }
  const now = new Date();
  const signature = signatureOf(id, plan.signedOn);
  return (
    <button type="button" className="week" aria-label={weekWords(name, plan, now, language)} onClick={() => openDays(id)}>
      <span className="week-days" aria-hidden="true">
        {weekOf(plan, now).map(({ day, mark, today }) => (
          <span key={day} data-mark={mark} data-today={today || undefined}>
            <i>{mark === "done" && <svg viewBox="0 0 24 24"><path d="M5 13l5 5L19 7" /></svg>}</i>
            {t(`days.short_${day}`)}
          </span>
        ))}
      </span>
      <span className="week-next">
        {nextLine(plan, now, language)}
        {signature && <Signature of={signature} name={name} />}
      </span>
    </button>
  );
}
