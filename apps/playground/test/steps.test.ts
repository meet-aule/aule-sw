// The rules the page follows between the Figma's screens (web/src/steps.ts).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  DATED,
  FIRST_PLAN,
  KINDS,
  REVIEW,
  SCREENS,
  SEGMENTS,
  afterConsent,
  canStart,
  codeDigits,
  defaultSubject,
  greeting,
  kindKey,
  maskEmail,
  objectiveFor,
  planLine,
  planName,
  progressAt,
  sessionZero,
  startOf,
  tierWords,
} from "../web/src/steps.ts";
import { objectiveFrom } from "../src/students.ts";
import { words } from "../web/src/first-steps.ts";

const drawn = (id: string, flow?: string) =>
  progressAt(id, flow)
    ?.map((part) => `${part.done}/${part.steps}${part.current ? "*" : ""}`)
    .join(" ") ?? "plain";

test("registration ends at the profile and the optional family questions have their own three steps", () => {
  assert.deepEqual(
    SEGMENTS.map((part) => [part.name, part.steps]),
    [
      ["Tu cuenta", 2],
      ["Su perfil", 3],
      ["Sus clases", 3],
    ],
  );
  const expected = {
    p01: "plain",
    p03: "plain",
    p04: "2/2 1/3*",
    "p04-keep": "2/2 2/3*",
    "p10-name": "2/2 3/3*",
    "family-about": "2/2 3/3 1/3*",
    "family-hopes": "2/2 3/3 2/3*",
    "family-care": "2/2 3/3 3/3*",
  };
  for (const [id, parts] of Object.entries(expected)) assert.equal(drawn(id), parts, id);
  // Wherever there is progress, one part is the current one.
  for (const id of Object.keys(SCREENS)) {
    const parts = progressAt(id);
    if (parts) assert.equal(parts.filter((part) => part.current).length, 1, id);
  }
});

test("outside registration and the questions, the header is the plain line", () => {
  for (const id of ["p01", "p03", "p14", "p15", "home", "summaries", "editor"]) assert.equal(drawn(id), "plain", id);
  for (const id of ["p01", "p03"]) assert.equal(drawn(id, "back"), "plain", `${id} coming back`);
  assert.equal(drawn("p04", "back"), "2/2 1/3*", "adding a child is onboarding, whoever starts it");
});

test("the family goes from home straight to how the student is, what is hoped for and what to be careful with, with no intro or grade", () => {
  let back = "home";
  for (const id of ["family-about", "family-hopes", "family-care"]) {
    assert.equal(SCREENS[id].auth, "in", id);
    assert.equal(SCREENS[id].needs, "interview", id);
    assert.equal(SCREENS[id].surface, "paper", id);
    assert.equal(SCREENS[id].back, back, id);
    back = id;
  }
  assert.ok(!("p05" in SCREENS) && !("p06-grade" in SCREENS));
});

test("the profile ends with the name", () => {
  // Consent leads to what is kept, then to the name; both need it, and there is no P12 after them (D61).
  assert.equal(SCREENS["p04-keep"].back, "p04");
  assert.equal(SCREENS["p04-keep"].needs, "consent");
  assert.equal(SCREENS["p10-name"].back, "p04-keep");
  assert.equal(SCREENS["p10-name"].needs, "consent");
  assert.ok(!("p12" in SCREENS));
  for (const [id, screen] of Object.entries(SCREENS)) assert.notEqual(screen.back, "p12", id);
});

test("the consent and the name show signed in or out, and what is kept is asked next of a family signed in only (AUL-59)", () => {
  // A family adding a child and a new visitor, who gives the email after them, share these two alone.
  assert.deepEqual(Object.keys(SCREENS).filter((id) => SCREENS[id].auth === "any"), ["p04", "p10-name"]);
  assert.equal(SCREENS["p04-keep"].auth, "in");
  // «Autorizo»: signed in, on to what is kept, as before; signed out, on to the name, and what is kept waits for the account.
  assert.equal(afterConsent(true), "p04-keep");
  assert.equal(afterConsent(false), "p10-name");
});

test("each tile of A04 asks for its kind, a review for a past exam and an undecided choice for no objective, and the server takes them all", () => {
  assert.deepEqual(
    KINDS.map((tile) => [tile.kind, tile.key, tile.icon]),
    [
      ["homework", "kind_homework", "task_alt"],
      ["exam_prep", "kind_exam_prep", "assignment"],
      ["explore", "kind_explore", "school"],
      ["exam_review", "kind_exam_review", "check"],
      ["", "kind_none", "help_outline"],
    ],
  );
  // Their words are first-steps.js's, the Figma's in Spanish, and in English too.
  assert.equal(words(KINDS.at(-1)!.key, "es"), "No lo sé, ayúdame a elegir");
  assert.equal(words(REVIEW.key, "es"), "Revisar una evaluación que ya di");
  for (const tile of KINDS) {
    assert.ok(words(tile.key, "es") && words(tile.key, "en") && words(tile.key, "es") !== words(tile.key, "en"), tile.key);
  }
  assert.equal(objectiveFor(""), null, "«No lo sé» leaves the session to Aule");
  assert.equal(REVIEW.kind, "exam_review");
  for (const kind of ["homework", "exam_prep", "explore", REVIEW.kind]) {
    const objective = objectiveFor(kind, { subject: "matematica", topic: " fracciones ", due: "2026-11-27" });
    assert.ok(objective);
    assert.equal(objective.kind, kind);
    assert.equal(objective.topic, "fracciones");
    assert.deepEqual(objectiveFrom(objective), objective, `${kind} passes the server's check`);
    assert.ok(words(kindKey(kind), "es") && words(kindKey(kind), "en"), `${kind} has words for its details`);
  }
  assert.deepEqual(objectiveFrom(objectiveFor("explore")), { kind: "explore", subject: "other", topic: "", due: null });
});

test("a student's next session is their session zero only when they are known to have none", () => {
  assert.equal(sessionZero([]), true);
  assert.equal(sessionZero([{ seconds: 600 }]), false);
  // Sessions that could not be read are not none: SE00 asks, as before.
  assert.equal(sessionZero(null), false);
  assert.equal(sessionZero(undefined), false);
});

test("a day goes only with homework and evaluations", () => {
  assert.deepEqual(DATED, ["homework", "exam_prep"]);
  const due = "2026-11-27";
  assert.equal(objectiveFor("homework", { due })?.due, due);
  assert.equal(objectiveFor("exam_prep", { due })?.due, due);
  assert.equal(objectiveFor("explore", { due })?.due, null);
  assert.equal(objectiveFor("exam_review", { due })?.due, null);
  assert.equal(objectiveFor("homework", { due: "" })?.due, null);
});

test("a session starts on a subject the family wants, Matemática first, then the first the platform keeps, then «other»", () => {
  const kept = ["matematica", "comunicacion", "ciencia"];
  assert.equal(defaultSubject(["comunicacion", "matematica"], kept), "matematica");
  assert.equal(defaultSubject(["comunicacion", "ciencia"], kept), "comunicacion");
  assert.equal(defaultSubject(["latin"], kept), "matematica");
  assert.equal(defaultSubject([], ["ciencia", "ingles"]), "ciencia");
  assert.equal(defaultSubject(null, null), "other");
});

test("an address is shown with only its first two letters", () => {
  assert.equal(maskEmail("nombre@correo.com"), "no•••@correo.com");
  assert.equal(maskEmail("a@b.co"), "a•••@b.co");
  assert.equal(maskEmail("no address"), "");
});

test("a pasted code keeps its six digits", () => {
  for (const pasted of ["519 042", "519-042", " 5 1 9 0 4 2 ", "519042"]) assert.equal(codeDigits(pasted), "519042", pasted);
  assert.equal(codeDigits("51a9b04c2"), "519042", "letters are dropped");
  assert.equal(codeDigits("5190427"), "519042", "a seventh digit is cut");
});

test("the plan line: free access is open with no number in both languages, and a used day or an ended trial is closed", () => {
  for (const [lang, text] of [
    ["es", "Acceso gratuito: las sesiones no tienen costo."],
    ["en", "Free access: sessions cost nothing."],
  ]) {
    const free = planLine({ plan: "free", left: null, allowed: null, ends_at: null }, lang);
    assert.equal(free.open, true);
    assert.equal(free.text, text);
    // What free access is, never how many: the team may hold a family to so many sessions a day
    // (the platform's family_limits), and the plan it reports is the same with or without.
    assert.doesNotMatch(free.text, /sin límite|unlimited|ilimitad|\d/i, lang);
  }
  const now = Date.parse("2026-11-23T12:00:00Z");
  assert.deepEqual(planLine({ plan: "trial", ends_at: "2026-11-28T12:00:00Z", used: 3, allowed: 4, left: 1 }, "es", now), {
    text: "1 de 4 sesiones gratis · vence el 28 de noviembre",
    open: true,
  });
  assert.equal(planLine({ plan: "trial", ends_at: "2026-11-24T12:00:00Z", used: 4, allowed: 4, left: 0 }, "es", now).open, false);
  assert.equal(planLine({ plan: "none", left: 0 }).open, false);
  assert.deepEqual(planLine(null), { text: "", open: true });
});

test("the trial is said in one short line: sessions left of four and the day it ends, or that they are used", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const trial = { plan: "trial", ends_at: "2027-01-03T12:00:00Z", used: 1, allowed: 4, left: 3, period: "trial" };
  assert.deepEqual(planLine(trial, "es", now), { text: "3 de 4 sesiones gratis · vence el 3 de enero", open: true });
  assert.deepEqual(planLine(trial, "en", now), { text: "3 of 4 free sessions left · ends 3 January", open: true });
  // The fifth is refused: the line closes, whatever days are left.
  const used = { ...trial, used: 4, left: 0 };
  assert.deepEqual(planLine(used, "es", now), { text: "Usaste tus 4 sesiones gratis", open: false });
  assert.deepEqual(planLine(used, "en", now), { text: "You've used your 4 free sessions", open: false });
  // Not started yet (no session with the beta open): no date to say.
  assert.deepEqual(planLine({ ...trial, ends_at: null, used: 0, left: 4 }, "es", now), { text: "4 sesiones gratis · sin tarjeta", open: true });
});

// The free trial that asks for a card: with it off, the platform sends none of these plans and fields.
const TIER = { price_cents: 6900, sessions_per_week: null, minutes_per_month: null };

test("before the card's free days the plan line says the diagnosis is free and how many days come after", () => {
  const plan = { plan: "diagnosis", ends_at: null, used: 0, allowed: 0, left: 0, tier: TIER, free_diagnosis: true, card_trial_days: 7, renews: false };
  assert.deepEqual(planLine(plan, "es"), {
    text: "El diagnóstico de cada hijo es gratis, sin tarjeta. Después, con tu tarjeta, tienes 7 días gratis para toda la familia.", open: false,
  });
  assert.deepEqual(planLine(plan, "en"), {
    text: "Each child's first check-in is free, no card needed. Then, with your card, you have 7 free days for the whole family.", open: false,
  });
  // The days are the platform's: another number, and one, are said as they come.
  assert.match(planLine({ ...plan, card_trial_days: 14 }, "es").text, /tienes 14 días gratis/);
  assert.match(planLine({ ...plan, card_trial_days: 1 }, "es").text, /tienes 1 día gratis/);
  assert.equal(planLine({ ...plan, card_trial_days: null }, "es").text, "El diagnóstico de cada hijo es gratis.");
});

test("in the card's free days the plan line says until when, what is charged that day, and that nothing is once cancelled", () => {
  const now = Date.parse("2026-12-30T12:00:00Z");
  const plan = { plan: "card_trial", ends_at: "2027-01-06T17:00:00Z", used: 2, allowed: null, left: null, tier: TIER, free_diagnosis: false, card_trial_days: null, renews: true };
  assert.deepEqual(planLine(plan, "es", now), {
    text: "Tus días gratis duran hasta el 6 de enero. Ese día se cobran S/ 69, y luego S/ 69 cada mes. Si cancelas antes, no pagas nada.", open: true,
  });
  assert.deepEqual(planLine(plan, "en", now), {
    text: "Your free days last until 6 January. That day S/ 69 is charged, and then S/ 69 every month. If you cancel before, you pay nothing.", open: true,
  });
  assert.deepEqual(planLine({ ...plan, renews: false }, "es", now), {
    text: "Cancelaste la renovación: no se te cobrará nada. Puedes usar Aule hasta el 6 de enero.", open: true,
  });
  assert.deepEqual(planLine({ ...plan, renews: false }, "en", now), {
    text: "You cancelled the renewal: nothing will be charged. You can use Aule until 6 January.", open: true,
  });
  // The charge can arrive a few hours late, and by then cancelling no longer costs nothing.
  const late = planLine(plan, "es", Date.parse("2027-01-06T20:00:00Z"));
  assert.deepEqual(late, { text: "Tus días gratis terminaron el 6 de enero. Estamos confirmando el cobro de S/ 69.", open: true });
  // A cap of its tier closes it as it closes a paid plan.
  const capped = { ...plan, allowed: 3, left: 0 };
  assert.deepEqual(planLine(capped, "es", now), planLine({ ...capped, plan: "paid" }, "es", now));
  assert.equal(planLine(capped, "es", now).open, false);
});

test("a family with no free days left is told the diagnosis is still free, and where the plans are", () => {
  const plan = { plan: "none", left: 0, allowed: 0, tier: TIER, free_diagnosis: true, card_trial_days: null };
  assert.deepEqual(planLine(plan, "es"), {
    text: "Tu prueba gratis terminó. El diagnóstico de cada hijo sigue siendo gratis. Para las demás sesiones, abre «Pagos» en «Cuenta».", open: false,
  });
  assert.deepEqual(planLine(plan, "en"), {
    text: "Your free trial has ended. Each child's first check-in is still free. For other sessions, open “Billing” in “Account”.", open: false,
  });
});

test("a card whose charge has not gone through yet is not a trial that ended, and leaves nothing to buy", () => {
  const plan = { plan: "none", left: 0, allowed: 0, tier: TIER, free_diagnosis: true, card_trial_days: null, renews: true };
  assert.deepEqual(planLine(plan, "es"), {
    text: "Todavía no pudimos cobrar tu tarjeta. Las sesiones esperan hasta que se haga el cobro. Revisa «Pagos» en «Cuenta».", open: false,
  });
  assert.deepEqual(planLine(plan, "en"), {
    text: "We could not charge your card yet. Sessions wait until the charge goes through. Check “Billing” in “Account”.", open: false,
  });
  assert.equal(startOf(plan, { freeDiagnosis: false }, null), "closed");
  assert.equal(startOf(plan, { freeDiagnosis: true }, null), "diagnosis", "a sibling's free diagnosis does not wait for it");
  // Cancelled, the trial is what ended.
  assert.match(planLine({ ...plan, renews: false }, "es").text, /^Tu prueba gratis terminó\./);
});

test("what a student's row leads to is the student's own while only diagnoses are free", () => {
  const diagnosis = { plan: "diagnosis", allowed: 0, left: 0, free_diagnosis: true, card_trial_days: 7 };
  const none = { plan: "none", allowed: 0, left: 0, free_diagnosis: true, card_trial_days: null };
  const [toDo, done] = [{ freeDiagnosis: true }, { freeDiagnosis: false }];
  for (const plan of [diagnosis, none]) {
    assert.equal(startOf(plan, toDo, null), "diagnosis");
    assert.equal(startOf(plan, toDo, "android"), "diagnosis", "the free diagnosis works inside the family app");
    assert.equal(startOf(plan, done, "ios"), "closed", "and nothing is sold there");
    // A profile that could not be read: the platform decides when they start.
    assert.equal(startOf(plan, {}, null), "session");
    assert.deepEqual([canStart(plan, toDo), canStart(plan, done)], [true, false]);
  }
  assert.equal(startOf(diagnosis, done, null), "trial");
  assert.equal(startOf(none, done, null), "plans");
  // A plan that is open is the whole family's.
  for (const student of [toDo, done, {}]) {
    assert.equal(startOf({ plan: "card_trial", ends_at: "2027-01-06T17:00:00Z", allowed: null, left: null }, student, null), "session");
  }
});

test("a platform that sends none of the card trial's fields opens and closes every row as the family's plan does", () => {
  for (const plan of [
    undefined, null, { plan: "team" }, { plan: "free" }, { plan: "waitlist" }, { plan: "trial", allowed: 4, left: 1, ends_at: "2027-01-03T12:00:00Z" },
    { plan: "trial", allowed: 4, left: 0, ends_at: "2027-01-03T12:00:00Z" }, { plan: "paid", allowed: 3, left: 0, ends_at: "2027-01-03T12:00:00Z" }, { plan: "none", left: 0, tier: TIER },
  ]) {
    const open = planLine(plan).open;
    for (const app of [null, "android"]) assert.equal(startOf(plan, {}, app), open ? "session" : "closed", plan?.plan);
    assert.equal(canStart(plan, {}), open, plan?.plan);
  }
});

test("a trial with no cap on its sessions says no number and never closes on one", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const trial = { plan: "trial", ends_at: "2026-12-11T12:00:00Z", used: 9, allowed: null, left: null, period: "trial" };
  assert.deepEqual(planLine(trial, "es", now), { text: "Prueba gratis · vence el 11 de diciembre", open: true });
  assert.deepEqual(planLine(trial, "en", now), { text: "Free trial · ends 11 December", open: true });
  assert.deepEqual(planLine({ ...trial, ends_at: null, used: 0 }, "es", now), { text: "Prueba gratis · sin tarjeta", open: true });
  assert.deepEqual(planLine({ ...trial, ends_at: null, used: 0 }, "en", now), { text: "Free trial · no card", open: true });
  // A number the platform does not say is not made up here.
  assert.deepEqual(planLine({ plan: "trial", ends_at: null }, "en", now), { text: "Free trial · no card", open: true });
});

test("a plan the team gives at no cost, as the closed beta's, says its name and that it is free, with no price", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const beta = {
    plan: "granted", ends_at: "2027-01-03T12:00:00Z", used: 1, allowed: 3, left: 2, period: "week",
    price: { amount_cents: 0, currency: "PEN", sessions_per_week: 3 },
    tier: { id: "beta", name: "Beta cerrada", price_cents: 0, currency: "PEN", sessions_per_week: 3, minutes_per_month: null },
  };
  assert.deepEqual(planLine(beta, "es", now), { text: "Beta cerrada · gratis · quedan 2 de 3 sesiones. Cada sesión se recupera a los 7 días de usarla.", open: true });
  assert.deepEqual(planLine(beta, "en", now), { text: "Beta cerrada · free · 2 of 3 sessions left. Each session returns 7 days after use.", open: true });
  assert.equal(planLine({ ...beta, used: 2, left: 1 }, "es", now).text,
    "Beta cerrada · gratis · queda 1 sesión de 3. Cada sesión se recupera a los 7 días de usarla.");
  assert.deepEqual(planLine({ ...beta, used: 3, left: 0 }, "es", now), {
    text: "Beta cerrada · gratis · ya usaste las 3 sesiones. Cada sesión se recupera a los 7 días de usarla.",
    open: false,
  });
  assert.deepEqual(planLine({ ...beta, allowed: null, left: null, tier: { ...beta.tier, sessions_per_week: null } }, "es", now), {
    text: "Beta cerrada · gratis",
    open: true,
  });
  for (const lang of ["es", "en"]) assert.doesNotMatch(planLine(beta, lang, now).text, /S\/|plan Aule|Aule plan/);
});

test("a plan's minute allowance can block study with weekly sessions left", () => {
  const plan = { plan: "paid", left: 2, allowed: 3, minutes_allowed: 60, minutes_left: 4, ends_at: "2027-01-03T12:00:00Z" };
  assert.equal(planLine(plan, "es").open, false);
});

test("billing distinguishes the plan end date from session recovery, and an expired plan keeps the checkout terms", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  const price = { amount_cents: 5900, currency: "PEN", sessions_per_week: 3 };
  // Paid subscriptions and access granted by the team have the same rolling allowance.
  for (const kind of ["paid", "granted"]) {
    const line = planLine({ plan: kind, ends_at: "2026-12-20T12:00:00Z", left: 2, allowed: 3, price }, "es", now);
    assert.equal(line.open, true);
    assert.equal(line.text, "2 de 3 sesiones disponibles\nPlan vigente hasta el 20 de diciembre.", kind);
    assert.doesNotMatch(line.text, /regalado/);
  }
  const used = planLine({ plan: "granted", ends_at: "2026-12-20T12:00:00Z", left: 0, allowed: 3, price }, "es", now);
  assert.equal(used.open, false);
  assert.equal(used.text, "Usaste tus 3 sesiones. Recuperas cada una 7 días después de usarla.\nPlan vigente hasta el 20 de diciembre.");
  const tier = { price_cents: 5900, sessions_per_week: 3, minutes_per_month: null };
  assert.deepEqual(planLine({ plan: "none", left: 0, allowed: 0, price, tier }, "es", now), {
    text: "Tu prueba gratis terminó. El plan Aule cuesta S/59 al mes e incluye 3 sesiones cada 7 días. Abre «Pagos» en «Cuenta».",
    open: false,
  });
  // With no plan on sale there is no price to say.
  assert.deepEqual(planLine({ plan: "none", left: 0, allowed: 0, tier: null }, "es", now), { text: "Tu prueba gratis terminó.", open: false });
});

test("the plan line of a tier without a weekly cap counts minutes, never closes on a null, and says when the month is used", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  const hours = { plan: "paid", ends_at: "2026-12-20T12:00:00Z", used: 4, allowed: null, left: null, minutes_allowed: 600 };
  const usage = { ...hours, minutes_used: 125, minutes_left: 475 };
  assert.deepEqual(planLine(usage, "es", now), {
    text: "El plan Aule hasta el 20 de diciembre: te quedan 475 minutos de 600 en estos 30 días.",
    open: true,
  });
  assert.equal(
    planLine({ ...hours, minutes_left: 30 }, "en", now).text,
    "The Aule plan until 20 December: you have 30 minutes left of 600 in these 30 days.",
  );
  // Fewer than five minutes left: the platform starts no session (plans::MIN_SESSION_MINUTES).
  for (const left of [4, 0]) {
    const used = planLine({ ...hours, minutes_left: left }, "es", now);
    assert.equal(used.open, false, String(left));
    assert.match(used.text, /ya usaste los 600 minutos de estos 30 días/);
  }
  assert.equal(planLine({ ...hours, minutes_left: 5 }, "es", now).open, true);
  // A month used closes the line even with sessions left in the week.
  assert.equal(planLine({ ...hours, allowed: 3, left: 2, minutes_left: 0 }, "es", now).open, false);
  // No cap at all.
  assert.deepEqual(planLine({ ...hours, minutes_allowed: null, minutes_left: null }, "es", now), {
    text: "El plan Aule hasta el 20 de diciembre.",
    open: true,
  });
});

test("the platform's first plan is named in the family's language, and any other as the team wrote it", async () => {
  assert.equal(planName(FIRST_PLAN, "es"), "Plan mensual");
  assert.equal(planName(FIRST_PLAN, "en"), "Monthly plan");
  assert.equal(planName("Diez horas", "en"), "Diez horas");
  const plans = await readFile(new URL("../../platform/src/plans.rs", import.meta.url), "utf8");
  assert.equal(plans.match(/const FIRST_PLAN: &str = "([^"]+)"/)?.[1], FIRST_PLAN);
  assert.match(plans, /pub fn before_tiers\(\) -> Self \{.*?name: FIRST_PLAN/s);
  // The platform's emails call it as the app does.
  assert.equal(plans.match(/name == FIRST_PLAN && language != "en" \{ "([^"]+)"/)?.[1], planName(FIRST_PLAN, "es"));
});

test("tier labels and renewal consent use the quoted terms in both languages", () => {
  const hours = { name: "Diez horas", price_cents: 6900, sessions_per_week: null, minutes_per_month: 600 };
  assert.deepEqual(tierWords(hours, "es"), {
    price: "69",
    includes: "600 minutos cada 30 días",
    consent: "Autorizo la renovación automática de S/69 cada mes. Puedo cancelarla desde mi cuenta.",
  });
  assert.deepEqual(tierWords({ ...hours, sessions_per_week: 2 }, "en"), {
    price: "69",
    includes: "2 sessions in any 7 days and 600 minutes in any 30 days",
    consent: "I authorize automatic renewal at S/69 every month. I can cancel from my account.",
  });
  // An ended trial is offered the tier on sale, not the old plan's words.
  const now = Date.parse("2026-11-23T12:00:00Z");
  const price = { amount_cents: 6900, currency: "PEN", sessions_per_week: null };
  const over = planLine({ plan: "none", left: 0, allowed: 0, price, tier: hours }, "es", now);
  assert.equal(over.text, "Tu prueba gratis terminó. El plan Aule cuesta S/69 al mes e incluye 600 minutos cada 30 días. Abre «Pagos» en «Cuenta».");
});

test("a family on the beta's waitlist is told so in both languages, and cannot start", () => {
  const plan = { plan: "waitlist", allowed: 0, left: 0, waitlist: true };
  for (const [lang, pattern] of [["es", /lista de espera/], ["en", /waiting list/]] as const) {
    const line = planLine(plan, lang);
    assert.equal(line.open, false);
    assert.match(line.text, pattern);
  }
});

test("P13 welcomes back only a browser that signed in before", () => {
  assert.equal(greeting(true), "¡Qué bueno que estés de vuelta!");
  assert.equal(greeting(false), "Te damos la bienvenida");
});

test("every screen has its surface, a way back that exists, and the Figma nodes it follows", () => {
  for (const [id, screen] of Object.entries(SCREENS)) {
    assert.ok(["paper", "ink"].includes(screen.surface), id);
    assert.ok(["in", "out", "any"].includes(screen.auth), id);
    if (screen.back) assert.ok(screen.back in SCREENS, `${id} goes back to ${screen.back}`);
    assert.ok(screen.nodes.length > 0 && screen.nodes.every((node) => /^\d+:\d+$/.test(node)), id);
  }
});

test("a signed-out visit starts at the shared entry, and the code goes back to it (D42)", () => {
  assert.equal(SCREENS.p01.back, null);
  assert.equal(SCREENS.p03.back, "p01");
  for (const retired of ["c00", "c01", "p02", "p03-name", "p13"]) assert.ok(!(retired in SCREENS));
  assert.equal(SCREENS.summaries.auth, "in");
  assert.equal(SCREENS.summaries.needs, "summaries");
  assert.equal(SCREENS.summaries.back, "home");
});

test("the web has no hand-off screen: A02 and its «Pásale el dispositivo» are the device's alone (D72)", () => {
  assert.ok(!("a02" in SCREENS));
  assert.ok(Object.values(SCREENS).every((screen) => screen.needs !== "handoff"));
});
