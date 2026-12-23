import { consent } from "../../consent.ts";
import { IMPROVEMENT_POLICY, type StatisticsChoice } from "../../contracts/student.ts";
import { startFirst } from "../../home.ts";
import { language, locale as pageLocale, t } from "../../i18n.ts";
import { current as currentScreen, go, landing, setAccount } from "../../screens.ts";
import { prepareQuestions } from "../../question-voice.ts";
import { GRADES } from "../../steps.ts";
import { call, nameAnswer, say, sessionClosed } from "../../students.ts";

/** Saves the new profile after consent. A response from a form the family left cannot navigate a new visit. */
export async function saveChild(name: string, grade: string, start: boolean, stillCurrent: () => boolean, statistics?: StatisticsChoice) {
  const { permission, keep, improve, locale } = consent.get();
  if (permission !== "accepted" || !GRADES.includes(grade)) return;
  if (start) prepareQuestions();
  say("");
  let made;
  try {
    made = await call("api/student", {
      consent: true,
      ...(statistics?.granted ? { statistics } : {}),
      // Only a yes is sent: a box left alone is no answer, and nothing is kept for it.
      ...(improve ? { improvement: { granted: true, policy_version: IMPROVEMENT_POLICY, locale: locale ?? pageLocale() } } : {}),
      // The language the guardian read it in, recorded with their answers.
      ...(locale ? { consent_locale: locale } : {}),
      name,
      grade,
      // Sessions in the language the family is using the page in; Settings changes it later.
      language: language(),
      interests: [],
      tone: "calido",
      note: "",
      // What is kept, as p04-keep answered it. Never asked, nothing is sent: no answer is no (D5).
      ...(keep === null ? {} : { remembers: keep, keeps_transcripts: keep }),
    });
  } catch (error) {
    if (!stillCurrent()) return;
    const reason = error instanceof Error ? error.message : "";
    if (reason === "not_signed_in") {
      const account = await call("api/account").catch(() => ({ signed_in: false }));
      if (!stillCurrent()) return;
      setAccount(account);
      return go(landing(), { replace: true, fresh: true, message: sessionClosed() });
    }
    if (currentScreen() === "p10-name") say(nameAnswer(reason));
    return;
  }
  if (!stillCurrent()) return;
  // The child is made: the draft starts again, and the tab keeps nothing of it.
  consent.set(consent.initial);
  // The family's students as the server has them now, for the home and the session.
  const account = await call("api/account").catch(() => null);
  if (!stillCurrent()) return;
  if (account?.signed_in) setAccount(account);
  if (currentScreen() !== "p10-name") return;
  // The steps that made the child are over: Back does not make it again. With a
  // session left, «Empezar su primera sesión» goes on to the family's questions and
  // then straight to the child's first session (FIGMA.md D72).
  if (start) return startFirst(made.id);
  go("home", { replace: true, fresh: true, message: t("child.done", { name: made.name }), tone: "info" });
}
