// «Planes» (web/src/screens/Plans) as it is built: the beta's
// plans listed as text in their order, a new one and a changed one sent in
// cents and minutes, each mistake said by its field before anything is sent,
// and what the platform refuses.
process.env.TZ = "America/Lima";

import assert from "node:assert/strict";
import { test } from "node:test";

import type { TierFields } from "../web/src/labels.ts";
import type { ApiAnswer } from "./dom.ts";
import { open, rows, settle } from "./dom.ts";

const TIERS = [
  { id: "libre", name: "Libre", price_cents: 9990, currency: "PEN", minutes_per_month: null, sessions_per_week: null, active: false, position: 2 },
  { id: "basico", name: "Básico", price_cents: 4990, currency: "PEN", minutes_per_month: 450, sessions_per_week: 3, active: true, position: 1 },
];

const LIMITS = "/api/settings/family-limits";
const limits = { trial_sessions: 4, trial_days: 30, sessions_per_day: null, card_trial_days: null };

/** The platform as the console passes it on: the plans, the family limits as last saved, and each save answered with what was sent. */
function platform(tiers = TIERS, saved: (path: string, init: RequestInit) => number = () => 200): ApiAnswer {
  let kept: unknown = limits;
  return (path, init) => {
    if (path === "/api/tiers") return { status: 200, body: { tiers } };
    if (path === LIMITS) return { status: 200, body: kept };
    assert.ok(typeof init.body === "string");
    const status = saved(path, init);
    if (status === 200 && path === `${LIMITS}/save`) kept = JSON.parse(init.body);
    return { status, body: status === 200 ? JSON.parse(init.body) : { error: "bad_request" } };
  };
}
const posts = (opened: Awaited<ReturnType<typeof open>>) => opened.asked.filter(({ method }) => method === "POST").map(({ path, body }) => {
  assert.ok(body);
  return [path, JSON.parse(body)];
});

/** Types into the plan's form, field by field, as a person would. */
function type($: Awaited<ReturnType<typeof open>>["$"], { active, ...fields }: Partial<TierFields>) {
  for (const [name, value] of Object.entries(fields)) $(`tier-${name}`).value = value;
  if (active !== undefined) $("tier-active").checked = active;
}

test("the plans are listed in their order, every value as text, with no cap said in words", async () => {
  const hostile = { id: "raro", name: "<img src=x onerror=alert(1)>", price_cents: 100, currency: "PEN", minutes_per_month: 60, sessions_per_week: 1, active: true, position: 3 };
  const opened = await open("/plans", { answer: platform([...TIERS, hostile]) });
  const table = rows(opened.$("tiers")).map((row) => row.map((text) => text.replace(/\s/g, " ")));
  assert.deepEqual(table, [
    ["1", "Básico", "basico", "S/ 49.90", "7.5 h", "3", "Activo", "Editar"],
    ["2", "Libre", "libre", "S/ 99.90", "Sin tope", "Sin tope", "Inactivo", "Editar"],
    ["3", hostile.name, "raro", "S/ 1.00", "1 h", "1", "Activo", "Editar"],
  ]);
  assert.equal(opened.$("tiers").children[0].children.at(-1)?.children[0].getAttribute("aria-label"), "Editar Básico");
  assert.equal(opened.$("empty").hidden, true);
  assert.equal(opened.$("tier-section").hidden, true);
});

test("a new plan is checked field by field, then sent in cents and minutes, and the list shows it", async () => {
  const tiers = [...TIERS];
  const opened = await open("/plans", {
    answer: platform(tiers, (_path, init) => {
      assert.ok(typeof init.body === "string");
      tiers.push(JSON.parse(init.body));
      return 200;
    }),
  });
  const { $ } = opened;
  await $("new-tier").fire("click");
  assert.equal($("tier-section").hidden, false);
  assert.equal($("tier-title").textContent, "Nuevo plan");
  assert.equal($("tier-id").readOnly, false);
  assert.equal($("tier-active").checked, true, "a new plan starts active");
  assert.equal($("tier-position").value, "3", "and after the others");
  assert.equal($("tier-name").focused, true);

  // Nothing typed: the first field is said, marked and focused, and nothing is sent.
  await $("tier-form").fire("submit");
  assert.equal($("tier-error").textContent, "Ponle un nombre de hasta 60 letras.");
  assert.equal($("tier-name").getAttribute("aria-invalid"), "true");
  assert.equal($("tier-name").getAttribute("aria-describedby"), "tier-name-hint tier-error");
  assert.equal($("tier-name").focused, true);
  type($, { name: "Plus", id: "Plus", price: "79,90", hours: "12.5", sessions: "", position: "3" });
  await $("tier-form").fire("input");
  assert.equal($("tier-error").hidden, true, "the mistake goes as soon as it is being fixed");
  assert.equal($("tier-name").getAttribute("aria-invalid"), "false");
  await $("tier-form").fire("submit");
  assert.equal($("tier-id").getAttribute("aria-invalid"), "true");
  assert.equal($("tier-id").focused, true);
  // A code that is taken would change that plan.
  type($, { id: "basico" });
  await $("tier-form").fire("submit");
  assert.equal($("tier-error").textContent, "Ya hay un plan con ese código. Cámbialo, o edita ese plan en la lista.");
  assert.deepEqual(posts(opened), []);

  type($, { id: "plus" });
  await $("tier-form").fire("submit");
  await settle();
  assert.deepEqual(posts(opened), [
    ["/api/tiers/plus/save", { id: "plus", name: "Plus", price_cents: 7990, currency: "PEN", minutes_per_month: 750, sessions_per_week: null, active: true, position: 3 }],
  ]);
  assert.equal($("tier-section").hidden, true);
  assert.equal($("status").textContent, "Plan «Plus» guardado.");
  assert.equal(rows($("tiers")).at(-1)?.[1], "Plus");
  assert.equal($("new-tier").focused, true);
});

test("a plan is changed from its row: its code stays, and turning it off is a save, never a delete", async () => {
  const opened = await open("/plans", { answer: platform() });
  const { $ } = opened;
  const edit = $("tiers").children[0].children.at(-1)?.children[0];
  assert.ok(edit);
  await edit.fire("click");
  assert.equal($("tier-title").textContent, "Editar Básico");
  assert.deepEqual(
    ["name", "id", "price", "hours", "sessions", "position"].map((name) => $(`tier-${name}`).value),
    ["Básico", "basico", "49.90", "7.5", "3", "1"],
  );
  assert.equal($("tier-id").readOnly, true);
  type($, { active: false, hours: "" });
  await $("tier-form").fire("submit");
  await settle();
  assert.deepEqual(posts(opened), [
    ["/api/tiers/basico/save", { id: "basico", name: "Básico", price_cents: 4990, currency: "PEN", minutes_per_month: null, sessions_per_week: 3, active: false, position: 1 }],
  ]);
  assert.ok(opened.asked.every(({ method }) => method === "GET" || method === "POST"));
});

test("«Cancelar» closes the form and sends nothing; a refusal or a failure is said and the form stays", async () => {
  let status = 400;
  const opened = await open("/plans", { answer: platform(TIERS, () => status) });
  const { $ } = opened;
  await $("new-tier").fire("click");
  await $("tier-cancel").fire("click");
  assert.equal($("tier-section").hidden, true);
  assert.equal($("new-tier").focused, true);
  await $("new-tier").fire("click");
  type($, { name: "Plus", id: "plus", price: "10", position: "4" });
  await $("tier-form").fire("submit");
  assert.equal($("tier-error").textContent, "El servidor no aceptó este plan. Revisa los valores.");
  assert.equal($("tier-section").hidden, false);
  assert.equal($("tier-save").disabled, false);
  status = 502;
  await $("tier-form").fire("submit");
  assert.equal($("tier-error").textContent, "No se pudo guardar el plan. Inténtalo otra vez.");
  assert.equal($("tier-name").value, "Plus", "what was typed stays");
});

test("no plans yet is said, a list that does not load can be asked for again, and a 401 goes to the sign-in", async () => {
  const none = await open("/plans", { answer: platform([]) });
  assert.equal(none.$("empty").hidden, false);
  let status = 502;
  const failed = await open("/plans", { answer: (path) => path === LIMITS ? { status: 200, body: limits } : { status, body: status === 200 ? { tiers: TIERS } : {} } });
  assert.equal(failed.$("message").textContent, "No se pudieron cargar los planes.");
  assert.equal(failed.$("retry").hidden, false);
  status = 200;
  await failed.$("retry").fire("click");
  assert.equal(failed.$("message").hidden, true);
  assert.equal(rows(failed.$("tiers")).length, 2);
  const out = await open("/plans", { answer: (path) => path === LIMITS ? { status: 200, body: limits } : { status: 401, body: {} } });
  assert.deepEqual(out.moves, ["/signin"]);
});

test("the trial and the daily use are read and changed here, with an empty box as no cap", async () => {
  let status = 502;
  const opened = await open("/plans", {
    answer: (path, init) => {
      if (path !== `${LIMITS}/save`) return platform()(path, init);
      assert.ok(typeof init.body === "string");
      return { status, body: status === 200 ? JSON.parse(init.body) : {} };
    },
  });
  await settle();
  const { $ } = opened;
  assert.deepEqual(["trial-sessions", "trial-days", "sessions-per-day", "card-trial-days"].map((id) => $(id).value), ["4", "30", "", ""]);
  // The days always have a number, and no cap is 0: said by its box, and nothing is sent.
  for (const [id, value] of [["trial-days", ""], ["sessions-per-day", "0"], ["trial-sessions", "1.5"]] as const) {
    const before = $(id).value;
    $(id).value = value;
    await $("limits-form").fire("input");
    await $("limits-form").fire("submit");
    assert.equal($("limits-status").textContent, "Escribe un número entero desde 1.", id);
    assert.equal($(id).getAttribute("aria-invalid"), "true");
    assert.equal($(id).focused, true);
    $(id).value = before;
  }
  assert.deepEqual(posts(opened), []);
  $("trial-sessions").value = "";
  $("sessions-per-day").value = "3";
  await $("limits-form").fire("input");
  await $("limits-form").fire("submit");
  assert.match($("limits-status").textContent, /No se pudo confirmar/);
  assert.equal($("sessions-per-day").value, "3", "what was typed stays");
  status = 200;
  await $("limits-form").fire("submit");
  assert.equal($("limits-status").textContent, "Límites guardados. Ya están en vigor.");
  const sent = [`${LIMITS}/save`, { trial_sessions: null, trial_days: 30, sessions_per_day: 3, card_trial_days: null }];
  assert.deepEqual(posts(opened), [sent, sent]);
  assert.deepEqual(opened.dialogs, [], "the card trial stays as it was: nothing is asked");
});

test("limits that do not load, or that are not limits, are never shown to be saved over", async () => {
  let body: unknown = { trial_days: 30 };
  const opened = await open("/plans", { answer: (path, init) => path === LIMITS ? { status: 200, body } : platform()(path, init) });
  await settle();
  assert.equal(opened.$("limits-status").textContent, "No se pudieron cargar los límites.");
  for (const odd of [0, 31, 7.5, "7", false]) {
    body = { ...limits, card_trial_days: odd };
    await opened.$("reload-limits").fire("click");
    assert.equal(opened.$("limits-status").textContent, "No se pudieron cargar los límites.", JSON.stringify(odd));
    assert.equal(opened.window.document.getElementById("limits-form"), null, JSON.stringify(odd));
  }
  // Fewer days than a card may be given now are shown as they are, and not sent again.
  body = { ...limits, card_trial_days: 2 };
  await opened.$("reload-limits").fire("click");
  assert.deepEqual(["trial-days", "card-trial-days"].map((id) => opened.$(id).value), ["30", "2"]);
  await opened.$("limits-form").fire("submit");
  assert.match(opened.$("limits-status").textContent, /de 3 a 30/);
  assert.deepEqual(posts(opened), []);
});

test("turning the card trial on or off asks first and says what changes; its days or another limit alone do not", async () => {
  const opened = await open("/plans", { answer: platform(), confirms: [false, true, true] });
  const { $ } = opened;
  const save = async (id: string, value: string) => {
    $(id).value = value;
    await $("limits-form").fire("input");
    await $("limits-form").fire("submit");
  };
  const last = () => posts(opened).at(-1)?.[1];
  assert.equal(opened.window.document.querySelector('label[for="card-trial-days"]')?.textContent, "Días gratis al dejar una tarjeta");
  for (const said of [/^De 3 a 30\. Vacío: no se pide tarjeta/, /gratis solo el diagnóstico de cada alumno/, /al dejar su tarjeta, estos días/, /pruebas en curso terminan como se prometió/, /dejan de valer para las familias nuevas/]) {
    assert.match($("card-trial-days-hint").textContent, said);
  }
  for (const wrong of ["0", "1", "2", "31", "7.5"]) {
    await save("card-trial-days", wrong);
    assert.equal($("limits-status").textContent, "Escribe un número entero de 3 a 30, o deja la casilla vacía.", wrong);
    assert.equal($("card-trial-days").getAttribute("aria-invalid"), "true", wrong);
  }
  assert.deepEqual([posts(opened), opened.dialogs], [[], []]);

  await save("card-trial-days", "");
  await save("sessions-per-day", "3");
  assert.deepEqual(last(), { ...limits, sessions_per_day: 3 });
  assert.deepEqual(opened.dialogs, []);

  // On: a no sends nothing and what was typed stays; a yes sends it.
  const before = posts(opened).length;
  await save("card-trial-days", "3");
  assert.equal(opened.dialogs.length, 1);
  assert.match(opened.dialogs[0], /^¿Activar la prueba con tarjeta\?/);
  for (const said of [/cada familia nueva: gratis solo el diagnóstico/, /3 días antes del primer cobro/, /dejan de valer/, /pruebas en curso terminan como se prometió/]) {
    assert.match(opened.dialogs[0], said);
  }
  assert.equal(posts(opened).length, before);
  assert.equal($("card-trial-days").value, "3");
  await $("limits-form").fire("submit");
  assert.equal(opened.dialogs.length, 2);
  assert.deepEqual(last(), { ...limits, sessions_per_day: 3, card_trial_days: 3 });

  // While it is on, other days or another limit are only saved.
  await save("card-trial-days", "14");
  await save("trial-days", "20");
  assert.deepEqual(last(), { ...limits, trial_days: 20, sessions_per_day: 3, card_trial_days: 14 });
  assert.equal(opened.dialogs.length, 2);

  await save("card-trial-days", "");
  assert.equal(opened.dialogs.length, 3);
  assert.match(opened.dialogs[2], /^¿Desactivar la prueba con tarjeta\?[\s\S]*vuelve la prueba sin tarjeta[\s\S]*conservan sus días gratis\.$/);
  assert.deepEqual(last(), { ...limits, trial_days: 20, sessions_per_day: 3, card_trial_days: null });
});

test("a platform from before the card trial keeps the other limits, with no box for the card's days and nothing sent of them", async () => {
  const { card_trial_days: _, ...older } = limits;
  const opened = await open("/plans", { answer: (path, init) => path === LIMITS ? { status: 200, body: older } : platform()(path, init) });
  assert.equal(opened.window.document.getElementById("card-trial-days"), null);
  opened.$("sessions-per-day").value = "3";
  await opened.$("limits-form").fire("submit");
  assert.deepEqual(posts(opened), [[`${LIMITS}/save`, { ...older, sessions_per_day: 3 }]]);
  assert.equal(opened.$("limits-status").textContent, "Límites guardados. Ya están en vigor.");
  assert.deepEqual(opened.dialogs, []);
});

test("a card trial turned on or off elsewhere is never undone from a page opened before: it is shown, and nothing is sent", async () => {
  const answer = platform();
  const opened = await open("/plans", { answer, confirms: [true] });
  const { $ } = opened;
  const elsewhere = (saved: object) => answer(`${LIMITS}/save`, { method: "POST", body: JSON.stringify(saved) });
  const shown = () => ["trial-sessions", "trial-days", "sessions-per-day", "card-trial-days"].map((id) => $(id).value);
  const save = async (id: string, value: string) => {
    $(id).value = value;
    await $("limits-form").fire("input");
    await $("limits-form").fire("submit");
  };
  const changed = "No se guardó nada: alguien cambió los límites desde que abriste esta página. Ya ves los de ahora. Haz tu cambio y guarda otra vez.";

  // A teammate turns it on; this page, which has it off, saves another limit.
  const on = { ...limits, trial_days: 20, card_trial_days: 7 };
  await elsewhere(on);
  await save("sessions-per-day", "3");
  assert.equal($("limits-status").textContent, changed);
  assert.deepEqual(posts(opened), []);
  assert.deepEqual(shown(), ["4", "20", "", "7"]);
  // Saved again, it goes with what the teammate chose.
  await save("sessions-per-day", "3");
  assert.equal($("limits-status").textContent, "Límites guardados. Ya están en vigor.");
  assert.deepEqual(posts(opened), [[`${LIMITS}/save`, { ...on, sessions_per_day: 3 }]]);
  assert.deepEqual(opened.dialogs, [], "this page never turned it on or off");

  // The teammate turns it off; this page only changes its days, which would turn it on again.
  await elsewhere({ ...on, sessions_per_day: 3, card_trial_days: null });
  await save("card-trial-days", "14");
  assert.equal($("limits-status").textContent, changed);
  assert.deepEqual(shown(), ["4", "20", "3", ""]);
  assert.equal(posts(opened).length, 1);

  // Confirmed here, but the teammate was first and chose other days: theirs stay.
  await elsewhere({ ...on, sessions_per_day: 3 });
  await save("card-trial-days", "14");
  assert.equal(opened.dialogs.length, 1);
  assert.equal($("limits-status").textContent, changed);
  assert.deepEqual(shown(), ["4", "20", "3", "7"]);
  assert.equal(posts(opened).length, 1);
});

test("any limit changed elsewhere is kept too: a page that saves another one shows it and sends nothing", async () => {
  const answer = platform();
  const opened = await open("/plans", { answer });
  const { $ } = opened;
  await answer(`${LIMITS}/save`, { method: "POST", body: JSON.stringify({ ...limits, trial_days: 20 }) });
  $("sessions-per-day").value = "3";
  await $("limits-form").fire("submit");
  assert.match($("limits-status").textContent, /^No se guardó nada: alguien cambió los límites/);
  assert.deepEqual(posts(opened), []);
  assert.deepEqual(["trial-days", "sessions-per-day"].map((id) => $(id).value), ["20", ""]);
  $("sessions-per-day").value = "3";
  await $("limits-form").fire("submit");
  assert.deepEqual(posts(opened), [[`${LIMITS}/save`, { ...limits, trial_days: 20, sessions_per_day: 3 }]]);
});

test("a server not ready for the card trial says so in both languages: nothing was saved, and what was typed stays", async () => {
  for (const [search, range, said] of [
    ["", "Escribe un número entero de 3 a 30, o deja la casilla vacía.", "No se guardó nada: el servidor todavía no está listo para la prueba con tarjeta. Falta preparar su base de datos."],
    ["?lang=en", "Enter a whole number from 3 to 30, or leave the box blank.", "Nothing was saved: the server is not ready for the card trial yet. Its database has not been prepared."],
  ]) {
    const opened = await open("/plans", {
      search,
      confirms: [true],
      answer: (path, init) => path === `${LIMITS}/save` ? { status: 409, body: { error: "card_trial_not_ready" } } : platform()(path, init),
    });
    const { $ } = opened;
    $("card-trial-days").value = "2";
    await $("limits-form").fire("submit");
    assert.equal($("limits-status").textContent, range);
    $("sessions-per-day").value = "3";
    $("card-trial-days").value = "7";
    await $("limits-form").fire("submit");
    assert.equal(posts(opened).length, 1);
    assert.equal($("limits-status").textContent, said);
    assert.deepEqual(["sessions-per-day", "card-trial-days"].map((id) => $(id).value), ["3", "7"]);
    assert.equal($("save-limits").disabled, false);
  }
});

test("when the limits cannot be checked before saving, nothing is sent and what was typed stays", async () => {
  let now: { status: number; body: unknown } = { status: 200, body: limits };
  const opened = await open("/plans", { answer: (path, init) => path === LIMITS ? now : platform()(path, init) });
  const { $ } = opened;
  $("sessions-per-day").value = "3";
  for (const wrong of [{ status: 502, body: {} }, { status: 400, body: {} }, { status: 200, body: { ...limits, card_trial_days: "7" } }]) {
    now = wrong;
    await $("limits-form").fire("submit");
    assert.equal($("limits-status").textContent, "No se guardó nada: no se pudieron comprobar los límites de ahora. Vuelve a intentarlo.", JSON.stringify(wrong));
    assert.equal($("sessions-per-day").value, "3");
    assert.equal($("save-limits").disabled, false);
  }
  assert.deepEqual(posts(opened), []);
  now = { status: 200, body: limits };
  await $("limits-form").fire("submit");
  assert.deepEqual(posts(opened), [[`${LIMITS}/save`, { ...limits, sessions_per_day: 3 }]]);
});

test("a save that was kept but whose answer was lost is told as saved when it is tried again, not as someone else's", async () => {
  const kept = platform();
  let lost = true;
  const opened = await open("/plans", {
    confirms: [true, true],
    answer: async (path, init) => {
      const answered = await kept(path, init);
      return path === `${LIMITS}/save` && lost ? { status: 502, body: {} } : answered;
    },
  });
  const { $ } = opened;
  $("card-trial-days").value = "7";
  await $("limits-form").fire("submit");
  assert.match($("limits-status").textContent, /No se pudo confirmar/);
  lost = false;
  await $("limits-form").fire("submit");
  assert.equal($("limits-status").textContent, "Límites guardados. Ya están en vigor.");
  assert.equal($("card-trial-days").value, "7");
  assert.deepEqual(posts(opened), [[`${LIMITS}/save`, { ...limits, card_trial_days: 7 }]]);
});
