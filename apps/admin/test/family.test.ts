// A family's page (web/src/screens/Family) as it is built: the
// id in the address checked before anything is asked, every section drawn as
// text, its sessions and notices a page at a time, its plan granted or ended
// from the page, its place in the closed beta and its month's hours, and the
// provider that recognizes its speech chosen there.
process.env.TZ = "America/Lima";

import assert from "node:assert/strict";
import { test } from "node:test";

import { type ApiAnswer, type ApiReply, type Opened, open, rows, settle, walk } from "./dom.ts";

const ID = "01a1f5f4-ede7-7028-a524-9d8e2f36b92d";
const CURSOR = `1795619045123456_${ID}`;
const at = (day: string, time = "15:00:00") => `2026-11-${day}T${time}Z`;
const absent = { granted: false, at: null, source: null };
const FAMILY = {
  id: ID,
  name: "Quispe Mamani",
  source: "cesar",
  created_at: at("05"),
  guardians: [
    { name: "Rosa", email: "rosa@example.org", language: "es", created_at: at("05"), notices_by_email: true, notices_by_push: true },
    { name: "Jorge", email: "jorge@example.org", language: "en", created_at: at("06"), notices_by_email: true, notices_by_push: false },
  ],
  children: [
    {
      nickname: "Mateo",
      age: 10,
      grade: "P4",
      created_at: at("05"),
      consent: { voice: { granted: true, at: at("05"), source: "app" }, transcripts: absent, memory: { granted: true, at: at("06"), source: "papel" } },
    },
    { nickname: "Lucía", age: null, grade: null, created_at: at("07"), consent: { voice: { granted: false, at: at("09"), source: "app" }, transcripts: absent, memory: absent } },
  ],
  standing: { plan: "granted", ends_at: "2026-12-23T15:00:00Z", used: 1, allowed: 3, left: 2, period: "week" },
  trial: { started_at: at("08"), ends_at: at("15") },
  plans: [
    { plan: "granted", starts_at: at("23"), ends_at: "2026-12-23T15:00:00Z", note: "Pagó con Yape", granted_by: "team@example.org", created_at: at("23"), cancelled_at: null },
    { plan: "granted", starts_at: at("13"), ends_at: at("20"), note: null, granted_by: null, created_at: at("13"), cancelled_at: null },
    { plan: "paid", starts_at: at("01"), ends_at: at("10"), note: null, granted_by: null, created_at: at("01"), cancelled_at: null },
  ],
  sessions: { started: 25, last_started_at: at("25", "17:02:00"), open: 1 },
  hearing: { choice: null, default: "deepgram", choices: ["deepgram", "assemblyai"] },
};
// The one in progress has no hearing yet: its agent says which at the end.
const SESSIONS = [
  { created_at: at("25", "17:02:00"), started_at: at("25", "17:02:20"), seconds: null, status: "active", end_reason: null, engine: true, via: "web", child: "Mateo", audience: "child", hearing: null },
  { created_at: at("24", "15:00:00"), started_at: at("24", "15:00:20"), seconds: 1200, status: "ended", end_reason: "child_ended", engine: false, via: "device", child: "Lucía", audience: "child", hearing: "assemblyai" },
  { created_at: at("23", "15:00:00"), started_at: null, seconds: null, status: "ended", end_reason: "device_offline", engine: false, via: "web", child: "Mateo", audience: "child", hearing: null },
];
/** The family's hearing as the platform answers a choice of it. */
const hearing = (choice: string | null) => ({ ...FAMILY.hearing, choice });
/** The choices on the page: each one's text, what it sends and whether it is marked. */
const choices = ($: Opened["$"]) => $("hearing-options").children.map(({ children: [input, words] }) => [words.textContent, input.value, input.checked]);
/** Marks one choice, as a click on its radio button does to the others of its group. */
function mark($: Opened["$"], value: string) {
  for (const { children: [input] } of $("hearing-options").children) input.checked = input.value === value;
}
const NOTICES = [
  { kind: "session_summary", created_at: at("25", "16:37:00"), child: "Mateo", read_at: null, emailed_at: at("25", "16:38:00"), pushed_at: null },
  { kind: "attention", created_at: at("24", "07:07:00"), child: null, read_at: at("24", "08:07:00"), emailed_at: null, pushed_at: at("24", "07:08:00") },
];

/** The platform as the console passes it on: this family, its sessions and its notices. */
function platform(overrides: Record<string, ApiReply | ((init: RequestInit) => ApiReply)> = {}): ApiAnswer {
  const answers: typeof overrides = {
    [`/api/families/${ID}`]: { status: 200, body: FAMILY },
    [`/api/families/${ID}/sessions?limit=20`]: { status: 200, body: { sessions: SESSIONS, next: null } },
    [`/api/families/${ID}/notices?limit=20`]: { status: 200, body: { notices: NOTICES, next: null } },
    ...overrides,
  };
  return (path, init) => {
    // A write answers as a granted plan does, unless the test says what this one answers.
    if (init.method === "POST" && !(path in answers)) return { status: 201, body: { plan: "granted" } };
    const answer = answers[path] ?? { status: 404, body: { error: "not_found" } };
    return typeof answer === "function" ? answer(init) : answer;
  };
}

test("an address that names no family's id is told so, and nothing is asked", async () => {
  for (const search of ["", "?id=", "?id=x", `?id=${ID.toUpperCase()}`, `?id=${ID}/sessions`, "?id=../../api/sessions/open", `?family=${ID}`]) {
    const opened = await open("/family", { search, answer: platform() });
    assert.deepEqual(opened.asked, [], search);
    assert.equal(opened.$("message").textContent, "Esa familia no existe.", search);
    assert.equal(opened.$("family").hidden, true, search);
  }
});

test("a family that is no longer there is told so", async () => {
  const opened = await open("/family", { search: `?id=${ID}`, answer: platform({ [`/api/families/${ID}`]: { status: 404, body: { error: "not_found" } } }) });
  assert.deepEqual(opened.asked.map(({ path }) => path), [`/api/families/${ID}`]);
  assert.equal(opened.$("message").textContent, "Esa familia ya no existe.");
  assert.equal(opened.$("family").hidden, true);
});

test("the page shows the family's adults, children and consents, plan and trial, sessions and notices", async () => {
  const opened = await open("/family", { search: `?id=${ID}`, answer: platform() });
  const { $ } = opened;
  assert.deepEqual(opened.asked.map(({ path }) => path), [`/api/families/${ID}`, `/api/families/${ID}/sessions?limit=20`, `/api/families/${ID}/notices?limit=20`]);
  assert.equal($("family").hidden, false);
  assert.equal($("family-name").textContent, "Quispe Mamani");
  assert.equal($("family-facts").textContent, "Enlace: cesar · Se registró el 5 nov. 2026");
  assert.deepEqual(rows($("guardians")), [
    ["Rosa", "rosa@example.org", "español", "correo y teléfono", "5 nov."],
    ["Jorge", "jorge@example.org", "inglés", "correo", "6 nov."],
  ]);
  assert.deepEqual(rows($("children")), [
    ["Mateo", "10 años", "P4", "sí, 5 nov. (app)", "no", "sí, 6 nov. (papel)", "5 nov."],
    ["Lucía", "—", "—", "no, 9 nov. (app)", "no", "no", "7 nov."],
  ]);
  assert.equal($("plan").textContent, "Regalado hasta 23 dic. · quedan 2 de 3");
  assert.equal($("trial").textContent, "Prueba: del 8 nov. 2026 al 15 nov. 2026.");
  assert.equal($("ungrant").hidden, false);
  assert.deepEqual(rows($("plans")), [
    ["Regalado", "23 nov.", "23 dic.", "30", "Pagó con Yape", "team@example.org"],
    ["Regalado", "13 nov.", "20 nov.", "7", "—", "operador"],
    ["Pagado", "1 nov.", "10 nov.", "9", "—", "—"],
  ]);
  assert.equal($("sessions-summary").textContent, "25 sesiones empezadas; la última el 25 nov., 12:02; 1 abierta ahora.");
  assert.deepEqual(rows($("sessions")), [
    ["25 nov., 12:02", "Mateo", "—", "en curso", "motor", "web", "—"],
    ["24 nov., 10:00", "Lucía", "20 min", "la terminó el alumno", "libre", "aparato", "AssemblyAI"],
    ["23 nov., 10:00", "Mateo", "—", "nadie entró o se desconectó", "libre", "web", "—"],
  ]);
  // The provider that recognizes its speech: the server's own, named, is in force.
  assert.equal($("hearing-block").hidden, false);
  assert.deepEqual(choices($), [
    ["El del servidor (ahora Deepgram)", "", true],
    ["Deepgram", "deepgram", false],
    ["AssemblyAI", "assemblyai", false],
  ]);
  assert.equal($("hearing-done").hidden, true);
  assert.deepEqual(rows($("notices")), [
    ["25 nov., 11:37", "resumen de sesión", "Mateo", "—", "25 nov., 11:38", "—"],
    ["24 nov., 02:07", "atención", "—", "24 nov., 03:07", "—", "24 nov., 02:08"],
  ]);
  assert.equal($("more-sessions").hidden, true);
  assert.equal($("more-notices").hidden, true);
});

test("a family with a card sees its free days' end and whether the card is charged; once they are over, only among its plans", async () => {
  const days = { plan: "card_trial", starts_at: "2026-12-30T15:00:00Z", ends_at: "2027-01-06T15:00:00Z", note: null, granted_by: null };
  const standing = { plan: "card_trial", ends_at: days.ends_at, used: 1, allowed: null, left: null, period: "week", tier: { id: "paid", name: "Mensual" }, renews: true };
  const page = async (changes: object) => (await open("/family", { search: `?id=${ID}`, answer: platform({ [`/api/families/${ID}`]: { status: 200, body: { ...FAMILY, plans: [days], ...changes } } }) })).$;
  const running = await page({ standing });
  assert.equal(running("plan").textContent, "Prueba con tarjeta · Mensual hasta 6 ene.");
  assert.equal(running("trial").textContent, "Prueba con tarjeta: gratis hasta el 6 ene. 2027. Ese día se cobra la tarjeta.");
  assert.equal(running("trial").hidden, false);
  assert.equal(running("ungrant").hidden, true);
  assert.deepEqual(rows(running("plans")), [["Prueba con tarjeta", "30 dic.", "6 ene.", "7", "—", "—"]]);
  const cancelled = await page({ standing: { ...standing, renews: false } });
  assert.equal(cancelled("trial").textContent, "Prueba con tarjeta: gratis hasta el 6 ene. 2027. No se cobrará la tarjeta.");
  const over = await page({ standing: { plan: "none", ends_at: null, used: 0, allowed: 0, left: 0 } });
  assert.equal(over("plan").textContent, "Sin plan");
  assert.equal(over("trial").hidden, true);
  const unpaid = await page({ standing: { plan: "none", ends_at: null, used: 0, allowed: 0, left: 0, renews: true }, trial: null });
  assert.equal(unpaid("plan").textContent, "Sin plan · todavía no se pudo cobrar su tarjeta");
  // A family that was given a plan and has no trial without a card, by the platform's word.
  const given = await page({ standing: FAMILY.standing, plans: FAMILY.plans, trial: null });
  assert.equal(given("plan").textContent, "Regalado hasta 23 dic. · quedan 2 de 3");
  assert.equal(given("trial").hidden, true);
  const waiting = await page({ standing: { plan: "trial" }, plans: [], trial: { started_at: null, ends_at: null, used: 0, sessions: 4 } });
  assert.equal(waiting("trial").textContent, "Prueba: sin empezar.");
  assert.equal(waiting("trial").hidden, false);
});

test("what the platform answers is drawn as text, never as HTML", async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const family = {
    ...FAMILY,
    name: hostile,
    source: "<b>x</b>",
    guardians: [{ ...FAMILY.guardians[0], name: "<i>Rosa</i>", email: "<a href=x>r</a>@example.org", language: "<s>es</s>" }],
    children: [{ ...FAMILY.children[0], nickname: "<script>alert(2)</script>", grade: "<u>P4</u>", consent: { voice: { granted: true, at: at("05"), source: "<em>app</em>" } } }],
    plans: [{ ...FAMILY.plans[0], note: "</td><td>nota", granted_by: "<b>team</b>@example.org" }],
    hearing: { choice: "<b>c</b>", default: "<i>d</i>", choices: ["<u>a</u>", "<b>c</b>"] },
  };
  const opened = await open("/family", {
    search: `?id=${ID}`,
    answer: platform({
      [`/api/families/${ID}`]: { status: 200, body: family },
      [`/api/families/${ID}/sessions?limit=20`]: { status: 200, body: { sessions: [{ ...SESSIONS[1], child: "<b>Lucía</b>", end_reason: "<i>x</i>", hearing: "<s>h</s>" }], next: null } },
      [`/api/families/${ID}/notices?limit=20`]: { status: 200, body: { notices: [{ ...NOTICES[0], kind: "<i>k</i>", child: "<b>M</b>" }], next: null } },
    }),
  });
  const { $ } = opened;
  assert.equal($("family-name").textContent, hostile);
  assert.equal($("family-facts").textContent, "Enlace: <b>x</b> · Se registró el 5 nov. 2026");
  assert.deepEqual(rows($("guardians"))[0].slice(0, 3), ["<i>Rosa</i>", "<a href=x>r</a>@example.org", "<s>es</s>"]);
  assert.deepEqual(rows($("children"))[0].slice(0, 4), ["<script>alert(2)</script>", "10 años", "<u>P4</u>", "sí, 5 nov. (<em>app</em>)"]);
  assert.deepEqual(rows($("plans"))[0].slice(4), ["</td><td>nota", "<b>team</b>@example.org"]);
  assert.deepEqual(rows($("sessions"))[0].slice(1, 4), ["<b>Lucía</b>", "20 min", "<i>x</i>"]);
  assert.equal(rows($("sessions"))[0].at(-1), "<s>h</s>");
  assert.deepEqual(choices($), [
    ["El del servidor (ahora <i>d</i>)", "", false],
    ["<u>a</u>", "<u>a</u>", false],
    ["<b>c</b>", "<b>c</b>", true],
  ]);
  assert.deepEqual([...new Set([...walk($("hearing-options"))].map((element) => element.tagName))].sort(), ["DIV", "INPUT", "LABEL"]);
  assert.deepEqual(rows($("notices"))[0].slice(1, 3), ["<i>k</i>", "<b>M</b>"]);
  for (const body of ["guardians", "children", "plans", "sessions", "notices"]) {
    const made = new Set([...walk($(body))].map((element) => element.tagName));
    assert.deepEqual([...made].sort(), ["TBODY", "TD", "TR"], body);
  }
});

test("«Más sesiones» and «Más avisos» bring the next pages under the first", async () => {
  const opened = await open("/family", {
    search: `?id=${ID}`,
    answer: platform({
      [`/api/families/${ID}/sessions?limit=20`]: { status: 200, body: { sessions: SESSIONS.slice(0, 2), next: CURSOR } },
      [`/api/families/${ID}/sessions?limit=20&before=${CURSOR}`]: { status: 200, body: { sessions: SESSIONS.slice(2), next: null } },
      [`/api/families/${ID}/notices?limit=20`]: { status: 200, body: { notices: NOTICES.slice(0, 1), next: CURSOR } },
      [`/api/families/${ID}/notices?limit=20&before=${CURSOR}`]: { status: 200, body: { notices: NOTICES.slice(1), next: null } },
    }),
  });
  const { $ } = opened;
  assert.equal($("more-sessions").hidden, false);
  assert.equal($("more-notices").hidden, false);
  await $("more-sessions").fire("click");
  await $("more-notices").fire("click");
  assert.equal(rows($("sessions")).length, 3);
  assert.equal(rows($("notices")).length, 2);
  assert.equal($("more-sessions").hidden, true);
  assert.equal($("more-notices").hidden, true);
});

test("a plan granted or ended from the page goes to this family, and the page shows it again", async () => {
  const opened = await open("/family", { search: `?id=${ID}`, answer: platform(), confirms: [false, true] });
  const { $ } = opened;
  await $("grant").fire("click");
  assert.equal($("grant-dialog").open, true);
  assert.equal($("grant-family").textContent, "Para «Quispe Mamani».");
  $("grant-days").value = "7";
  $("grant-note").value = "beca";
  await $("grant-form").fire("submit", { submitter: $("grant-save") });
  await settle();
  assert.equal($("grant-dialog").open, false);
  // «Quitar» asks first; a no is a no.
  await $("ungrant").fire("click");
  await $("ungrant").fire("click");
  await settle();
  const writes = opened.asked.filter(({ method }) => method === "POST").map(({ path, body }) => [path, JSON.parse(body!)]);
  assert.deepEqual(writes, [
    [`/api/families/${ID}/grant`, { days: 7, note: "beca" }],
    [`/api/families/${ID}/ungrant`, {}],
  ]);
  assert.equal(opened.asked.filter(({ path }) => path === `/api/families/${ID}`).length, 3, "the page after each write");
});

test("the provider that recognizes a family's speech is chosen and saved from the page, and the page shows what was kept", async () => {
  const path = `/api/families/${ID}/hearing`;
  const opened = await open("/family", {
    search: `?id=${ID}`,
    answer: platform({ [path]: (init) => {
      assert.ok(typeof init.body === "string");
      return { status: 200, body: hearing(JSON.parse(init.body).hearing) };
    } }),
  });
  const { $ } = opened;
  const sent = () => opened.asked.filter(({ method }) => method === "POST").map(({ path, body }) => [path, JSON.parse(body!)]);
  // Marking a choice sends nothing: only «Guardar cambios» does.
  mark($, "assemblyai");
  assert.deepEqual(sent(), []);
  await $("hearing-form").fire("submit");
  assert.deepEqual(sent(), [[path, { hearing: "assemblyai" }]]);
  assert.deepEqual(choices($).map(([, , marked]) => marked), [false, false, true]);
  assert.equal($("hearing-done").textContent, "Guardado. Vale desde la próxima sesión de esta familia.");
  assert.equal($("hearing-done").hidden, false);
  assert.equal($("hearing-save").disabled, false);
  // Back to the server's own: no provider at all is sent.
  mark($, "");
  await $("hearing-form").fire("submit");
  assert.deepEqual(sent().at(-1), [path, { hearing: null }]);
  assert.deepEqual(choices($).map(([, , marked]) => marked), [true, false, false]);
  assert.equal($("hearing-error").hidden, true);
  assert.equal($("message").hidden, true);
});

test("a family that already has a provider chosen shows it marked", async () => {
  const opened = await open("/family", {
    search: `?id=${ID}`,
    answer: platform({ [`/api/families/${ID}`]: { status: 200, body: { ...FAMILY, hearing: hearing("deepgram") } } }),
  });
  assert.deepEqual(choices(opened.$), [
    ["El del servidor (ahora Deepgram)", "", false],
    ["Deepgram", "deepgram", true],
    ["AssemblyAI", "assemblyai", false],
  ]);
});

test("a provider the platform refuses, or a save that fails, is told and the mark stays", async () => {
  const path = `/api/families/${ID}/hearing`;
  let status = 400;
  const opened = await open("/family", {
    search: `?id=${ID}`,
    answer: platform({ [path]: () => ({ status, body: { error: "bad_request" } }) }),
  });
  const { $ } = opened;
  mark($, "assemblyai");
  await $("hearing-form").fire("submit");
  // Said by the control, not at the top of the page.
  assert.equal($("hearing-error").textContent, "El servidor no acepta ese proveedor. Recarga la página.");
  assert.equal($("hearing-error").hidden, false);
  assert.equal($("message").hidden, true);
  status = 502;
  await $("hearing-form").fire("submit");
  assert.equal($("hearing-error").textContent, "No se pudo guardar el reconocimiento de voz. Inténtalo otra vez.");
  assert.deepEqual(choices($).map(([, , marked]) => marked), [false, false, true]);
  assert.equal($("hearing-done").hidden, true);
  assert.equal($("hearing-save").disabled, false);
  // Signed out meanwhile: the sign-in page, and nothing said.
  status = 401;
  await $("hearing-form").fire("submit");
  assert.deepEqual(opened.moves, ["/signin"]);
  assert.equal($("hearing-error").hidden, true);
});

test("a platform that says nothing of the provider, or does not name the server's, leaves no choice that is a guess", async () => {
  const { hearing: _, ...older } = FAMILY;
  const without = await open("/family", { search: `?id=${ID}`, answer: platform({ [`/api/families/${ID}`]: { status: 200, body: older } }) });
  assert.equal(without.$("family").hidden, false);
  assert.equal(without.$("hearing-block").hidden, true);
  assert.deepEqual(choices(without.$), []);
  await without.$("hearing-form").fire("submit");
  assert.deepEqual(without.asked.filter(({ method }) => method === "POST"), []);

  const unnamed = await open("/family", {
    search: `?id=${ID}`,
    answer: platform({ [`/api/families/${ID}`]: { status: 200, body: { ...FAMILY, hearing: { choice: null, default: null, choices: ["deepgram", 7, ""] } } } }),
  });
  assert.deepEqual(choices(unnamed.$), [
    ["El del servidor", "", true],
    ["Deepgram", "deepgram", false],
  ]);
});

test("a family's place in the beta and its month's hours are shown, and it is let in or taken out from the page", async () => {
  let accepted: string | null = null;
  const family = () => ({
    ...FAMILY,
    beta_accepted_at: accepted,
    standing: { ...FAMILY.standing, tier: { id: "basico", name: "Básico" }, minutes_used: 150, minutes_allowed: 600 },
  });
  const opened = await open("/family", {
    search: `?id=${ID}`,
    confirms: [true, true],
    answer: platform({
      [`/api/families/${ID}`]: () => ({ status: 200, body: family() }),
      [`/api/families/${ID}/beta`]: () => {
        accepted = "2026-12-03T15:00:00Z";
        return { status: 200, body: {} };
      },
      [`/api/families/${ID}/unbeta`]: () => {
        accepted = null;
        return { status: 200, body: {} };
      },
    }),
  });
  const { $ } = opened;
  assert.equal($("plan").textContent, "Regalado · Básico hasta 23 dic. · quedan 2 de 3");
  assert.equal($("hours").textContent, "Horas en los últimos 30 días: 2.5 de 10 h.");
  assert.equal($("hours").hidden, false);
  assert.equal($("beta-block").hidden, false);
  assert.equal($("beta").textContent, "Sin fecha de aceptación");
  assert.deepEqual([$("beta-accept").hidden, $("beta-remove").hidden], [false, true]);
  await $("beta-accept").fire("click");
  await settle();
  assert.equal($("beta").textContent, "Aceptada el 3 dic. 2026");
  assert.deepEqual([$("beta-accept").hidden, $("beta-remove").hidden], [true, false]);
  await $("beta-remove").fire("click");
  await settle();
  assert.equal($("beta").textContent, "Sin fecha de aceptación");
  assert.deepEqual(
    opened.asked.filter(({ method }) => method === "POST").map(({ path }) => path),
    [`/api/families/${ID}/beta`, `/api/families/${ID}/unbeta`],
  );
  assert.equal(opened.dialogs.length, 2, "each asked first");
});

test("a platform that says nothing of the beta or the hours shows neither, and offers no button for them", async () => {
  const opened = await open("/family", { search: `?id=${ID}`, answer: platform() });
  const { $ } = opened;
  assert.equal($("beta-block").hidden, true);
  assert.equal($("hours").hidden, true);
  assert.deepEqual([$("beta-accept").hidden, $("beta-remove").hidden], [true, true]);
});
