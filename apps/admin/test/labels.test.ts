// The words the console shows for the platform's codes, and its arithmetic of
// times (web/src/labels.ts). Times are read in Lima, as the team reads them.
process.env.TZ = "America/Lima";

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { labelsFor, HEARINGS, NONE, label, length, planDays, tierFields, tierName } from "../web/src/labels.ts";
import en from "../web/src/words/en.ts";
import es from "../web/src/words/es.ts";

const {
  ENDINGS, NOTICES, PLANS, STATUSES, age, ago,
  betaText, clock, clockSeconds, consentText, documentType, day,
  dayTime, dayYear, ending, familyTrialText, grantedBy, hours, hoursText,
  mode, noticesBy, planText, price, readTier, serverHearing,
  since, trialText, verdict, way,
} = labelsFor(es);

const AT = "2026-11-25T15:42:05Z"; // 10:42:05 in Lima
const minutesLater = (minutes: number) => Date.parse(AT) + minutes * 60_000;

test("English covers the same labels, preserving data, currency and deployment decisions", () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort());
  const english = labelsFor(en);
  assert.equal(english.dayTime(AT), "25 Nov, 10:42");
  assert.equal(english.ago(AT, minutesLater(2)), "2 min ago");
  assert.equal(english.age(1), "1 year old");
  assert.equal(english.age(10), "10 years old");
  assert.match(english.price(4990, "PEN"), /^PEN\s?49\.90$/);
  assert.equal(english.planText({ plan: "paid", tier: { name: "Básico" }, ends_at: AT, left: 2, allowed: 3 }), "Paid · Básico until 25 Nov · 2 of 3 left");
  assert.equal(english.planText({ plan: "future_plan" }), "future_plan");
  assert.equal(english.hoursText({ minutes_used: 90, minutes_allowed: 600 }), "1.5 of 10 h");
  assert.equal(english.readTier({ name: "" }).error, "Enter a plan name of up to 60 characters.");
  assert.equal(english.verdict({ open: 0 }).text, "No sessions are open. You can deploy.");
  for (const open of [undefined, null, "0", -1, 0.5, 0, 1, 2]) {
    assert.equal(english.verdict({ open }).safe, open === 0);
    assert.equal(english.verdict({ open }).safe, verdict({ open }).safe);
  }
  assert.match(english.verdict({ open: 3, overdue: 1, overdue_after_minutes: 70 }).text, /Do not deploy yet.*over 70 minutes/);
});

test("a deploy can go only when the platform says, in so many words, that no session is open", () => {
  assert.deepEqual(verdict({ open: 0, starting: 0, overdue: 0, overdue_after_minutes: 70 }), {
    safe: true,
    text: "Ninguna sesión abierta: se puede desplegar.",
  });
  assert.deepEqual(verdict({ open: 1, overdue: 0, overdue_after_minutes: 70 }), { safe: false, text: "1 sesión abierta: no despliegues ahora." });
  assert.deepEqual(verdict({ open: 3, overdue: 0, overdue_after_minutes: 70 }), { safe: false, text: "3 sesiones abiertas: no despliegues ahora." });
  // An answer that says nothing, or nonsense, is never safe.
  for (const odd of [undefined, null, {}, { open: "0" }, { open: -1 }, { open: 0.5 }, { open: null }]) {
    const said = verdict(odd);
    assert.equal(said.safe, false, JSON.stringify(odd));
    assert.equal(said.text, "No se sabe si hay sesiones abiertas: no despliegues todavía.");
  }
});

test("sessions open too long are said apart, and still counted", () => {
  assert.equal(
    verdict({ open: 2, overdue: 1, overdue_after_minutes: 70 }).text,
    "2 sesiones abiertas: no despliegues ahora. 1 lleva más de 70 minutos: puede estar colgada; la limpieza la cierra a las 3 horas.",
  );
  assert.equal(
    verdict({ open: 2, overdue: 2, overdue_after_minutes: 80 }).text,
    "2 sesiones abiertas: no despliegues ahora. 2 llevan más de 80 minutos: pueden estar colgadas; la limpieza las cierra a las 3 horas.",
  );
  assert.equal(verdict({ open: 1, overdue: 1, overdue_after_minutes: 70 }).safe, false);
});

test("since when a session is open: the time, and how long ago", () => {
  assert.equal(clock(new Date(AT)), "10:42");
  assert.equal(clockSeconds(new Date(AT)), "10:42:05");
  assert.equal(ago(AT, minutesLater(0.5)), "hace un momento");
  assert.equal(ago(AT, minutesLater(12)), "hace 12 min");
  assert.equal(ago(AT, minutesLater(125)), "hace 2 h 5 min");
  // A clock a little behind the server's is not a session from the future.
  assert.equal(ago(AT, minutesLater(-2)), "hace un momento");
  assert.equal(since(AT, minutesLater(12)), "10:42, hace 12 min");
  for (const odd of [null, undefined, "", "ayer"]) assert.equal(since(odd, minutesLater(1)), NONE, String(odd));
});

test("a code is shown in words, as itself when there are none, and «—» when there is nothing", () => {
  assert.equal(label(STATUSES, "created"), "empezando");
  assert.equal(label(STATUSES, "active"), "en curso");
  assert.equal(label(STATUSES, "paused"), "paused");
  // A name every object has is no word of the table's.
  assert.equal(label(STATUSES, "constructor"), "constructor");
  assert.equal(label(STATUSES, "__proto__"), "__proto__");
  for (const nothing of [null, undefined, ""]) assert.equal(label(STATUSES, nothing), NONE);
  assert.deepEqual([mode(true), mode(false), way("device"), way("web"), way(undefined)], ["motor", "libre", "aparato", "web", "web"]);
});

test("a plan in one line, as the panel has always said it", () => {
  assert.equal(planText({ plan: "granted", ends_at: "2026-12-23T15:00:00Z", left: 2, allowed: 3 }), "Regalado hasta 23 dic. · quedan 2 de 3");
  assert.equal(planText({ plan: "trial", ends_at: null, left: 4, allowed: 4 }), "Prueba · quedan 4 de 4");
  assert.equal(planText({ plan: "trial", ends_at: "2027-01-03T15:00:00Z", left: 3, allowed: 4 }), "Prueba hasta 3 ene. · quedan 3 de 4");
  assert.equal(planText({ plan: "none", ends_at: "2026-11-23T15:00:00Z", left: 0, allowed: 0 }), "Sin plan hasta 23 nov.");
  assert.equal(planText({ plan: "team", ends_at: null, left: null, allowed: null }), "Equipo");
  assert.equal(planText({ plan: "free", ends_at: null, left: null, allowed: null }), "Gratis ilimitado");
  assert.equal(planText(undefined), "");
  assert.equal(planText({ plan: "waitlist", ends_at: null, left: 0, allowed: 0 }), "En espera de la beta");
  assert.equal(planText({ plan: "diagnosis", ends_at: null, left: 0, allowed: 0, tier: { name: "Mensual" } }), "Solo diagnóstico");
  assert.equal(planText({ plan: "card_trial", ends_at: "2027-01-06T15:00:00Z", left: null, allowed: null, tier: { name: "Mensual" } }), "Prueba con tarjeta · Mensual hasta 6 ene.");
  assert.equal(planText({ plan: "card_trial", ends_at: "2027-01-06T15:00:00Z", left: 2, allowed: 3 }), "Prueba con tarjeta hasta 6 ene. · quedan 2 de 3");
  // It left a card and the charge has not gone through: not a family that chose to stop.
  const stopped = { plan: "none", ends_at: null, left: 0, allowed: 0 };
  assert.equal(planText({ ...stopped, renews: true }), "Sin plan · todavía no se pudo cobrar su tarjeta");
  assert.equal(labelsFor(en).planText({ ...stopped, renews: true }), "No plan · their card could not be charged yet");
  for (const renews of [false, undefined, null]) assert.equal(planText({ ...stopped, renews }), "Sin plan", String(renews));
  assert.equal(planText({ plan: "paid", ends_at: null, left: null, renews: true }), "Pagado");
  assert.deepEqual(Object.keys(PLANS), ["trial", "diagnosis", "card_trial", "paid", "granted", "none", "team", "free", "waitlist"]);
});

test("the trial's dates, and every plan's days and who gave it", () => {
  assert.equal(
    trialText({ started_at: "2026-12-04T15:00:00Z", ends_at: "2027-01-03T15:00:00Z", used: 1, sessions: 4 }),
    "Prueba: 1 de 4 sesiones · del 4 dic. 2026 al 3 ene. 2027.",
  );
  assert.equal(trialText({ started_at: "2026-11-08T15:00:00Z", ends_at: "2026-11-15T15:00:00Z" }), "Prueba: del 8 nov. 2026 al 15 nov. 2026.");
  // A trial with no cap on its sessions says only those used.
  assert.equal(trialText({ started_at: "2026-12-04T15:00:00Z", ends_at: "2026-12-11T15:00:00Z", used: 5, sessions: null }), "Prueba: 5 usadas · del 4 dic. 2026 al 11 dic. 2026.");
  assert.equal(trialText({ started_at: null, ends_at: null, used: 0, sessions: 4 }), "Prueba: sin empezar.");
  assert.equal(trialText(undefined), "Prueba: sin empezar.");
  assert.equal(planDays({ starts_at: "2026-11-23T15:00:00Z", ends_at: "2026-12-23T15:00:00Z" }), "30");
  // A grant the team ended early shows the days it ran.
  assert.equal(planDays({ starts_at: "2026-11-23T15:00:00Z", ends_at: "2026-11-24T20:00:00Z" }), "1");
  assert.equal(planDays({ starts_at: null, ends_at: "x" }), NONE);
  assert.equal(grantedBy({ plan: "granted", granted_by: "team@example.org" }), "team@example.org");
  assert.equal(grantedBy({ plan: "granted", granted_by: null }), "operador");
  assert.equal(grantedBy({ plan: "paid", granted_by: null }), NONE);
});

test("a trial with a card says when its free days end and whether the card is charged, in place of the trial without one", () => {
  const trial = { started_at: "2026-12-29T15:00:00Z", ends_at: "2027-01-28T15:00:00Z", used: 1, sessions: 4 };
  const running = { plan: "card_trial", ends_at: "2027-01-06T15:00:00Z" };
  assert.equal(familyTrialText({ trial, standing: { ...running, renews: true } }), "Prueba con tarjeta: gratis hasta el 6 ene. 2027. Ese día se cobra la tarjeta.");
  assert.equal(familyTrialText({ trial, standing: { ...running, renews: false } }), "Prueba con tarjeta: gratis hasta el 6 ene. 2027. No se cobrará la tarjeta.");
  // Whether it is charged is never guessed.
  for (const renews of [undefined, null, "true"]) {
    assert.equal(familyTrialText({ trial, standing: { ...running, renews } }), "Prueba con tarjeta: gratis hasta el 6 ene. 2027.", String(renews));
  }
  const waiting = "Prueba con tarjeta: sin empezar. Por ahora solo es gratis el diagnóstico de cada alumno.";
  assert.equal(familyTrialText({ trial, standing: { plan: "diagnosis", card_trial_days: 7 } }), `${waiting} Al dejar su tarjeta tendrá 7 días gratis.`);
  assert.equal(familyTrialText({ trial, standing: { plan: "diagnosis", card_trial_days: 1 } }), `${waiting} Al dejar su tarjeta tendrá 1 día gratis.`);
  assert.equal(familyTrialText({ trial, standing: { plan: "diagnosis" } }), waiting);
  // Its free days are over: they are among its plans, and it had no trial without a card.
  const had = [{ plan: "paid" }, { plan: "card_trial" }];
  for (const plan of ["paid", "granted", "none"]) assert.equal(familyTrialText({ trial, plans: had, standing: { plan } }), "", plan);
  // The platform says the card's trial took its place: nothing of the other, whatever its plan.
  for (const plan of ["paid", "granted", "none"]) assert.equal(familyTrialText({ trial: null, standing: { plan } }), "", plan);
  assert.equal(familyTrialText({ trial: null, standing: { ...running, renews: true } }), "Prueba con tarjeta: gratis hasta el 6 ene. 2027. Ese día se cobra la tarjeta.");
  assert.equal(familyTrialText({ trial: { started_at: null, ends_at: null, used: 0, sessions: 4 }, standing: { plan: "trial" } }), "Prueba: sin empezar.");
  // Any other family's trial is told as ever, also once the team stops asking for a card.
  for (const family of [{ trial, standing: { plan: "trial" }, plans: had }, { trial, standing: { plan: "paid" }, plans: [{ plan: "paid" }] }, { trial }]) {
    assert.equal(familyTrialText(family), trialText(trial));
  }
  const english = labelsFor(en);
  assert.equal(english.familyTrialText({ standing: { ...running, renews: true } }), "Card trial · free until 6 Jan 2027. The card is charged that day.");
  assert.equal(english.familyTrialText({ standing: { ...running, renews: false } }), "Card trial · free until 6 Jan 2027. The card will not be charged.");
  assert.equal(grantedBy({ plan: "card_trial", granted_by: null }), NONE);
});

test("what a consent says now, and how a guardian gets notices", () => {
  assert.equal(consentText({ granted: true, at: "2026-11-25T15:00:00Z", source: "app" }), "sí, 25 nov. (app)");
  assert.equal(consentText({ granted: false, at: "2026-11-25T15:00:00Z", source: "papel" }), "no, 25 nov. (papel)");
  // Never answered: not given.
  assert.equal(consentText({ granted: false, at: null, source: null }), "no");
  assert.equal(consentText(undefined), "no");
  assert.equal(consentText({ granted: "yes", at: "2026-11-25T15:00:00Z", source: null }), "no, 25 nov.");
  assert.equal(noticesBy({ notices_by_email: true, notices_by_push: true }), "correo y teléfono");
  assert.equal(noticesBy({ notices_by_email: true, notices_by_push: false }), "correo");
  assert.equal(noticesBy({ notices_by_email: false, notices_by_push: true }), "teléfono");
  assert.equal(noticesBy({ notices_by_email: false, notices_by_push: false }), "ninguno");
});

test("a session's length, how it ended, and a child's age", () => {
  assert.equal(length(1200), "20 min");
  assert.equal(length(89), "1 min");
  for (const unknown of [null, undefined, "1200", Number.NaN]) assert.equal(length(unknown), NONE, String(unknown));
  assert.equal(ending({ status: "ended", end_reason: "budget_reached" }), "se acabó el tiempo");
  assert.equal(ending({ status: "ended", end_reason: null }), NONE);
  assert.equal(ending({ status: "active", end_reason: null }), "en curso");
  assert.equal(ending({ status: "created", end_reason: null }), "empezando");
  // Every end reason the platform writes has its words (sessions.rs END_REASONS).
  assert.deepEqual(Object.keys(ENDINGS), ["child_ended", "idle", "budget_reached", "parent_ended", "device_offline", "not_working", "error", "provider_error", "agent_lost"]);
  assert.deepEqual(Object.keys(NOTICES), ["session_summary", "attention", "session_stopped"]);
  assert.equal(age(10), "10 años");
  assert.equal(age(null), NONE);
});

test("dates in the team's own words", () => {
  assert.equal(day("2026-11-25T15:42:05Z"), "25 nov.");
  assert.equal(dayYear("2026-11-25T15:42:05Z"), "25 nov. 2026");
  assert.equal(dayTime("2026-11-25T15:42:05Z"), "25 nov., 10:42");
  for (const nothing of [null, undefined, "", "nunca"]) {
    assert.equal(day(nothing), "", String(nothing));
    assert.equal(dayTime(nothing), NONE, String(nothing));
  }
});

test("a speech recognition provider by its own name, and the server's own named when it is known", async () => {
  // Every provider the agent can be set to has its name (contracts/speech/hearings.json, providers).
  const contract = JSON.parse(await readFile(new URL("../../../contracts/speech/hearings.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(HEARINGS).sort(), [...contract.providers].sort());
  assert.equal(label(HEARINGS, "assemblyai"), "AssemblyAI");
  assert.equal(label(HEARINGS, "another"), "another", "a newer provider shows as the platform names it");
  assert.equal(label(HEARINGS, null), NONE);
  assert.equal(serverHearing("deepgram"), "El del servidor (ahora Deepgram)");
  for (const unknown of [null, undefined, "", 7, {}]) assert.equal(serverHearing(unknown), "El del servidor", String(unknown));
});

test("an order's document type is named with SUNAT's code, and an order from before the choice reads as it was", () => {
  assert.equal(documentType({ comprobante: "boleta", tipoDocumento: "CE", documento: "001234567" }), "Carné de extranjería (4)");
  assert.equal(documentType({ comprobante: "boleta", tipoDocumento: "PASAPORTE" }), "Pasaporte (7)");
  assert.equal(documentType({ comprobante: "factura", tipoDocumento: "RUC" }), "RUC (6)");
  assert.equal(documentType({ comprobante: "boleta", documento: "12345678" }), "DNI (1)");
  assert.equal(documentType({ comprobante: "factura", documento: "20123456789" }), "RUC (6)");
  assert.equal(documentType({}), NONE);
  assert.equal(documentType(undefined), NONE);
});

test("a plan of the beta is named after its kind, only when the family has it", () => {
  const standing = { plan: "paid", ends_at: "2026-12-23T15:00:00Z", left: 0, allowed: 3 };
  assert.equal(planText({ ...standing, tier: { id: "basico", name: "Básico" } }), "Pagado · Básico hasta 23 dic. · quedan 0 de 3");
  assert.equal(planText({ ...standing, plan: "granted", tier: "basico" }), "Regalado · basico hasta 23 dic. · quedan 0 de 3");
  // Without a plan, the platform's tier is the one the family would buy: not said as its own.
  assert.equal(planText({ plan: "trial", ends_at: null, left: 1, allowed: 1, tier: { id: "paid", name: "Mensual" } }), "Prueba · quedan 1 de 1");
  // No cap on sessions: nothing said of them.
  assert.equal(planText({ plan: "granted", ends_at: null, left: null, allowed: null, tier: { id: "libre", name: "Libre" } }), "Regalado · Libre");
  for (const none of [undefined, null, {}, { name: "" }]) assert.equal(tierName({ tier: none }), "", JSON.stringify(none));
  assert.equal(Reflect.apply(tierName, undefined, [{ tier: 7 }]), "");
  assert.equal(tierName({ tier: { id: "plus" } }), "plus");
});

test("the hours of the last 30 days, used of allowed, from minutes", () => {
  assert.equal(hours(150), "2.5 h");
  assert.equal(hours(600), "10 h");
  assert.equal(hours(null), NONE);
  assert.equal(hoursText({ minutes_used: 150, minutes_allowed: 600 }), "2.5 de 10 h");
  assert.equal(hoursText({ minutes_used: 0, minutes_allowed: 600 }), "0 de 10 h");
  assert.equal(hoursText({ minutes_used: 75, minutes_allowed: null }), "1.3 h, sin tope");
  assert.equal(hoursText({ minutes_used: 75 }), "1.3 h");
  for (const odd of [undefined, {}, { minutes_used: "75" }, { minutes_used: null, minutes_allowed: 600 }]) assert.equal(hoursText(odd), NONE, JSON.stringify(odd));
});

test("only a waitlisted family is shown as waiting, even without an acceptance date", () => {
  assert.equal(betaText({ beta_accepted_at: "2026-12-03T15:00:00Z" }), "Aceptada el 3 dic. 2026");
  assert.equal(betaText({ beta_accepted_at: null, standing: { plan: "waitlist" } }), "En espera");
  for (const plan of ["trial", "diagnosis", "card_trial", "paid", "granted", "team", "none", "free"]) {
    assert.equal(betaText({ beta_accepted_at: null, standing: { plan } }), "Sin fecha de aceptación", plan);
  }
  assert.equal(betaText({ beta_accepted_at: null }), "Sin fecha de aceptación");
  assert.equal(betaText({}), NONE);
  assert.equal(betaText(undefined), NONE);
});

test("a price from cents, in its currency", () => {
  assert.match(price(4990, "PEN"), /^S\/\s?49\.90$/);
  assert.match(price(0, "PEN"), /^S\/\s?0\.00$/);
  assert.equal(price(null, "PEN"), NONE);
  assert.equal(price(4990, "??"), "?? 49.90");
});

const FORM = { name: " Básico ", id: "basico", price: "49.90", hours: "10", sessions: "3", position: "1", active: true };

function validTier(...args: Parameters<typeof readTier>) {
  const result = readTier(...args);
  assert.ok(result.tier, result.error);
  return result.tier;
}

test("a plan's form is read into cents and minutes, with blank as no cap", () => {
  assert.deepEqual(readTier(FORM), {
    tier: { id: "basico", name: "Básico", price_cents: 4990, currency: "PEN", minutes_per_month: 600, sessions_per_week: 3, active: true, position: 1 },
  });
  // A comma is a decimal point too, and the sums do not drift: 19.99 soles is 1999 cents, 7.5 hours 450 minutes.
  const read = validTier({ ...FORM, price: "19,99", hours: "7.5", sessions: "", active: false }, "USD");
  assert.deepEqual([read.price_cents, read.minutes_per_month, read.sessions_per_week, read.active, read.currency], [1999, 450, null, false, "USD"]);
  assert.equal(validTier({ ...FORM, hours: " " }).minutes_per_month, null);
  assert.equal(validTier({ ...FORM, price: "0" }).price_cents, 0);
  assert.equal(validTier({ ...FORM, price: "1.15" }).price_cents, 115);
  // The platform's bounds are the console's: one letter, «_», 720 hours, 168 sessions, position 1000.
  const widest = validTier({ ...FORM, id: "b", hours: "720", sessions: "168", position: "1000" });
  assert.deepEqual([widest.id, widest.minutes_per_month, widest.sessions_per_week, widest.position], ["b", 43_200, 168, 1000]);
  assert.equal(validTier({ ...FORM, id: "dos_horas" }).id, "dos_horas");
});

test("a plan's form says the first field that is wrong, in the form's order", () => {
  for (const [wrong, field] of [
    [{ name: "" }, "name"],
    [{ name: "a".repeat(61) }, "name"],
    [{ name: "a\tb" }, "name"],
    [{ id: "Basico" }, "id"],
    [{ id: "b x" }, "id"],
    [{ id: "_basico" }, "id"],
    [{ id: "a".repeat(33) }, "id"],
    [{ id: "1basico" }, "id"],
    [{ price: "" }, "price"],
    [{ price: "49.999" }, "price"],
    [{ price: "-1" }, "price"],
    [{ price: "S/ 49" }, "price"],
    [{ price: "10001" }, "price"],
    [{ hours: "0" }, "hours"],
    [{ hours: "721" }, "hours"],
    [{ hours: "diez" }, "hours"],
    [{ sessions: "0" }, "sessions"],
    [{ sessions: "169" }, "sessions"],
    [{ sessions: "2.5" }, "sessions"],
    [{ position: "" }, "position"],
    [{ position: "-1" }, "position"],
    [{ position: "1001" }, "position"],
    [{ name: "", id: "B", price: "x" }, "name"],
  ] as const) {
    const read = readTier({ ...FORM, ...wrong });
    assert.equal(read.field, field, JSON.stringify(wrong));
    assert.equal(read.tier, undefined);
    assert.ok(read.error && read.error.length > 10);
  }
});

test("a plan is shown in its form in soles and hours, and a new one starts active", () => {
  assert.deepEqual(tierFields({ id: "basico", name: "Básico", price_cents: 4990, minutes_per_month: 450, sessions_per_week: null, position: 1, active: false }), {
    id: "basico",
    name: "Básico",
    price: "49.90",
    hours: "7.5",
    sessions: "",
    position: "1",
    active: false,
  });
  assert.deepEqual(tierFields(null), { id: "", name: "", price: "", hours: "", sessions: "", position: "", active: true });
  // What the form shows reads back to the same plan.
  const tier = { id: "plus", name: "Plus", price_cents: 12345, currency: "PEN", minutes_per_month: 1210, sessions_per_week: 5, active: true, position: 3 };
  assert.deepEqual(readTier(tierFields(tier)).tier, tier);
});
