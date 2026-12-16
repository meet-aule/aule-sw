// The rules the page follows between the Figma's screens (web/src/steps.ts).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DATED,
  KINDS,
  LIKES,
  REVIEW,
  SCREENS,
  SEGMENTS,
  codeDigits,
  defaultSubject,
  greeting,
  interestsFrom,
  kindKey,
  maskEmail,
  objectiveFor,
  planLine,
  progressAt,
  sessionZero,
  tierWords,
} from "../web/src/steps.ts";
import { objectiveFrom } from "../src/students.ts";
import { words } from "../web/src/first-steps.ts";

const drawn = (id: string, flow?: string) =>
  progressAt(id, flow)
    ?.map((part) => `${part.done}/${part.steps}${part.current ? "*" : ""}`)
    .join(" ") ?? "plain";

test("the progress has two named parts, the profile of 3 steps, filled up to the step showing: the interview left the onboarding (D34, D61)", () => {
  assert.deepEqual(
    SEGMENTS.map((part) => [part.name, part.steps]),
    [
      ["Tu cuenta", 2],
      ["Su perfil", 3],
    ],
  );
  const expected = {
    p01: "plain",
    p03: "plain",
    p04: "2/2 1/3*",
    "p04-keep": "2/2 2/3*",
    "p10-name": "2/2 3/3*",
  };
  for (const [id, parts] of Object.entries(expected)) assert.equal(drawn(id), parts, id);
  // Wherever there is progress, one part is the current one.
  for (const id of Object.keys(SCREENS)) {
    const parts = progressAt(id);
    if (parts) assert.equal(parts.filter((part) => part.current).length, 1, id);
  }
});

test("outside the onboarding, and for a family coming back, the header is the plain line", () => {
  for (const id of ["p01", "p03", "p14", "p15", "home", "summaries", "editor", "p05", "p06", "p06-grade", "p07"]) assert.equal(drawn(id), "plain", id);
  for (const id of ["p01", "p03"]) assert.equal(drawn(id, "back"), "plain", `${id} coming back`);
  assert.equal(drawn("p04", "back"), "2/2 1/3*", "adding a child is onboarding, whoever starts it");
});

test("the interview is for a child the family has, from the home, the grade first; P12 is folded into the name (D34)", () => {
  for (const id of ["p05", "p06-grade", "p06", "p07"]) {
    assert.equal(SCREENS[id].needs, "interview", id);
    assert.equal(SCREENS[id].progress, null, id);
  }
  // P05 goes back to the home; then the grade, the expectations and the likes, in that order.
  assert.equal(SCREENS.p05.back, "home");
  assert.equal(SCREENS["p06-grade"].back, "p05");
  assert.equal(SCREENS.p06.back, "p06-grade");
  assert.equal(SCREENS.p07.back, "p06");
  // Consent leads to what is kept, then to the name; both need it, and there is no P12 after them (D61).
  assert.equal(SCREENS["p04-keep"].back, "p04");
  assert.equal(SCREENS["p04-keep"].needs, "consent");
  assert.equal(SCREENS["p10-name"].back, "p04-keep");
  assert.equal(SCREENS["p10-name"].needs, "consent");
  assert.ok(!("p12" in SCREENS));
  for (const [id, screen] of Object.entries(SCREENS)) assert.notEqual(screen.back, "p12", id);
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

test("what a child likes is what was picked and typed, in lower case, without repeats, ten at most of 40 letters each", () => {
  assert.deepEqual(LIKES, ["Deportes", "Videojuegos", "Animales y naturaleza", "Espacio y ciencia", "Música y arte", "Libros e historias"]);
  assert.deepEqual(interestsFrom(["Deportes", "Espacio y ciencia"], " Dinosaurios, cocinar; ajedrez, deportes ").interests, [
    "deportes",
    "espacio y ciencia",
    "dinosaurios",
    "cocinar",
    "ajedrez",
  ]);
  assert.deepEqual(interestsFrom([], " , ;").interests, [], "nothing chosen is fine");
  assert.equal(interestsFrom(LIKES, "a, b, c, d").interests?.length, 10);
  assert.deepEqual(interestsFrom(LIKES, "a, b, c, d, e"), { error: "too_many" });
  assert.deepEqual(interestsFrom([], "x".repeat(41)), { error: "too_long" });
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
    // What free access is, never how many: the service may hold a family to so many sessions a day
    // (the platform's AULE_FREE_SESSIONS_PER_DAY), and the plan it reports is the same with or without.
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
  // A platform that does not say how many still reads right.
  assert.equal(planLine({ plan: "trial", ends_at: null, left: 4 }, "en", now).text, "4 free sessions · no card");
});

test("a campaign's family is told no count of its trial: no line while a session can start, and why not, with no number, when none can", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const trial = { plan: "trial", ends_at: "2027-01-03T12:00:00Z", used: 1, allowed: 4, left: 3, period: "trial", campaign: true };
  for (const lang of ["es", "en"]) {
    // Not started, and with sessions left: nothing to say, and a session starts.
    assert.deepEqual(planLine({ ...trial, ends_at: null, used: 0, left: 4 }, lang, now, null), { text: "", open: true }, lang);
    assert.deepEqual(planLine(trial, lang, now, null), { text: "", open: true }, lang);
  }
  // Used: closed, in a refused session's words, which give no number; inside the family app, the app's own.
  const used = { ...trial, used: 4, left: 0 };
  assert.deepEqual(planLine(used, "es", now, null), { text: "Usaste tus sesiones gratis. Mira «Pagos».", open: false });
  assert.deepEqual(planLine(used, "en", now, null), { text: "You've used your free sessions. See “Billing”.", open: false });
  assert.deepEqual(planLine(used, "es", now, "android"), { text: "Usaste tus sesiones gratis.", open: false });
  // After the trial the plan on sale is offered as to every family; any other family's trial is counted as before.
  const over = { plan: "none", left: 0, allowed: 0, price: { amount_cents: 5900, currency: "PEN", sessions_per_week: 3 } };
  assert.deepEqual(planLine({ ...over, campaign: true }, "es", now, null), planLine(over, "es", now, null));
  assert.deepEqual(planLine({ ...trial, campaign: false }, "es", now, null), { text: "3 de 4 sesiones gratis · vence el 3 de enero", open: true });
});

test("a plan the team gives at no cost, as the closed beta's, says its name and that it is free, with no price", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const beta = {
    plan: "granted", ends_at: "2027-01-03T12:00:00Z", used: 1, allowed: 3, left: 2, period: "week",
    price: { amount_cents: 0, currency: "PEN", sessions_per_week: 3 },
    tier: { id: "beta", name: "Beta cerrada", price_cents: 0, currency: "PEN", sessions_per_week: 3, minutes_per_month: null },
  };
  assert.deepEqual(planLine(beta, "es", now), { text: "Beta cerrada · gratis · 2 de 3 sesiones esta semana", open: true });
  assert.deepEqual(planLine(beta, "en", now), { text: "Beta cerrada · free · 2 of 3 sessions left this week", open: true });
  assert.equal(planLine({ ...beta, used: 3, left: 0 }, "es", now).open, false);
  assert.deepEqual(planLine({ ...beta, allowed: null, left: null, tier: { ...beta.tier, sessions_per_week: null } }, "es", now), {
    text: "Beta cerrada · gratis",
    open: true,
  });
  for (const lang of ["es", "en"]) assert.doesNotMatch(planLine(beta, lang, now).text, /S\/|plan Aule|Aule plan/);
});

test("the plan line says the plan in its own words: «el plan Aule», S/59 al mes, 3 sesiones cada 7 días", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  const price = { amount_cents: 5900, currency: "PEN", sessions_per_week: 3 };
  // Paid subscriptions and access granted by the team have the same rolling allowance.
  for (const kind of ["paid", "granted"]) {
    const line = planLine({ plan: kind, ends_at: "2026-12-20T12:00:00Z", left: 2, allowed: 3, price }, "es", now);
    assert.equal(line.open, true);
    assert.match(line.text, /^El plan Aule hasta el 20 de diciembre: te quedan 2 sesiones de 3 en estos 7 días\.$/, kind);
    assert.doesNotMatch(line.text, /regalado/);
  }
  const used = planLine({ plan: "granted", ends_at: "2026-12-20T12:00:00Z", left: 0, allowed: 3, price }, "es", now);
  assert.equal(used.open, false);
  assert.match(used.text, /ya usaste las 3 sesiones de estos 7 días; cada una vuelve a los 7 días de usarla\.$/);
  assert.deepEqual(planLine({ plan: "none", left: 0, allowed: 0, price }, "es", now), {
    text: "Tu prueba gratis terminó. El plan Aule cuesta S/59 al mes e incluye 3 sesiones cada 7 días. Abre «Pagos» para ver tus opciones.",
    open: false,
  });
  assert.doesNotMatch(planLine({ plan: "none", left: 0 }).text, /suscrib|por semana|pronto/i);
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
  assert.equal(over.text, "Tu prueba gratis terminó. El plan Aule cuesta S/69 al mes e incluye 600 minutos cada 30 días. Abre «Pagos» para ver tus opciones.");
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
    assert.ok(["in", "out"].includes(screen.auth), id);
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

test("a02, the hand-off, is web-only after the device's A02, on ink: no progress, it needs the child handed over, and it goes back to the home", () => {
  const { a02 } = SCREENS;
  assert.equal(a02.code, "", "A02 was deleted from the Figma on 1 Dec 2026");
  assert.deepEqual(a02.nodes, ["190:806", "410:1375"]);
  assert.equal(a02.surface, "ink");
  assert.equal(a02.auth, "in");
  assert.equal(a02.progress, null);
  assert.equal(drawn("a02"), "plain");
  assert.equal(a02.needs, "handoff");
  assert.equal(a02.back, "home");
});
