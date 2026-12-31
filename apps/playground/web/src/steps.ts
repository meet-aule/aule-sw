// The screens of the Figma «Login-Aule» (its Vigente pages) that the page follows, and the
// rules for moving between them. Pure data and functions: nothing here touches
// the page, so the tests import it as it is. FIGMA.md maps it all to the file.

import type { Plan, Student, Tier } from "./account.ts";
import { GRADES as gradeCodes } from "./contracts/student.ts";
import { SOURCE, countIn, localeOf, wordsIn } from "./i18n.ts";
// Whether the family app opened the page: it reads the address and a cookie, and
// says null where there is no page, as in the tests, which pass it themselves.
import { openedFromApp } from "./in-app.ts";

export const GRADES: readonly string[] = gradeCodes;

/** The Figma file the page follows (read-only; Code Connect is not on the team's plan). */
export const FIGMA_FILE = "yOAIYJNl5nZ7NgWtESN0Fo";

/**
 * The named parts of the progress header (Barra de progreso/Base 160:1415),
 * with the steps each has on the web. The Figma's «Enlazar Aule» links the
 * device; on the web it is the child's profile. The family questions
 * follow the profile when starting to study (D34).
 * `name` is the Figma's; the page says each part in its language, by `key`
 * (words/es.js `progress`).
 */
export const SEGMENTS = [
  { key: "account", name: "Tu cuenta", steps: 2 },
  { key: "profile", name: "Su perfil", steps: 3 },
  { key: "family", name: "Sus clases", steps: 3 },
];

/**
 * Every screen of the page, by its data-screen. For each:
 * - code, name: the Figma frame it follows ("" for a screen the Figma does not draw);
 * - nodes: the ids its <!-- Figma: … --> comment names (frames, or the components a
 *   web-only screen is built from);
 * - surface: "paper" (the parent's: Setup 440:772, Login 440:773, Onboarding 974:1016) or "ink"
 *   (the device's: Sesión 974:816);
 * - auth: "out" signed out only, "in" signed in only, "any" either: the consent and the name serve a family
 *   adding a child and a new visitor, who gives the email after them (AUL-59);
 * - progress: [part, step] in SEGMENTS, or null for the plain line;
 * - plainComingBack: the plain line when reached from L01 (a returning parent is not onboarding);
 * - back: where «← Atrás» goes when nothing came before it in this visit;
 * - needs: what the page must hold for the screen to make sense (see screens.js).
 */
type Screen = {
  code: string; name: string; nodes: string[]; surface: "paper" | "ink"; auth: "in" | "out" | "any";
  progress: [number, number] | null; back: string | null; needs?: string; plainComingBack?: boolean;
};
export const SCREENS: Readonly<Record<string, Screen>> = {
  // One entry for every family, with email and providers together (D42).
  p01: { code: "S10", name: "Crea tu cuenta · Entra a tu cuenta", nodes: ["160:1636", "160:1455", "160:1624", "160:1755", "160:1674", "160:1920", "454:520", "454:553"], surface: "paper", auth: "out", progress: null, back: null },
  p03: { code: "S12", name: "Escribe el código", nodes: ["160:1604", "160:1768", "454:531", "454:565"], surface: "paper", auth: "out", progress: null, back: "p01", needs: "email" },
  p04: { code: "S13", name: "Tu autorización · Dos casillas", nodes: ["1185:1107", "1185:1140", "160:1592", "160:1442", "160:1994", "463:553"], surface: "paper", auth: "any", progress: [1, 1], back: "home" },
  // S13's optional box on a screen of its own, after the consent (D61): what is kept, asked with two buttons.
  "p04-keep": { code: "", name: "Qué guardamos", nodes: ["1184:160", "161:2101", "160:1392"], surface: "paper", auth: "in", progress: [1, 2], back: "p04", needs: "consent" },
  // Optional questions before handing over or starting to study (D6, D34).
  "family-about": { code: "O02", name: "Queremos conocer un poco más a tu hijo", nodes: ["974:1259", "974:1531"], surface: "paper", auth: "in", progress: [2, 1], back: "home", needs: "interview" },
  "family-hopes": { code: "", name: "Qué te gustaría que pase", nodes: ["161:2101", "160:1392"], surface: "paper", auth: "in", progress: [2, 2], back: "family-about", needs: "interview" },
  "family-care": { code: "", name: "Qué debemos cuidar", nodes: ["161:2101", "160:1392"], surface: "paper", auth: "in", progress: [2, 3], back: "family-hopes", needs: "interview" },
  // The name, school grade and first session, in the place of the device's S18 and after S16 (D34).
  "p10-name": { code: "", name: "¿Cómo lo llamamos?", nodes: ["617:988", "160:1469", "160:1909", "161:2101", "160:1355", "160:1392"], surface: "paper", auth: "any", progress: [1, 3], back: "p04-keep", needs: "consent" },
  p14: { code: "L04", name: "Revisa tu correo", nodes: ["160:1688", "160:1948"], surface: "paper", auth: "out", progress: null, back: "p03", needs: "email" },
  p15: { code: "", name: "Escríbenos", nodes: ["161:2101", "160:1392"], surface: "paper", auth: "out", progress: null, back: "p14" },
  home: { code: "", name: "Tus alumnos", nodes: ["161:2101", "161:2110", "161:2104", "161:2096"], surface: "paper", auth: "in", progress: null, back: null },
  // Account and billing each have a shareable address (screens.ts familyPage).
  billing: { code: "", name: "Pagos", nodes: ["161:2101", "160:1392"], surface: "paper", auth: "in", progress: null, back: "account" },
  account: { code: "", name: "Cuenta", nodes: ["161:2101", "160:1392"], surface: "paper", auth: "in", progress: null, back: "home" },
  summaries: { code: "", name: "Resúmenes", nodes: ["161:2101", "161:2096"], surface: "paper", auth: "in", progress: null, back: "home", needs: "summaries" },
  // The diagnosis as an exam on the screen, and what it says (D86).
  exam: { code: "", name: "Diagnóstico", nodes: ["161:2101", "190:806", "160:1392"], surface: "paper", auth: "in", progress: null, back: "home", needs: "exam" },
  "exam-result": { code: "", name: "Resultado", nodes: ["161:2101", "160:1392", "161:2096"], surface: "paper", auth: "in", progress: null, back: "home", needs: "exam-result" },
  // What their classes work on after it, at an address of its own (D97).
  plan: { code: "", name: "Plan de aprendizaje", nodes: ["161:2101", "160:1392", "161:2096"], surface: "paper", auth: "in", progress: null, back: "home", needs: "plan" },
  // The family's week of classes, the days a student has class, and the promise they sign (D95).
  schedule: { code: "", name: "Horario", nodes: ["161:2101", "161:2104", "161:2096"], surface: "paper", auth: "in", progress: null, back: "home", needs: "schedule" },
  days: { code: "", name: "Días de clase", nodes: ["161:2101", "161:2104", "160:1392"], surface: "paper", auth: "in", progress: null, back: "home", needs: "days" },
  "days-sign": { code: "", name: "Mi compromiso", nodes: ["161:2101", "160:1392", "161:2096"], surface: "paper", auth: "in", progress: null, back: "home", needs: "days-sign" },
  editor: { code: "", name: "Configurar", nodes: ["161:2101", "160:1355", "160:1374", "160:1397", "160:1392", "161:2104"], surface: "paper", auth: "in", progress: null, back: "home", needs: "editing" },
  a04: { code: "SE00", name: "¿Qué hacemos hoy?", nodes: ["974:818", "1183:1825"], surface: "ink", auth: "in", progress: null, back: "home", needs: "student" },
  "a04-details": { code: "", name: "Detalles", nodes: ["974:818", "410:1394", "160:1392"], surface: "ink", auth: "in", progress: null, back: "a04", needs: "objective" },
  a05: { code: "A05", name: "Antes de empezar", nodes: ["260:654", "260:716", "974:1082"], surface: "ink", auth: "in", progress: null, back: "a04", needs: "student" },
  session: { code: "SE01", name: "Empezamos", nodes: ["974:834", "974:842", "1183:1831", "974:846", "974:850", "1183:1847"], surface: "ink", auth: "in", progress: null, back: "home", needs: "session" },
  "session-end": { code: "SE12", name: "Terminamos por hoy", nodes: ["974:898", "190:834", "410:1375"], surface: "ink", auth: "in", progress: null, back: "home", needs: "ended" },
};

/**
 * The progress header of a screen: each part with its steps, how many are
 * done and whether it is the current one; null for the plain 2 px line.
 * `flow` is "new" for a family signing up and "back" for one coming back.
 */
export function progressAt(id: string, flow = "new") {
  const screen = SCREENS[id];
  if (!screen?.progress || (flow === "back" && screen.plainComingBack)) return null;
  const [part, step] = screen.progress;
  // The optional questions follow a completed profile. Registration still ends at the name.
  return SEGMENTS.filter((segment, index) => segment.key !== "family" || index === part).map((segment, index) => ({
    key: segment.key,
    name: segment.name,
    steps: segment.steps,
    done: index < part ? segment.steps : index === part ? step : 0,
    current: index === part,
  }));
}

/**
 * The screen «Autorizo» (S13) goes on to. A family signed in is asked next what is kept (D61). A new
 * visitor, signed out, goes on to the name: what is kept is asked at the end, once the account exists,
 * and no answer is no (AUL-59).
 */
export function afterConsent(signedIn: boolean) {
  return signedIn ? "p04-keep" : "p10-name";
}

export const REVIEW = { kind: "exam_review", key: "kind_exam_review", icon: "check" };

/**
 * What a student can say a session is for (SE00 · Aparato 974:818), with the
 * Figma's icons. `key` names its words in first-steps.js, in the student's language.
 */
export const KINDS = [
  { kind: "homework", key: "kind_homework", icon: "task_alt" },
  { kind: "exam_prep", key: "kind_exam_prep", icon: "assignment" },
  { kind: "explore", key: "kind_explore", icon: "school" },
  REVIEW,
  // Aule decides: the session carries no objective.
  { kind: "", key: "kind_none", icon: "help_outline" },
];
/**
 * Whether a student's next session is their session zero (AUL-11): their
 * latest sessions were read, and there are none. It starts at once, led by
 * Aule (what they like, their school, then their level), instead of asking
 * SE00 what it is for; the platform tells the tutor so. Unknown is not zero.
 */
export function sessionZero(sessions: unknown) {
  return Array.isArray(sessions) && sessions.length === 0;
}
/** A day matters for these: when the homework is due, when the evaluation is. */
export const DATED = ["homework", "exam_prep"];
/** The one subject Aule has exercises of its own for today. */
export const OWN_SUBJECT = "matematica";

/** The key of the words a kind is shown with (first-steps.js), as its tile and the title of its details. */
export function kindKey(kind?: string) {
  return KINDS.find((one) => one.kind === kind)?.key ?? "";
}

/**
 * The objective a session is asked with, or null when the student left it
 * to Aule. The date goes only with homework and evaluations.
 */
export function objectiveFor(kind: string, { subject = "other", topic = "", due = "" } = {}) {
  if (!kind) return null;
  return {
    kind,
    subject: subject || "other",
    topic: topic.trim(),
    due: DATED.includes(kind) && due ? due : null,
  };
}

/**
 * The subject a session starts on: one the family wants reinforced, and among
 * those the one Aule has exercises for; else the first the platform keeps;
 * else "other". The platform keeps them in its own order, so the family's
 * first would not be the first.
 */
export function defaultSubject(wanted: readonly string[] | null | undefined, kept: readonly string[] | null | undefined) {
  const offered = (wanted ?? []).filter((subject) => kept?.includes(subject));
  const choices = offered.length ? offered : (kept ?? []);
  return choices.includes(OWN_SUBJECT) ? OWN_SUBJECT : (choices[0] ?? "other");
}

/** An address shown without giving it away: its first two letters, «•••», and the domain. */
export function maskEmail(address: unknown) {
  const [name, domain] = String(address).trim().split("@");
  if (!name || !domain) return "";
  return `${name.slice(0, 2)}•••@${domain}`;
}

/** The six digits of a code typed or pasted any way ("519 042", "519-042"): digits only, six at most. */
export function codeDigits(text: unknown) {
  return String(text).replace(/\D/g, "").slice(0, 6);
}

/** What L01 says first: a welcome back only for a browser that signed in before (Nota · L01 · Móvil · Saludo). */
export function greeting(returning: boolean) {
  return returning ? "¡Qué bueno que estés de vuelta!" : "Te damos la bienvenida";
}

// With fewer minutes than this left of a plan's month, the platform starts no
// session (its plans::MIN_SESSION_MINUTES).
const MIN_SESSION_MINUTES = 5;

/**
 * What the family's plan allows now, in a line of `lang`; and whether a
 * session can start. A granted plan has the same quota as a paid one. A plan's
 * tier may cap the sessions in 7 days, the minutes in 30, both or neither
 * (`allowed` and `minutes_allowed` null for no cap); a family the closed beta
 * has not let in yet waits. The trial lasts until a date (none before it
 * starts), with so many sessions or no cap on them, and a plan the team grants
 * at no cost says so by its tier's name. Every number is the platform's: one it
 * does not say is not said here. A family's day (`day_used`) is not in the
 * plan: it refuses a start and never closes the line. While the team asks for a
 * card, `diagnosis` and `none` close the line although a student may still have
 * their free diagnosis: that is each student's (`startOf`).
 */
export function planLine(plan: Plan | null | undefined, lang: string = SOURCE, now = Date.now(), app = openedFromApp()): { text: string; open: boolean } {
  if (!plan) return { text: "", open: true };
  if (plan.plan === "team") return { text: wordsIn(lang, "plan.team"), open: true };
  if (plan.plan === "free") return { text: wordsIn(lang, "plan.free"), open: true };
  if (plan.plan === "waitlist") return { text: wordsIn(lang, "plan.waitlist"), open: false };
  const left = plan.left ?? 0;
  const locale = localeOf(lang);
  const dateOf = (at: string | null | undefined) => new Date(at === null ? 0 : at ?? NaN).toLocaleDateString(locale, { day: "numeric", month: "long" });
  if (plan.plan === "trial") {
    if (plan.allowed == null) {
      return { text: plan.ends_at ? wordsIn(lang, "plan.trial_until", { date: dateOf(plan.ends_at) }) : wordsIn(lang, "plan.trial_any"), open: true };
    }
    const values = { n: left, allowed: plan.allowed };
    if (!plan.ends_at) return { text: wordsIn(lang, "plan.trial_new", values), open: true };
    if (left <= 0) return { text: wordsIn(lang, "plan.trial_used", values), open: false };
    return { text: wordsIn(lang, "plan.trial_open", { ...values, date: dateOf(plan.ends_at) }), open: true };
  }
  if (plan.plan === "diagnosis") {
    const days = app ? 0 : plan.card_trial_days ?? 0;
    return { text: days ? countIn(lang, "plan.diagnosis", days) : wordsIn(lang, "plan.diagnosis_only"), open: false };
  }
  if (plan.plan === "card_trial") {
    // Its tier's caps close it as they close a paid plan, in the same words.
    const capped = planLine({ ...plan, plan: "paid" }, lang, now, app);
    if (!capped.open) return capped;
    const date = dateOf(plan.ends_at);
    if (plan.renews === false) return { text: wordsIn(lang, "plan.card_trial_cancelled", { date }), open: true };
    // The web's price is not said inside the family app (in-app.js).
    if (app || !plan.tier) return { text: wordsIn(lang, "plan.card_trial_app", { date }), open: true };
    const { price } = tierWords(plan.tier, lang);
    // The platform keeps the days open while the charge arrives, and then it is late to cancel for nothing.
    const over = plan.ends_at != null && Date.parse(plan.ends_at) <= now;
    return { text: wordsIn(lang, over ? "plan.card_trial_charging" : "plan.card_trial", { date, price }), open: true };
  }
  if (plan.plan === "granted" && plan.tier?.price_cents === 0) {
    const values = { name: plan.tier.name, n: left, allowed: plan.allowed };
    if (plan.minutes_allowed != null && (plan.minutes_left ?? 0) < MIN_SESSION_MINUTES) {
      return { text: wordsIn(lang, "plan.month_used", { date: dateOf(plan.ends_at), allowed: plan.minutes_allowed }), open: false };
    }
    if (plan.allowed == null) return { text: wordsIn(lang, "plan.free_tier", values), open: true };
    return { text: left > 0 ? countIn(lang, "plan.free_tier_left", left, values) : wordsIn(lang, "plan.free_tier_used", values), open: left > 0 };
  }
  if (plan.plan === "paid" || plan.plan === "granted") {
    const date = dateOf(plan.ends_at);
    const minutes = plan.minutes_allowed == null ? null : { left: plan.minutes_left ?? 0, values: { date, allowed: plan.minutes_allowed } };
    if (minutes && minutes.left < MIN_SESSION_MINUTES) return { text: wordsIn(lang, "plan.month_used", minutes.values), open: false };
    if (plan.allowed != null) {
      const values = { date, allowed: plan.allowed };
      return { text: left > 0 ? countIn(lang, "plan.left", left, values) : countIn(lang, "plan.used", plan.allowed, { date }), open: left > 0 };
    }
    if (minutes) return { text: countIn(lang, "plan.minutes_left", minutes.left, minutes.values), open: true };
    return { text: wordsIn(lang, "plan.no_cap", { date }), open: true };
  }
  // A card is left and its charge has not gone through: the plan waits for it, and no trial ended.
  if (plan.plan === "none" && plan.renews) return { text: wordsIn(lang, app ? "plan.charge_waiting_app" : "plan.charge_waiting"), open: false };
  // The tier it would buy, when one is on sale. Inside the family app the
  // web's price and its «Pagos» are not offered (in-app.js).
  const over = plan.free_diagnosis ? "plan.over_diagnosis" : "plan.over";
  if (app || !plan.tier) return { text: wordsIn(lang, `${over}_app`), open: false };
  const { price, includes } = tierWords(plan.tier, lang);
  return { text: wordsIn(lang, over, { price, includes }), open: false };
}

/**
 * What a student's «Empezar» leads to: a `session`, or only the free
 * `diagnosis` they have not finished, when the family's plan allows nothing
 * else. With neither, «Pagos»: for the free days a card gives (`trial`), or for
 * the plans once the family has had them (`plans`). It is `closed` while the
 * team asks for no card, as on a platform that does not say; while a card left
 * is still to be charged, since there is nothing to buy; and inside the family
 * app, where nothing is sold (in-app.js). A student whose profile could not be
 * read may have it to finish: the platform decides when they start.
 */
export function startOf(plan: Plan | null | undefined, student: Pick<Student, "freeDiagnosis">, app = openedFromApp()): "session" | "diagnosis" | "trial" | "plans" | "closed" {
  if (planLine(plan).open) return "session";
  if (!plan?.free_diagnosis) return "closed";
  if (student.freeDiagnosis === undefined) return "session";
  if (student.freeDiagnosis) return "diagnosis";
  if (app || plan.renews) return "closed";
  return plan.card_trial_days ? "trial" : "plans";
}

/** What the button of a student who needs a plan to start says, which goes to «Pagos»; null for any other. */
export function payWords(plan: Plan | null | undefined, start: ReturnType<typeof startOf>, lang: string = SOURCE) {
  if (start === "trial") return countIn(lang, "home.start_trial", plan?.card_trial_days ?? 0);
  return start === "plans" ? (wordsIn(lang, "home.see_plans") as string) : null;
}

/** Whether the student may start now: a session, or their free diagnosis alone. */
export function canStart(plan: Plan | null | undefined, student: Pick<Student, "freeDiagnosis">) {
  return ["session", "diagnosis"].includes(startOf(plan, student));
}

// The limits whose words send the family to «Pagos» to buy:
// inside the family app they say only what happened (in-app.js).
const BOUGHT_ON_THE_WEB = ["trial_used", "trial_over", "card_needed"];

/** The key of the words for a session refused by the plan's `reason`, as the family app or the web says them. */
export function limitKey(reason: string, app = openedFromApp()) {
  return app && BOUGHT_ON_THE_WEB.includes(reason) ? `plan.limit_${reason}_app` : `plan.limit_${reason}`;
}

/** The name the platform's first plan comes with (its plans::Terms::before_tiers), until the team gives it another. */
export const FIRST_PLAN = "Monthly plan";

/** What a plan is called in `lang`: as the team named it, or this page's own words while it has the name it came with. */
export const planName = (name: string, lang: string = SOURCE) => (name === FIRST_PLAN ? wordsIn(lang, "billing.monthly_plan") : name);

/** The price, allowance and renewal consent for the same monthly tier. */
export function tierWords(tier: Tier, lang: string = SOURCE) {
  const price = new Intl.NumberFormat(localeOf(lang)).format(tier.price_cents / 100);
  const sessions = tier.sessions_per_week ?? null;
  const minutes = tier.minutes_per_month ?? null;
  const kind = sessions !== null && minutes !== null ? "both" : sessions !== null ? "sessions" : minutes !== null ? "minutes" : "open";
  const includes = wordsIn(lang, `billing.includes_${kind}`, { sessions, minutes });
  return {
    price,
    includes,
    consent: wordsIn(lang, "billing.consent_tier", { price }),
  };
}
