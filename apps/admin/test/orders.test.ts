// «Pedidos» (web/src/screens/Orders) as it is built: each order with its
// payment, units and amount, what its buyer filled in, the kind of paper its
// receipt names, every value drawn as text, and «Actualizar». The orders and
// their buyers are invented.
process.env.TZ = "America/Lima";

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Buyer } from "../web/src/platform.ts";
import type { ApiReply } from "./dom.ts";
import { open, walk } from "./dom.ts";

const buyer = (more: Buyer = {}) => ({
  nombres: "Ana",
  apellidos: "Pérez",
  email: "ana@example.org",
  direccion: "Calle Inventada 123",
  distrito: "Miraflores",
  provincia: "Lima",
  departamento: "Lima",
  comprobante: "boleta",
  tipoDocumento: "CE",
  documento: "001234567",
  ...more,
});
const ORDER = { id: "ord_inventado_1", created_at: "2026-11-25T15:00:00Z", status: "approved", quantity: 2, amount_cents: 59800, buyer: buyer() };
/** Each order as [its title, its summary, and its details as [label, value]]. */
const drawn = (page: Awaited<ReturnType<typeof open>>) =>
  page.$("orders").children.map(({ children: [title, summary, details] }) => {
    const pairs = details.children;
    return [title.textContent, summary.textContent, pairs.filter((_, index) => index % 2 === 0).map((term, index) => [term.textContent, pairs[index * 2 + 1].textContent])] as const;
  });

test("each order says its payment, units and amount, and what its buyer filled in", async () => {
  const page = await open("/orders", {
    answer: () => ({ status: 200, body: { orders: [ORDER, { ...ORDER, id: "ord_inventado_2", status: "chargeback_unknown", quantity: 1, amount_cents: 29900, buyer: buyer({ tipoDocumento: undefined, comprobante: "factura", razonSocial: "Inventada SAC" }) }] } }),
  });
  assert.deepEqual(page.asked.map(({ path }) => path), ["/api/orders"]);
  assert.equal(page.$("count").textContent, "2 pedidos recientes");
  const [first, second] = drawn(page);
  assert.deepEqual(first.slice(0, 2), ["ord_inventado_1", "25 nov. · Pago aprobado · 2 unidades · S/ 598.00"]);
  assert.deepEqual(first[2], [
    ["Nombres", "Ana"],
    ["Apellidos", "Pérez"],
    ["Correo", "ana@example.org"],
    ["Teléfono", "—"],
    ["Dirección", "Calle Inventada 123"],
    ["Distrito", "Miraflores"],
    ["Provincia", "Lima"],
    ["Departamento", "Lima"],
    ["Referencia", "—"],
    ["Comprobante", "boleta"],
    ["Tipo de documento", "Carné de extranjería (4)"],
    ["Número de documento", "001234567"],
    ["Razón social", "—"],
  ]);
  // A payment's state the page has no words for is shown as the platform names it; an order from before the choice of paper reads as it was.
  assert.equal(second[1], "25 nov. · chargeback_unknown · 1 unidades · S/ 299.00");
  assert.deepEqual(second[2].filter(([term]) => ["Tipo de documento", "Razón social"].includes(term)), [
    ["Tipo de documento", "RUC (6)"],
    ["Razón social", "Inventada SAC"],
  ]);
  assert.equal(page.$("refresh").disabled, false);
  assert.equal(page.$("message").hidden, true);
});

test("what the buyer typed is drawn as text, never as HTML", async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const page = await open("/orders", { answer: () => ({ status: 200, body: { orders: [{ ...ORDER, id: hostile, buyer: buyer({ nombres: hostile }) }] } }) });
  const [order] = drawn(page);
  assert.equal(order[0], hostile);
  assert.deepEqual(order[2][0], ["Nombres", hostile]);
  assert.deepEqual([...new Set([...walk(page.$("orders"))].map((element) => element.tagName))].sort(), ["ARTICLE", "DD", "DIV", "DL", "DT", "H3", "P"]);
});

test("«Actualizar» asks again, and a failure is said as the API names it", async () => {
  let answer: ApiReply = { status: 502, body: { error: "platform" } };
  const page = await open("/orders", { answer: () => answer });
  assert.equal(page.$("message").textContent, "failed");
  assert.equal(page.$("message").hidden, false);
  assert.equal(page.$("refresh").disabled, false);
  answer = { status: 200, body: { orders: [ORDER] } };
  await page.$("refresh").fire("click");
  assert.equal(page.asked.length, 2);
  assert.equal(page.$("count").textContent, "1 pedidos recientes");
  assert.equal(drawn(page).length, 1);
});
