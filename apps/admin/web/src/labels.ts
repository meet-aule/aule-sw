// The words the console shows for what the platform answers in codes, and the
// small arithmetic of times and lengths. No page element here: kept apart from
// the screens so it is tested on its own (test/labels.test.ts), like pilot.ts.

import type { Buyer, Consent, FamilyPage, FamilyRow, Guardian, Live, Plan, Session, Standing, Tier, Trial } from "./platform.ts";
import type es from "./words/es.ts";

/** What the page shows where there is nothing. */
export const NONE = "—";

/** The words for each code of one kind. */
export type Words = Readonly<Record<string, string>>;

/** The speech recognition providers, by their own names (the platform's hearing::PROVIDERS). */
export const HEARINGS: Words = { deepgram: "Deepgram", assemblyai: "AssemblyAI", openai: "OpenAI" };

// What a receipt named before the buyer chose the paper: a boleta a DNI, a factura a RUC.
const RECEIPTS: Words = { boleta: "DNI", factura: "RUC" };

/** The words for a code, the code itself when there are none for it, and «—» for nothing. */
export function label(words: Words, code: unknown): string {
  if (code === null || code === undefined || code === "") return NONE;
  const key = String(code);
  return Object.hasOwn(words, key) ? words[key]! : key;
}

/** A value from the platform as the text a page draws: the value as text, or nothing. */
export const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value));

type When = string | null | undefined;

/** The beta's plan a family is on, by its name or, when the platform gives only its id, by that. */
export function tierName(standing: Standing | null | undefined): string {
  const tier = standing?.tier;
  if (typeof tier === "string") return tier;
  return (typeof tier?.name === "string" && tier.name) || (typeof tier?.id === "string" && tier.id) || "";
}

// The plans that are a tier the family has; on any other, the platform's tier
// is only the one it would buy.
const TIERED: ReadonlySet<string> = new Set(["card_trial", "paid", "granted"]);
// The plans with no session to count: what is left of one is not said.
const UNCOUNTED: ReadonlySet<string> = new Set(["diagnosis", "none", "waitlist"]);

/** A plan's id: a lowercase letter, then up to 31 lowercase letters, digits, «-» or «_» (the platform's plan_tiers_id_check). */
export const TIER_ID = /^[a-z][a-z0-9_-]{0,31}$/;
/** The platform's bounds for a plan (plans.rs, upsert_tier): its name, price in soles, hours in 30 days, sessions a week and order. */
export const MAX_TIER_NAME = 60;
export const MAX_PRICE = 10_000;
export const MAX_HOURS = 720;
export const MAX_SESSIONS = 168;
export const MAX_POSITION = 1_000;

// A decimal as a person types it: a point or a comma, at most two places.
const DECIMAL = /^\d{1,5}(?:[.,]\d{1,2})?$/;
const decimal = (typed: string): number => Number(typed.replace(",", "."));

/** A plan's form, as text: soles, hours, and blank for no cap. */
export type TierFields = { id: string; name: string; price: string; hours: string; sessions: string; position: string; active: boolean };

/** A plan's values as its form shows them: soles, hours, and blank for no cap. */
export function tierFields(tier: Tier | null | undefined): TierFields {
  const blank = (value: unknown) => (value === null || value === undefined ? "" : String(value));
  const cents = tier?.price_cents;
  const minutes = tier?.minutes_per_month;
  return {
    id: blank(tier?.id),
    name: blank(tier?.name),
    price: typeof cents === "number" && Number.isSafeInteger(cents) ? (cents / 100).toFixed(2) : "",
    hours: typeof minutes === "number" ? String(Math.round((minutes / 60) * 100) / 100) : "",
    sessions: blank(tier?.sessions_per_week),
    position: blank(tier?.position),
    active: tier ? tier.active !== false : true,
  };
}

/** A plan as «Planes» sends it, in the platform's units: cents and minutes. */
export type TierSent = {
  id: string;
  name: string;
  price_cents: number;
  currency: string;
  minutes_per_month: number | null;
  sessions_per_week: number | null;
  active: boolean;
  position: number;
};
export type TierField = Exclude<keyof TierFields, "active">;

/** How many days a plan ran or runs, rounded. */
export const planDays = (plan: Plan): string => {
  const days = Math.round((Date.parse(String(plan.ends_at)) - Date.parse(String(plan.starts_at))) / 86_400_000);
  return Number.isFinite(days) ? String(days) : NONE;
};

/** A session's length in whole minutes; «—» when it never started or the housekeeping closed it. */
export const length = (seconds: unknown): string =>
  typeof seconds === "number" && Number.isFinite(seconds) ? `${Math.round(seconds / 60)} min` : NONE;

/** Hours after which the housekeeping closes a session left open (the platform's jobs.rs). */
export const CLOSED_AFTER_HOURS = 3;

/** Bind the presentation of platform data to the page's language, without reading the browser. */
export function labelsFor(ui: typeof es) {
  /** An open session's status. */
  const STATUSES: Words = { created: ui.starting, active: ui.inProgress, ended: ui.ended };
  /** A family's plan, as the panel has always named it (the platform's plans::Plan). */
  const PLANS: Words = {
    trial: ui.trial,
    // While the team asks for a card: before leaving it, and its free days.
    diagnosis: ui.diagnosisOnly,
    card_trial: ui.cardTrial,
    paid: ui.paid,
    granted: ui.granted,
    none: ui.noPlan,
    team: ui.team,
    free: ui.freeUnlimited,
    // Not let into the closed beta yet: no session, no trial, no payment.
    waitlist: ui.waitingBeta,
  };
  /** How a session ended (the platform's sessions::END_REASONS). */
  const ENDINGS: Words = {
    child_ended: ui.endedByStudent,
    idle: ui.inactiveSession,
    budget_reached: ui.timeUsed,
    parent_ended: ui.endedByFamily,
    device_offline: ui.offline,
    not_working: ui.notWorking,
    error: ui.error,
    provider_error: ui.serviceFailed,
    agent_lost: ui.tutorLost,
  };
  /** What a family was told (the platform's notices). */
  const NOTICES: Words = { session_summary: ui.sessionSummary, attention: ui.attention, session_stopped: ui.stopped };
  /** The kinds of consent, in the order the family page shows them (the platform's families::PURPOSES). */
  const CONSENTS: Words = { voice: ui.voice, transcripts: ui.transcripts, memory: ui.memory };
  const LANGUAGES: Words = { es: ui.spanish, en: ui.english };

  /** The identity documents a receipt may name, with SUNAT's code in its catalogue 06 (the platform's billing::DOCUMENTS). */
  const DOCUMENTS: Words = { DNI: "DNI (1)", CE: ui.foreignCard, PASAPORTE: ui.passport, RUC: "RUC (6)" };

  /**
   * The buyer's kind of identity paper. An order from before the choice names
   * none: a boleta then always named a DNI, and a factura a RUC.
   */
  function documentType(buyer: Buyer | null | undefined): string {
    const code = buyer?.tipoDocumento ?? RECEIPTS[String(buyer?.comprobante)];
    return label(DOCUMENTS, code);
  }

  /**
   * The choice that is no choice: the provider the server is set to, named when
   * the platform says which it is, since it is where the family's voice goes.
   */
  const serverHearing = (name: unknown): string =>
    typeof name === "string" && name ? ui.providerDefault(label(HEARINGS, name)) : ui.serverDefault;

  /** Who runs the session: the session engine, or the tutor on its own. */
  const mode = (engine: unknown): string => (engine ? ui.engine : ui.freeMode);
  /** Where the session came from. */
  const way = (via: unknown): string => (via === "device" ? ui.device : "web");

  const dated = (iso: When, options: Intl.DateTimeFormatOptions): string => {
    const at = new Date(iso ?? NaN);
    return Number.isNaN(at.getTime()) ? "" : at.toLocaleDateString(ui.locale, options);
  };
  /** «3 nov.», or nothing. */
  const day = (iso: When): string => dated(iso, { day: "numeric", month: "short" });
  /** «3 nov. 2026», or nothing. */
  const dayYear = (iso: When): string => dated(iso, { day: "numeric", month: "short", year: "numeric" });
  /** «3 nov., 10:42», or «—». */
  const dayTime = (iso: When): string => (day(iso) ? `${day(iso)}, ${clock(new Date(iso ?? NaN))}` : NONE);

  /** «10:42», in the browser's own time. */
  const clock = (date: Date): string => date.toLocaleTimeString(ui.locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  /** «10:42:05» */
  const clockSeconds = (date: Date): string =>
    date.toLocaleTimeString(ui.locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

  /** How long ago, in whole minutes: «hace un momento», «hace 12 min», «hace 2 h 5 min». */
  function ago(iso: string, now: number = Date.now()): string {
    const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
    if (!Number.isFinite(minutes)) return NONE;
    if (minutes < 1) return ui.justNow;
    if (minutes < 60) return ui.minutesAgo(minutes);
    return ui.hoursAgo(Math.floor(minutes / 60), minutes % 60);
  }

  /** Since when: «10:42, hace 12 min». */
  function since(iso: When, now: number = Date.now()): string {
    const at = new Date(iso ?? NaN);
    return Number.isNaN(at.getTime()) ? NONE : `${clock(at)}, ${ago(String(iso), now)}`;
  }

  /**
   * A family's plan in one line: «Regalado hasta 23 dic. · quedan 2 de 3», as the
   * panel has always said it, with the beta's plan after its kind.
   */
  function planText(standing: Standing | null | undefined): string {
    if (!standing) return "";
    const tier = TIERED.has(standing.plan ?? "") && tierName(standing) ? ` · ${tierName(standing)}` : "";
    const until = standing.ends_at ? ui.until(day(standing.ends_at)) : "";
    const left = standing.left == null || UNCOUNTED.has(standing.plan ?? "") ? "" : ui.remaining(standing.left, standing.allowed ?? NONE);
    // Its card is still to be charged for days or a month that are over.
    const unpaid = standing.plan === "none" && standing.renews === true ? ui.cardUnpaid : "";
    return `${label(PLANS, standing.plan)}${tier}${until}${left}${unpaid}`;
  }

  /** Minutes as hours, to a tenth: «2.5 h», «10 h». */
  function hours(minutes: unknown): string {
    if (typeof minutes !== "number" || !Number.isFinite(minutes)) return NONE;
    return `${(minutes / 60).toLocaleString(ui.locale, { maximumFractionDigits: 1 })} h`;
  }

  /**
   * The hours of the last 30 days, used of allowed (the platform counts a tier's
   * hours a month over any 30 days): «2.5 de 10 h», «2.5 h, sin tope» on a plan
   * with no cap, «—» when the platform does not say.
   */
  function hoursText(standing: Standing | null | undefined): string {
    const used = standing?.minutes_used;
    if (typeof used !== "number" || !Number.isFinite(used)) return NONE;
    const allowed = standing?.minutes_allowed;
    if (allowed === null) return ui.noLimit(hours(used));
    if (typeof allowed !== "number" || !Number.isFinite(allowed)) return hours(used);
    return ui.hoursUsed(hours(used).slice(0, -2), hours(allowed));
  }

  const BETA_HINT = ui.betaHint;

  /** Open enrollment lets a family use its plan even without a recorded acceptance. */
  function betaText(family: FamilyRow | null | undefined): string {
    if (!family || !Object.hasOwn(family, "beta_accepted_at")) return NONE;
    if (family.standing?.plan === "waitlist") return ui.waiting;
    const accepted = dayYear(family.beta_accepted_at);
    return accepted ? ui.acceptedOn(accepted) : ui.noAcceptance;
  }

  /** A price in its currency, from cents: «S/ 49.90». */
  function price(cents: unknown, currency: unknown): string {
    if (typeof cents !== "number" || !Number.isSafeInteger(cents)) return NONE;
    try {
      return (cents / 100).toLocaleString(ui.locale, { style: "currency", currency: String(currency || "PEN") });
    } catch {
      // A currency the browser does not know is shown by its code.
      return `${String(currency)} ${(cents / 100).toFixed(2)}`;
    }
  }

  /**
   * A plan from what its form holds, in the platform's units: cents and
   * minutes. `{tier}` when every field is good, or `{field, error}` for the
   * first that is not, with what to do about it.
   */
  function readTier(
    fields: Partial<Record<keyof TierFields, unknown>>,
    currency = "PEN",
  ): { tier: TierSent; field?: never; error?: never } | { tier?: never; field: TierField; error: string } {
    // In the form's order, so the first field that is wrong is the one said.
    const name = String(fields.name ?? "").trim();
    if (!name || [...name].length > MAX_TIER_NAME || /\p{Cc}/u.test(name)) return { field: "name", error: ui.invalidName(MAX_TIER_NAME) };
    const id = String(fields.id ?? "").trim();
    if (!TIER_ID.test(id)) return { field: "id", error: ui.invalidCode };
    const priceText = String(fields.price ?? "").trim();
    if (!DECIMAL.test(priceText) || decimal(priceText) > MAX_PRICE) {
      return { field: "price", error: ui.invalidPrice(MAX_PRICE) };
    }
    const hoursTyped = String(fields.hours ?? "").trim();
    let minutes: number | null = null;
    if (hoursTyped) {
      minutes = DECIMAL.test(hoursTyped) ? Math.round(decimal(hoursTyped) * 60) : NaN;
      if (!(minutes >= 1 && minutes <= MAX_HOURS * 60)) return { field: "hours", error: ui.invalidHours(MAX_HOURS) };
    }
    const whole = (typed: string, least: number, most: number) =>
      /^\d{1,4}$/.test(typed) && Number(typed) >= least && Number(typed) <= most ? Number(typed) : null;
    const sessionsTyped = String(fields.sessions ?? "").trim();
    const sessions = sessionsTyped ? whole(sessionsTyped, 1, MAX_SESSIONS) : null;
    if (sessionsTyped && sessions === null) return { field: "sessions", error: ui.invalidSessions(MAX_SESSIONS) };
    const position = whole(String(fields.position ?? "").trim(), 0, MAX_POSITION);
    if (position === null) return { field: "position", error: ui.invalidPosition(MAX_POSITION) };
    return {
      tier: {
        id,
        name,
        price_cents: Math.round(decimal(priceText) * 100),
        currency,
        minutes_per_month: minutes,
        sessions_per_week: sessions,
        active: fields.active === true,
        position,
      },
    };
  }

  /**
   * The trial: its sessions used of those it has, or with no cap only the
   * used, and from when to when (from the
   * family's acceptance into the closed beta, or its first session with the
   * beta open). A platform from before says no sessions.
   */
  function trialText(trial: Trial | null | undefined): string {
    if (!trial?.started_at) return ui.trialPending;
    const used = !Number.isInteger(trial.used) ? ""
      : Number.isInteger(trial.sessions) ? ui.trialUsage(String(trial.used), String(trial.sessions))
      : trial.sessions === null ? ui.trialUsed(String(trial.used)) : "";
    return ui.trialPeriod(used, dayYear(trial.started_at), dayYear(trial.ends_at));
  }

  /**
   * The trial a family's page tells: with a card, when its free days end and
   * whether the card is charged then, or what leaving one would give; without
   * one, `trialText`. Nothing for a family the platform says has no trial
   * without a card, nor for one whose free days with a card are over: they are
   * among its plans, and it had no other trial.
   */
  function familyTrialText({ standing, trial, plans }: FamilyPage): string {
    if (standing?.plan === "card_trial") {
      const charge = standing.renews === true ? ui.cardCharged : standing.renews === false ? ui.cardNotCharged : "";
      return `${ui.cardTrialEnds(dayYear(standing.ends_at) || NONE)}${charge}`;
    }
    if (standing?.plan === "diagnosis") {
      const days = standing.card_trial_days;
      return `${ui.cardTrialPending}${typeof days === "number" && Number.isInteger(days) ? ui.cardTrialOffer(days) : ""}`;
    }
    if (trial === null || (standing?.plan !== "trial" && plans?.some(({ plan }) => plan === "card_trial"))) return "";
    return trialText(trial);
  }

  /** Who gave a plan: a team member's address, «operador» for a grant with the operator's token, «—» for a paid one. */
  const grantedBy = (plan: Plan): string => (plan.plan === "granted" ? text(plan.granted_by || ui.operator) : NONE);

  /** What a kind of consent says now: «sí, 3 nov. (app)», «no, 4 nov. (app)», or «no» when never answered. */
  function consentText(answer: Consent | null | undefined): string {
    if (!answer?.at) return ui.no;
    return `${answer.granted === true ? ui.yes : ui.no}, ${day(answer.at)}${answer.source ? ` (${String(answer.source)})` : ""}`;
  }

  /** How a guardian gets notices. */
  function noticesBy(guardian: Guardian): string {
    const ways = [guardian.notices_by_email && ui.mail, guardian.notices_by_push && ui.phoneDelivery].filter(Boolean);
    return ways.length ? ways.join(ui.and) : ui.noDelivery;
  }

  /** How a session ended, or that it has not ended yet. */
  const ending = (session: Session): string =>
    session.status === "ended" ? label(ENDINGS, session.end_reason) : label(STATUSES, session.status);

  /** A child's age, from the platform; «—» when the family did not say the year. */
  const age = (years: unknown): string => (typeof years === "number" && Number.isInteger(years) ? ui.age(years) : NONE);

  /**
   * The one line on «En vivo»: whether a deploy can go now. Restarting the
   * playground or the agent ends the sessions in progress, so every open session
   * counts, the team's tests too; one open too long is said apart, and still
   * counted. Only an answer that says, in so many words, that none is open
   * makes it safe.
   */
  function verdict(live: Live | null | undefined): { safe: boolean; text: string } {
    const open = live?.open;
    if (typeof open !== "number" || !Number.isInteger(open) || open < 0) return { safe: false, text: ui.deploymentUnknown };
    if (open === 0) return { safe: true, text: ui.deploymentClear };
    const said = open === 1 ? ui.deploymentOne : ui.deploymentMany(open);
    const overdue = typeof live?.overdue === "number" && Number.isInteger(live.overdue) ? live.overdue : 0;
    if (overdue < 1) return { safe: false, text: said };
    const minutes = String(live?.overdue_after_minutes);
    const stuck =
      overdue === 1
        ? ui.overdueOne(minutes, CLOSED_AFTER_HOURS)
        : ui.overdueMany(overdue, minutes, CLOSED_AFTER_HOURS);
    return { safe: false, text: `${said} ${stuck}` };
  }

  return {
    STATUSES, PLANS, ENDINGS, NOTICES, CONSENTS, LANGUAGES, DOCUMENTS, documentType,
    serverHearing, mode, way, day, dayYear, dayTime, clock, clockSeconds,
    ago, since, planText, hours, hoursText, BETA_HINT, betaText, price,
    readTier, trialText, familyTrialText, grantedBy, consentText, noticesBy, ending, age, verdict,
  };
}
