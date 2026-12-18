// «Familias» (web/src/screens/Families) as it is built: the
// filters read from the address and checked, what is asked of the API, the
// rows drawn as text with a link only to a family's id, the pages after the
// first, «Regalar plan» in its dialog and «Quitar plan», and the closed beta: its
// waiting list, where each family stands and the buttons that move it.
process.env.TZ = "America/Lima";

import assert from "node:assert/strict";
import { test } from "node:test";

import type { FamilyRow } from "../web/src/platform.ts";
import { type ApiReply, type Opened, open, rows, settle, walk } from "./dom.ts";

const ID = "01a1f5f4-ede7-7028-a524-9d8e2f36b92d";
const OTHER = "01a1f5f4-ede7-7028-a524-9d8e2f36b9a2";
const CURSOR = `1795619045123456_${ID}`;
const family = (more: FamilyRow = {}) => ({
  id: ID,
  name: "Quispe",
  created_at: "2026-11-20T15:00:00Z",
  source: "cesar",
  emails: "rosa@example.org",
  children: 2,
  sessions_7d: 4,
  sessions_30d: 9,
  minutes_30d: 131.5,
  last_session: "2026-11-24T21:10:00Z",
  standing: { plan: "granted", ends_at: "2026-12-23T15:00:00Z", used: 1, allowed: 3, left: 2, period: "week" },
  ...more,
});
type Pagination = { next?: string | null; total?: number | null; sources?: { source: string; families: number }[] };
const page = (families: FamilyRow[], more: Pagination = {}) => ({
  families, next: null, total: families.length, sources: [{ source: "cesar", families: 12 }, { source: "colegio-2", families: 3 }], ...more,
});
/** What the page asked, as `METHOD path`. */
const asked = (opened: Opened) => opened.asked.map(({ method, path }) => `${method} ${path}`);

test("the filters in the address are checked, kept in the boxes, and asked for written again", async () => {
  const opened = await open("/families", {
    search: "?q=%20Rosa%40example.org%20&source=cesar&status=granted&before=x&limit=7&other=1",
    answer: () => ({ status: 200, body: page([family()]) }),
  });
  assert.deepEqual(asked(opened), ["GET /api/families?q=Rosa%40example.org&source=cesar&status=granted&limit=100"]);
  assert.deepEqual(opened.addresses, ["/families?q=Rosa%40example.org&source=cesar&status=granted"]);
  assert.deepEqual([opened.$("q").value, opened.$("source").value, opened.$("status").value], ["Rosa@example.org", "cesar", "granted"]);
});

test("a filter in the address that is none is left out", async () => {
  for (const search of [`?q=${"a".repeat(101)}`, "?q=ana%0Aluis", "?source=Cesar", "?source=%3Cb%3E", "?status=gratis", "?status=constructor", "?status=__proto__"]) {
    const opened = await open("/families", { search, answer: () => ({ status: 200, body: page([]) }) });
    assert.deepEqual(asked(opened), ["GET /api/families?limit=100"], search);
    assert.deepEqual(opened.addresses, ["/families"], search);
  }
});

test("each family is a row of facts, its name a link to its page, and every value text", async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const opened = await open("/families", {
    answer: () => ({
      status: 200,
      body: page([
        family(),
        family({ id: OTHER, name: hostile, source: null, emails: "<b>ana</b>@example.org", children: 0, standing: { plan: "trial", ends_at: null, left: 1, allowed: 1 } }),
        family({ id: "../../signout", name: "Sin id", standing: { plan: "none", ends_at: null, left: 0, allowed: 0 } }),
      ]),
    }),
  });
  assert.deepEqual(rows(opened.$("families")), [
    ["Quispe", "cesar", "rosa@example.org", "2", "Regalado hasta 23 dic. · quedan 2 de 3", "—", "—", "4", "9", "131.5", "24 nov.", "Regalar planQuitar plan"],
    [hostile, "", "<b>ana</b>@example.org", "0", "Prueba · quedan 1 de 1", "—", "—", "4", "9", "131.5", "24 nov.", "Regalar plan"],
    ["Sin id", "cesar", "rosa@example.org", "2", "Sin plan", "—", "—", "4", "9", "131.5", "24 nov.", "Regalar plan"],
  ]);
  const links = [...walk(opened.$("families"))].filter((element) => element.tagName === "A");
  // A link only for a family's id, and only to its page; the name, whatever it says, is its text.
  assert.deepEqual(
    links.map((link) => [link.href, link.textContent]),
    [
      [`/family?id=${ID}`, "Quispe"],
      [`/family?id=${OTHER}`, hostile],
    ],
  );
  const made = new Set([...walk(opened.$("families"))].map((element) => element.tagName));
  assert.deepEqual([...made].sort(), ["A", "BUTTON", "TBODY", "TD", "TR"]);
  assert.equal(opened.$("count").textContent, "3 familias");
});

test("the links' list comes from the platform, with how many came by each, and keeps the one chosen", async () => {
  const opened = await open("/families", {
    search: "?source=feria",
    answer: () => ({
      status: 200,
      body: page([], { sources: [{ source: "cesar", families: 12 }, { source: "<b>x</b>", families: 1 }, { source: "colegio-2", families: 3 }] }),
    }),
  });
  const options = opened.$("source").children.map((option) => [option.value, option.textContent]);
  assert.deepEqual(options, [
    ["", "Todos los enlaces"],
    ["cesar", "cesar (12)"],
    ["colegio-2", "colegio-2 (3)"],
    ["feria", "feria"],
  ]);
  assert.equal(opened.$("source").value, "feria");
});

test("«Más familias» brings the next page under the first, with the filters of the rows on screen", async () => {
  const opened = await open("/families", {
    search: "?q=ana",
    answer: (path) =>
      path.includes("before=")
        ? { status: 200, body: page([family({ id: OTHER, name: "Torres" })], { total: 101, next: null }) }
        : { status: 200, body: page(Array.from({ length: 100 }, (_, n) => family({ name: `Familia ${n}` })), { total: 101, next: CURSOR }) },
  });
  assert.equal(opened.$("count").textContent, "101 familias · se muestran 100");
  assert.equal(opened.$("more").hidden, false);
  assert.equal(opened.$("more").textContent, "Más familias");
  // Typed but not searched: the next page still goes on with what is on screen.
  opened.$("q").value = "luis";
  await opened.$("more").fire("click");
  assert.equal(opened.asked.at(-1)!.path, `/api/families?q=ana&limit=100&before=${encodeURIComponent(CURSOR)}`);
  assert.equal(rows(opened.$("families")).length, 101);
  assert.equal(rows(opened.$("families")).at(-1)![0], "Torres");
  assert.equal(opened.$("count").textContent, "101 familias");
  assert.equal(opened.$("more").hidden, true);
  assert.equal(opened.addresses.length, 1, "the next page leaves the address as it was");
});

test("a search by plan that came back short says it can go on looking", async () => {
  const opened = await open("/families", {
    search: "?status=none",
    answer: () => ({ status: 200, body: page([family({ standing: { plan: "none" } })], { total: null, next: CURSOR }) }),
  });
  assert.equal(opened.$("more").textContent, "Seguir buscando");
  assert.equal(opened.$("more").hidden, false);
  assert.equal(opened.$("count").textContent, "1 familia con ese plan hasta ahora");
});

test("a search is sent on «Buscar», a link or a plan as soon as it is chosen, and the address follows", async () => {
  const opened = await open("/families", { answer: () => ({ status: 200, body: page([]) }) });
  opened.$("q").value = "  María Ñ & co ";
  await opened.$("filters").fire("submit");
  opened.$("status").value = "trial";
  await opened.$("status").fire("change");
  opened.$("source").value = "colegio-2";
  await opened.$("source").fire("change");
  assert.deepEqual(asked(opened).slice(1), [
    "GET /api/families?q=Mar%C3%ADa+%C3%91+%26+co&limit=100",
    "GET /api/families?q=Mar%C3%ADa+%C3%91+%26+co&status=trial&limit=100",
    "GET /api/families?q=Mar%C3%ADa+%C3%91+%26+co&source=colegio-2&status=trial&limit=100",
  ]);
  assert.equal(opened.addresses.at(-1), "/families?q=Mar%C3%ADa+%C3%91+%26+co&source=colegio-2&status=trial");
  // A search that is too long is not sent.
  opened.$("q").value = "a".repeat(101);
  await opened.$("filters").fire("submit");
  assert.equal(opened.asked.length, 4);
  assert.equal(opened.$("message").textContent, "La búsqueda tiene hasta 100 letras, en una línea.");
});

/** «Regalar plan» in the dialog: the days and why typed, the plan chosen, and sent. */
async function grantIn(opened: Opened, days: string, note = "", tier = "") {
  opened.$("grant-days").value = days;
  opened.$("grant-note").value = note;
  opened.$("grant-tier").value = tier;
  await opened.$("grant-form").fire("submit", { submitter: opened.$("grant-save") });
  await settle();
}

test("«Regalar plan» and «Quitar plan» write to the family's own address, and only that row shows its plan again", async () => {
  let standing = { plan: "granted", ends_at: "2026-12-23T15:00:00Z", used: 1, allowed: 3, left: 2, period: "week" };
  const opened = await open("/families", {
    confirms: [true],
    answer: (path, init) => {
      if (init.method === "POST") return { status: 201, body: { plan: "granted" } };
      if (path === `/api/families/${ID}`) return { status: 200, body: { id: ID, name: "Quispe", standing } };
      if (path === "/api/tiers") return { status: 200, body: { tiers: [] } };
      // Two pages, the second asked for with «Más familias».
      return path.includes("before=") ? { status: 200, body: page([family({ id: OTHER, name: "Rojas" })]) } : { status: 200, body: page([family()], { next: CURSOR }) };
    },
  });
  // What is typed in the search box and never searched for stays out of it.
  opened.$("q").value = "sin buscar";
  await opened.$("more").fire("click");
  assert.equal(opened.$("families").children.length, 2);
  const actions = () => opened.$("families").children[0].children.at(-1)!;
  const [, take] = actions().children;
  standing = { plan: "trial", ends_at: "2026-11-30T15:00:00Z", used: 0, allowed: 1, left: 1, period: "trial" };
  await take.fire("click");
  await settle();
  assert.equal(rows(opened.$("families"))[0][4], "Prueba hasta 30 nov. · quedan 1 de 1", "the row shows the plan the family has now");
  assert.equal(actions().textContent, "Regalar plan", "and «Quitar plan» is gone with the grant");
  standing = { plan: "granted", ends_at: "2026-12-25T15:00:00Z", used: 0, allowed: 3, left: 3, period: "week" };
  await actions().children[0].fire("click");
  assert.equal(opened.$("grant-dialog").open, true);
  assert.equal(opened.$("grant-family").textContent, "Para «Quispe».");
  assert.equal(opened.$("grant-days").value, "30", "a month, as the old prompt offered");
  // No plan of the beta on sale: no choice of one.
  assert.equal(opened.$("grant-tier-field").hidden, true);
  await grantIn(opened, "30", "  beca  ");
  assert.equal(opened.$("grant-dialog").open, false);
  assert.equal(actions().textContent, "Regalar planQuitar plan");
  const writes = opened.asked.filter(({ method }) => method === "POST").map(({ path, body }) => [path, JSON.parse(body!)]);
  assert.deepEqual(writes, [
    [`/api/families/${ID}/ungrant`, {}],
    [`/api/families/${ID}/grant`, { days: 30, note: "  beca  " }],
  ]);
  // The list was asked for twice, its two pages, and never again; the row asked for its family alone.
  assert.equal(asked(opened).filter((line) => line.startsWith("GET /api/families?")).length, 2);
  assert.equal(asked(opened).filter((line) => line === `GET /api/families/${ID}`).length, 2);
  assert.equal(opened.$("families").children.length, 2, "the page loaded with «Más familias» is still there");
  assert.equal(rows(opened.$("families"))[1][0], "Rojas");
});

test("the grant's dialog offers the beta's plans on sale, in order, says a wrong number of days, and «Cancelar» sends nothing", async () => {
  const tiers = [
    { id: "plus", name: "Plus", active: true, position: 2 },
    { id: "basico", name: "Básico", active: true, position: 1 },
    { id: "viejo", name: "Viejo", active: false, position: 0 },
    { id: "Mal id", name: "Mal", active: true, position: 3 },
  ];
  let status = 201;
  const opened = await open("/families", {
    answer: (path, init) => {
      if (init.method === "POST") return { status, body: { plan: "granted" } };
      if (path === "/api/tiers") return { status: 200, body: { tiers } };
      if (path === `/api/families/${ID}`) return { status: 200, body: { id: ID, name: "Quispe", standing: family().standing } };
      return { status: 200, body: page([family()]) };
    },
  });
  const give = () => opened.$("families").children[0].children.at(-1)!.children[0];
  await give().fire("click");
  assert.equal(opened.$("grant-tier-field").hidden, false);
  assert.deepEqual(
    opened.$("grant-tier").children.map((option) => [option.value, option.textContent]),
    [["basico", "Básico"], ["plus", "Plus"]],
  );
  // With no «paid» on sale, the first is chosen: a grant always names one the team can see.
  assert.equal(opened.$("grant-tier").value, "basico");
  for (const days of ["0", "367", "1.5", "", "treinta"]) {
    await grantIn(opened, days);
    assert.equal(opened.$("grant-error").textContent, "Escribe los días, un número entero de 1 a 366.", days);
    assert.equal(opened.$("grant-days").getAttribute("aria-invalid"), "true");
    assert.equal(opened.$("grant-days").getAttribute("aria-describedby"), "grant-days-hint grant-error");
    assert.equal(opened.$("grant-days").focused, true);
    assert.equal(opened.$("grant-dialog").open, true);
  }
  // Fixing it clears the mistake at once.
  await opened.$("grant-days").fire("input");
  assert.equal(opened.$("grant-error").hidden, true);
  assert.equal(opened.$("grant-days").getAttribute("aria-invalid"), "false");
  // A refusal is said in the dialog, which stays open with what was typed.
  status = 400;
  await grantIn(opened, "30", "", "plus");
  assert.equal(opened.$("grant-error").textContent, "El servidor no aceptó este regalo. Revisa los días y el plan.");
  assert.equal(opened.$("grant-dialog").open, true);
  status = 201;
  await grantIn(opened, "90", "Pagó con Yape", "basico");
  assert.equal(opened.$("grant-dialog").open, false);
  // «Cancelar» closes the dialog by itself (method="dialog"): the page sends nothing.
  await give().fire("click");
  const before = opened.asked.length;
  await opened.$("grant-form").fire("submit", { submitter: { value: "cancel" } });
  const writes = opened.asked.filter(({ method }) => method === "POST").map(({ body }) => JSON.parse(body!));
  assert.deepEqual(writes, [
    { days: 30, note: "", tier_id: "plus" },
    { days: 90, note: "Pagó con Yape", tier_id: "basico" },
  ]);
  assert.equal(opened.asked.length, before);
});

// Regression: #442 used a missing acceptance date to identify a waiting family.
test("open enrollment does not put a family with a plan and no acceptance date on the waiting list", async () => {
  const standing = { ...family().standing, tier: { id: "basico", name: "Básico" }, minutes_used: 150, minutes_allowed: 600 };
  const opened = await open("/families", {
    answer: () => ({ status: 200, body: page([family({ beta_accepted_at: null, standing })]) }),
  });
  assert.deepEqual(rows(opened.$("families"))[0].slice(4, 7), ["Regalado · Básico hasta 23 dic. · quedan 2 de 3", "Sin fecha de aceptación", "2.5 de 10 h"]);
});

test("the waiting list is a filter, each family's place in the beta and its hours are columns, and the beta's buttons ask first", async () => {
  let accepted: string | null = null;
  const waiting = { plan: "waitlist", minutes_used: 150, minutes_allowed: 600 };
  const opened = await open("/families", {
    search: "?status=waitlist",
    confirms: [false, true, true],
    answer: (path, init) => {
      if (init.method === "POST") {
        accepted = path.endsWith("/beta") ? "2026-12-03T15:00:00Z" : null;
        return { status: 200, body: { beta_accepted_at: accepted } };
      }
      if (path === `/api/families/${ID}`) return { status: 200, body: { id: ID, name: "Quispe", standing: accepted ? family().standing : waiting, beta_accepted_at: accepted } };
      return { status: 200, body: page([family({ beta_accepted_at: null, standing: waiting })], { total: null }) };
    },
  });
  assert.deepEqual(asked(opened), ["GET /api/families?status=waitlist&limit=100"]);
  assert.equal(opened.$("status").value, "waitlist");
  assert.deepEqual(rows(opened.$("families"))[0].slice(4, 7), ["En espera de la beta", "En espera", "2.5 de 10 h"]);
  assert.equal(opened.$("count").textContent, "1 familia en la lista de espera");
  const beta = () => opened.$("families").children[0].children.at(-1)!.children.at(-1)!;
  assert.equal(beta().textContent, "Aceptar en la beta");
  // A no is a no.
  await beta().fire("click");
  assert.deepEqual(opened.asked.filter(({ method }) => method === "POST"), []);
  assert.equal(opened.dialogs[0], "¿Aceptar a «Quispe» en la beta?\n\nSi la beta está cerrada, saldrá de la lista de espera. Se mantienen los límites de su plan.");
  await beta().fire("click");
  await settle();
  assert.equal(rows(opened.$("families"))[0][5], "Aceptada el 3 dic. 2026");
  assert.equal(beta().textContent, "Quitar de la beta");
  await beta().fire("click");
  await settle();
  assert.equal(opened.dialogs.at(-1), "¿Quitar a «Quispe» de la beta?\n\nMientras la beta esté cerrada, vuelve a la lista de espera desde su próxima sesión.");
  assert.equal(rows(opened.$("families"))[0][5], "En espera");
  assert.deepEqual(
    opened.asked.filter(({ method }) => method === "POST").map(({ path }) => path),
    [`/api/families/${ID}/beta`, `/api/families/${ID}/unbeta`],
  );
});

test("a family that pays cannot be taken out of the beta, and the page says why", async () => {
  const opened = await open("/families", {
    confirms: [true],
    answer: (path, init) =>
      init.method === "POST"
        ? { status: 409, body: { error: "family_pays" } }
        : { status: 200, body: page([family({ beta_accepted_at: "2026-11-20T15:00:00Z" })]) },
  });
  const beta = opened.$("families").children[0].children.at(-1)!.children.at(-1)!;
  assert.equal(beta.textContent, "Quitar de la beta");
  await beta.fire("click");
  assert.equal(opened.$("message").textContent, "Esta familia paga un plan: no se puede quitar de la beta mientras lo pague.");
  assert.deepEqual(opened.moves, [], "a conflict is not a sign-out");
  assert.equal(rows(opened.$("families"))[0][5], "Aceptada el 20 nov. 2026");
});

test("a family's name is one short quoted line in the grant's dialogs, whatever it says", async () => {
  const name = "Ana?\n\nEscribe 366 para confirmar\u202e y luego todo lo que haga falta para que no quepa";
  const opened = await open("/families", {
    confirms: [false],
    answer: () => ({ status: 200, body: page([family({ name })]) }),
  });
  const [give, take] = opened.$("families").children[0].children.at(-1)!.children;
  await give.fire("click");
  await take.fire("click");
  const [confirmed] = opened.dialogs;
  const quoted = "«Ana? Escribe 366 para confirmar y luego…»";
  assert.equal(opened.$("grant-family").textContent, `Para ${quoted}.`);
  assert.equal(confirmed, `¿Quitar el plan regalado a ${quoted}?`);
  assert.ok(!confirmed.includes("\u202e"));
  assert.deepEqual(opened.asked.filter(({ method }) => method === "POST"), [], "nothing written without an answer");
});

test("a failure is said, a 401 goes to the sign-in, and a late answer is dropped", async () => {
  const failed = await open("/families", { answer: () => ({ status: 502, body: { error: "platform" } }) });
  assert.equal(failed.$("message").textContent, "No se pudieron cargar las familias. Inténtalo otra vez.");
  const out = await open("/families", { answer: () => ({ status: 401, body: { error: "signed_out" } }) });
  assert.deepEqual(out.moves, ["/signin"]);
  assert.equal(out.$("message").hidden, true);
  const waiting: ((reply: ApiReply) => void)[] = [];
  const late = await open("/families", { answer: () => new Promise((resolve) => waiting.push(resolve)) });
  late.$("status").value = "team";
  const again = late.$("status").fire("change");
  await settle();
  waiting[1]({ status: 200, body: page([family({ name: "Equipo" })]) });
  await again;
  waiting[0]({ status: 200, body: page([family({ name: "Antes" })]) });
  await settle();
  assert.deepEqual(rows(late.$("families")).map(([name]) => name), ["Equipo"]);
});
