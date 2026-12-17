// «Pedidos»: the shop's recent orders of devices, each with its payment, its
// units and amount, and what the buyer filled in for delivery and the receipt.

import { Fragment, useEffect, useEffectEvent, useState } from "react";

import { get, reason } from "../../api.ts";
import { Message, Page, panel } from "../../components/Page/Page.tsx";
import { label, text } from "../../labels.ts";
import { labels, ui } from "../../language.ts";
import type { Buyer } from "../../platform.ts";

const { day, documentType } = labels;

/** An order as the platform lists it. */
type Order = { id?: unknown; created_at?: string | null; status?: unknown; quantity?: unknown; amount_cents?: unknown; buyer?: Buyer };

/** A payment's state, in the team's words. */
const STATUS: Readonly<Record<string, string>> = {
  approved: ui.paymentApproved,
  pending: ui.paymentPending,
  creating: ui.checkingOut,
  rejected: ui.paymentRejected,
  refunded: ui.refunded,
  charged_back: ui.chargeback,
  cancelled: ui.cancelled,
  in_process: ui.paymentProcessing,
};

/** What the buyer filled in, in the form's order: [its field, its words]. */
const DETAILS = [
  ["nombres", ui.firstNames],
  ["apellidos", ui.lastNames],
  ["email", ui.email],
  ["telefono", ui.phone],
  ["direccion", ui.address],
  ["distrito", ui.district],
  ["provincia", ui.province],
  ["departamento", ui.department],
  ["referencia", ui.reference],
  ["comprobante", ui.receipt],
  ["tipoDocumento", ui.documentType],
  ["documento", ui.documentNumber],
  ["razonSocial", ui.companyName],
] as const;

/** An order as it is drawn. */
type Shown = { id: string; summary: string; details: [string, string][] };

const RECEIPTS = { boleta: ui.salesReceipt, factura: ui.invoice };

function detail(buyer: Buyer | undefined, key: string): string {
  if (key === "tipoDocumento") return documentType(buyer);
  if (key === "comprobante") return label(RECEIPTS, buyer?.comprobante);
  return text(buyer?.[key] || "—");
}

const shown = (order: Order): Shown => ({
  id: text(order.id),
  summary: ui.orderSummary(
    day(order.created_at),
    label(STATUS, order.status),
    String(order.quantity),
    (Number(order.amount_cents) / 100).toFixed(2),
  ),
  details: DETAILS.map(([key, words]) => [words, detail(order.buyer, key)]),
});

export function Orders() {
  const [message, setMessage] = useState("");
  const [reading, setReading] = useState(false);
  const [count, setCount] = useState("");
  const [orders, setOrders] = useState<Shown[]>([]);

  async function read() {
    setReading(true);
    try {
      const data = await get<{ orders: Order[] }>("/api/orders");
      setCount(ui.recentOrders(data.orders.length));
      setOrders(data.orders.map(shown));
      setMessage("");
    } catch (error) {
      if (reason(error) !== "signed_out") setMessage(ui.ordersFailed);
    } finally {
      setReading(false);
    }
  }

  const first = useEffectEvent(() => void read());
  useEffect(() => first(), []);

  return (
    <Page title={ui.ordersTitle} current="/orders">
      <Message text={message} role="alert" />

      <section aria-labelledby="orders-title">
        <h2 id="orders-title">{ui.deviceOrders}</h2>
        <p>
          {ui.preorder}
        </p>
        <button id="refresh" type="button" disabled={reading} onClick={() => void read()}>
          {ui.refresh}
        </button>
        <p id="count" className={panel.lead} role="status">
          {count}
        </p>
        <div id="orders">
          {orders.map((order, index) => (
            <article key={index}>
              <h3>{order.id}</h3>
              <p>{order.summary}</p>
              <dl>
                {order.details.map(([words, value]) => (
                  <Fragment key={words}>
                    <dt>{words}</dt>
                    <dd>{value}</dd>
                  </Fragment>
                ))}
              </dl>
            </article>
          ))}
        </div>
      </section>
    </Page>
  );
}
