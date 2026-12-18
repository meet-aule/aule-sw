// «Resumen» (web/src/screens/Overview) as it is built: what it asks and in
// which order, the 14 days' figures and rows, the paid families' costs, the
// pilot's figures and tables, the build line, and what each failure leaves.
// The arithmetic itself is test/pilot.test.ts's. Every number is invented.
process.env.TZ = "America/Lima";

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ApiReply, Element } from "./dom.ts";
import { open, rows, walk } from "./dom.ts";

const DAILY = {
  days: [
    { day: "2026-11-24", email_access: { issued: 3, redeemed: 2 }, sessions: { started: 4, students: 3 }, cost_usd: { minutes: 61.5, total: 1.234, per_hour: 1.2 } },
    { day: "2026-11-25", email_access: null, sessions: { started: 1, students: 1 }, cost_usd: { minutes: 10, total: 0.5, per_hour: 3 } },
  ],
  paid_family_costs_30d: { median_usd: 2.5, p90_usd: 4.25, families: 5, complete_families: 4, no_sessions: 1, measured_sessions: 9, sessions: 10 },
};
const line = (week: string, source: string | null, families: number, with_profile: number, started: number, week1_over: number, repeated: number, paying: number) => ({
  week,
  source,
  families,
  with_profile,
  started,
  week1_over,
  repeated,
  week4_over: 0,
  week4: 0,
  paying,
});
const WEEKLY = {
  timezone_offset_minutes: -300,
  cohorts: [line("2026-11-23", "cesar", 3, 2, 2, 1, 1, 0), line("2026-11-23", null, 1, 1, 0, 0, 0, 0), line("2026-11-16", "colegio-2", 2, 2, 2, 2, 1, 1)],
  children: { with_a_session: 3, week1_over: 2, back_in_week1: 1, back_so_far: 1 },
  talk: { median_child_turns_per_minute: 0.75, sessions: 2 },
  fraction_transfer: { eligible: 4, assessed: 3, independent: 1, without_followup: 1, pending: 2 },
};
const BUILD = { admin: { version: "0.0.1", commit: "0123456789ab" }, platform: { version: "0.0.7", commit: "fedcba987654" } };

/** The console as the overview asks it, with any answer the test changes. */
function platform(overrides: Record<string, ApiReply> = {}) {
  const answers: Record<string, ApiReply> = {
    "/api/families?limit=1": { status: 200, body: { families: [], total: 12, next: null } },
    "/api/metrics/daily": { status: 200, body: DAILY },
    "/api/metrics/weekly": { status: 200, body: WEEKLY },
    "/api/build": { status: 200, body: BUILD },
    ...overrides,
  };
  return (path: string) => answers[path] ?? { status: 404, body: { error: "not_found" } };
}
const figures = (box: Element) => box.children.map((figure) => [figure.children[0].textContent, figure.textContent]);

test("the overview asks for its numbers, then the pilot's and the build, and draws each as text", async () => {
  const page = await open("/", { answer: platform() });
  assert.deepEqual(
    page.asked.map(({ path }) => path),
    ["/api/families?limit=1", "/api/metrics/daily", "/api/metrics/weekly", "/api/build"],
  );
  assert.equal(page.$("overview").hidden, false);
  assert.deepEqual(figures(page.$("figures")), [
    ["5", "5sesiones"],
    ["72", "72minutos medidos"],
    ["1.73", "1.73USD en servicios"],
    ["12", "12familias"],
  ]);
  assert.deepEqual(rows(page.$("days")), [
    ["2026-11-24", "3", "2", "4", "3", "61.5", "1.23", "1.20"],
    ["2026-11-25", "—", "—", "1", "1", "10", "0.50", "3.00"],
  ]);
  assert.equal(page.$("paid-costs").hidden, false);
  assert.deepEqual(figures(page.$("paid-cost-figures")).map(([, all]) => all), ["USD 2.50mediana por familia", "USD 4.25percentil 90 por familia"]);
  assert.equal(page.$("paid-cost-coverage").textContent, "La muestra incluye 4 de 5 familias (1 sin sesiones). Se registró el uso de 9 de 10 sesiones.");
  assert.equal(page.$("build").textContent, "aule-admin 0.0.1 (0123456) · aule-platform 0.0.7 (fedcba9)");
  assert.equal(page.$("build").hidden, false);
  assert.equal(page.$("message").hidden, true);
});

test("the pilot's weeks add up their links, the links add up over the weeks, and the children's figures come with them", async () => {
  const page = await open("/", { answer: platform() });
  assert.equal(page.$("pilot").hidden, false);
  assert.equal(page.$("pilot-zone").textContent, "en hora de Perú");
  assert.deepEqual(rows(page.$("weeks")), [
    ["Semana del 23 nov.", "Todos los enlaces", "4", "3 (75 %)", "2 (50 %)", "1 de 1 (100 %)", "—", "0 de 1 (0 %)"],
    ["", "cesar", "3", "2 (67 %)", "2 (67 %)", "1 de 1 (100 %)", "—", "0 de 1 (0 %)"],
    ["", "sin enlace", "1", "1 (100 %)", "0 (0 %)", "—", "—", "—"],
    ["Semana del 16 nov.", "colegio-2", "2", "2 (100 %)", "2 (100 %)", "1 de 2 (50 %)", "—", "1 de 2 (50 %)"],
  ]);
  assert.deepEqual(rows(page.$("sources")), [
    ["cesar", "3", "2 (67 %)", "2 (67 %)", "1 de 1 (100 %)", "—", "0 de 1 (0 %)"],
    ["colegio-2", "2", "2 (100 %)", "2 (100 %)", "1 de 2 (50 %)", "—", "1 de 2 (50 %)"],
    ["sin enlace", "1", "1 (100 %)", "0 (0 %)", "—", "—", "—"],
  ]);
  assert.deepEqual(figures(page.$("pilot-figures")).map(([value]) => value), ["1 de 2 (50 %)", "0,8"]);
  assert.equal(page.$("fraction-transfer").hidden, false);
  assert.deepEqual(figures(page.$("transfer-figures")).map(([value]) => value), ["1 de 3 (33 %)", "3 de 4 (75 %)", "1", "2"]);
  assert.equal(page.$("pilot-message").hidden, true);
});

test("the pilot separates completed trials, purchases and second months by week and by link", async () => {
  const cohorts = WEEKLY.cohorts.map((row, index) => ({
    ...row,
    trial_completed: [2, 1, 1][index],
    paid: [1, 0, 2][index],
    first_month_over: [0, 0, 2][index],
    renewed: [0, 0, 1][index],
  }));
  const answer = platform({ "/api/metrics/weekly": { status: 200, body: { ...WEEKLY, cohorts } } });
  const page = await open("/", { answer });
  assert.deepEqual(figures(page.$("outcome-figures")).map(([value]) => value), ["4 de 6 (67 %)", "3 de 6 (50 %)", "1 de 2 (50 %)"]);
  assert.deepEqual(rows(page.$("weeks"))[0].slice(-3), ["3 (75 %)", "1 (25 %)", "—"]);
  assert.deepEqual(rows(page.$("sources"))[1].slice(-3), ["1 (50 %)", "2 (100 %)", "1 de 2 (50 %)"]);
  assert.doesNotMatch(page.$("pilot").textContent, /Con plan/);
  const english = await open("/", { search: "?lang=en", answer });
  assert.equal(rows(english.$("weeks"))[0][1], "All links");
  assert.match(english.$("outcome-figures").textContent, /1 of 2 \(50%\)/);
  assert.match(english.$("pilot").textContent, /Second month/);
  assert.equal(english.window.document.querySelectorAll("#pilot [role=region][tabindex='0']").length, 2);
});

test("an older platform, a zone of its own and no families yet are each said", async () => {
  const page = await open("/", {
    answer: platform({ "/api/metrics/weekly": { status: 200, body: { timezone_offset_minutes: -180, cohorts: [] } }, "/api/families?limit=1": { status: 200, body: { families: [] } } }),
  });
  assert.deepEqual(figures(page.$("figures")).at(-1), ["—", "—familias"]);
  assert.equal(page.$("pilot-zone").textContent, "en hora UTC−3");
  assert.equal(page.$("pilot-message").textContent, "Todavía no hay familias en estas semanas.");
  assert.equal(page.$("pilot-message").hidden, false);
  assert.equal(page.$("fraction-transfer").hidden, true);
  assert.deepEqual(rows(page.$("weeks")), []);
  const costless = await open("/", { answer: platform({ "/api/metrics/daily": { status: 200, body: { days: [] } } }) });
  assert.equal(costless.$("paid-costs").hidden, true);
  const unpaid = await open("/", { answer: platform({ "/api/metrics/daily": { status: 200, body: { days: [], paid_family_costs_30d: { families: 0 } } } }) });
  assert.equal(unpaid.$("paid-cost-coverage").textContent, "Aún no hay familias con un pago de tutoría confirmado en este período.");
  assert.deepEqual(figures(unpaid.$("paid-cost-figures")).map(([value]) => value), ["—", "—"]);
});

test("what the platform answers is drawn as text, never as HTML", async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const page = await open("/", {
    answer: platform({ "/api/metrics/daily": { status: 200, body: { days: [{ ...DAILY.days[0], day: hostile }] } } }),
  });
  assert.equal(rows(page.$("days"))[0][0], hostile);
  assert.deepEqual([...new Set([...walk(page.$("days"))].map((element) => element.tagName))].sort(), ["TBODY", "TD", "TR"]);
});

test("a failure is said where it happened, and a 401 goes to the sign-in", async () => {
  const failed = await open("/", { answer: platform({ "/api/metrics/daily": { status: 502, body: { error: "platform" } } }) });
  assert.equal(failed.$("message").textContent, "No se pudo cargar el panel. Recarga la página.");
  assert.equal(failed.$("overview").hidden, true);
  assert.deepEqual(failed.asked.map(({ path }) => path), ["/api/families?limit=1", "/api/metrics/daily"], "the pilot is not asked for");
  // The pilot's numbers fail on their own: the rest still shows.
  const pilotless = await open("/", { answer: platform({ "/api/metrics/weekly": { status: 502, body: { error: "platform" } } }) });
  assert.equal(pilotless.$("overview").hidden, false);
  assert.equal(pilotless.$("pilot").hidden, false);
  assert.equal(pilotless.$("pilot-message").textContent, "No se pudieron cargar las cifras del piloto. Recarga la página.");
  // The build line is left out when it cannot be read.
  const buildless = await open("/", { answer: platform({ "/api/build": { status: 502, body: { error: "platform" } } }) });
  assert.equal(buildless.$("build").hidden, true);
  assert.equal(buildless.$("message").hidden, true);
  const out = await open("/", { answer: () => ({ status: 401, body: { error: "signed_out" } }) });
  assert.deepEqual(out.moves, ["/signin", "/signin"]);
  assert.equal(out.$("message").hidden, true);
});
