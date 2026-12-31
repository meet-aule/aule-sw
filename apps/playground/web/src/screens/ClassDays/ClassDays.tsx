import { dayName } from "../../class-days.ts";
import { EARLIEST, LATEST, WEEKDAYS } from "../../contracts/class-plan.ts";
import { openPromise, saveDays, switchNotices, toggleDay } from "../../days.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { useStore } from "../../store.ts";
import { classDays } from "./state.ts";

/** The days and the hour a student has class (FIGMA.md D95). */
export function ClassDays() {
  const t = useT();
  const language = useLanguage();
  const { student, plan, days, time, reminders, notify, busy } = useStore(classDays);
  const asChosen = plan !== null && plan.time === time && plan.days.join() === days.join();
  return (
    <form className="frame class-days" noValidate autoComplete="off" onSubmit={(event) => {
      event.preventDefault();
      void saveDays();
    }}>
      <header className="screen-head">
        <button type="button" className="link" data-back="">{t("session.back")}</button>
      </header>
      <div className="screen-body">
        <h2 className="question-title" id="days-title" tabIndex={-1}>{t(student ? "days.title" : "screen.days", { name: student?.name })}</h2>
        <div className="days-week" role="group" aria-labelledby="days-title">
          {WEEKDAYS.map((day) => (
            <button key={day} type="button" aria-label={dayName(day, language)} aria-pressed={days.includes(day)} onClick={() => toggleDay(day)}>
              <span>{t(`days.short_${day}`)}</span>
            </button>
          ))}
        </div>
        <div className="days-rows">
          <label>
            <span>{t("days.hour")}</span>
            <input type="time" id="days-time" min={EARLIEST} max={LATEST} required value={time}
              onInput={(event) => classDays.set({ time: event.currentTarget.value })} />
          </label>
          {reminders !== undefined && <label>
            <span>{t("days.remind")}</span>
            <input type="checkbox" role="switch" id="days-remind" checked={reminders}
              onChange={(event) => classDays.set({ reminders: event.currentTarget.checked })} />
          </label>}
          {notify !== undefined && <label>
            <span>{t("days.notify")}</span>
            <input type="checkbox" role="switch" id="days-notify" checked={notify}
              onChange={(event) => switchNotices(event.currentTarget.checked)} />
          </label>}
        </div>
      </div>
      <div className="days-foot">
        <button type="submit" className="copper-go" id="days-save" disabled={busy || (!days.length && !plan)}>{t("common.save")}</button>
        {/* The days are kept and the student has not signed them. Changed, they are signed after «Guardar». */}
        {asChosen && !plan.signedOn && <button type="button" className="link" id="days-unsigned" disabled={busy} onClick={() => openPromise()}>{t("days.sign")}</button>}
      </div>
    </form>
  );
}
