// «Pedidos»: the shop's recent orders of devices, each with its payment, its
// units and amount, and what the buyer filled in for delivery and the receipt.

import { Fragment, useEffect, useEffectEvent, useState } from "react";

import { get, reason } from "../../api.ts";
import { Message, Page, panel } from "../../components/Page/Page.tsx";
import { day, documentType, text } from "../../labels.ts";
import type { Buyer } from "../../platform.ts";

/** An order as the platform lists it. */
type Order = { id?: unknown; created_at?: string | null; status?: unknown; quantity?: unknown; amount_cents?: unknown; buyer?: Buyer };

/** A payment's state, in the team's words. */
const STATUS: Readonly<Record<string, string>> = {
  approved: "Pago aprobado",
  pending: "Pago pendiente",
  creating: "Confirmando checkout",
  rejected: "Pago rechazado",
  refunded: "Reembolsado",
  charged_back: "Contracargo",
  cancelled: "Cancelado",
  in_process: "Pago en proceso",
};

/** What the buyer filled in, in the form's order: [its field, its words]. */
const DETAILS = [
  ["nombres", "Nombres"],
  ["apellidos", "Apellidos"],
  ["email", "Correo"],
  ["telefono", "Teléfono"],
  ["direccion", "Dirección"],
  ["distrito", "Distrito"],
  ["provincia", "Provincia"],
  ["departamento", "Departamento"],
  ["referencia", "Referencia"],
  ["comprobante", "Comprobante"],
  ["tipoDocumento", "Tipo de documento"],
  ["documento", "Número de documento"],
  ["razonSocial", "Razón social"],
] as const;

/** An order as it is drawn. */
type Shown = { id: string; summary: string; details: [string, string][] };

const shown = (order: Order): Shown => ({
  id: text(order.id),
  summary: `${day(order.created_at)} · ${STATUS[String(order.status)] ?? String(order.status)} · ${String(order.quantity)} unidades · S/ ${(Number(order.amount_cents) / 100).toFixed(2)}`,
  details: DETAILS.map(([key, words]) => [words, key === "tipoDocumento" ? documentType(order.buyer) : text((order.buyer as Buyer)[key] || "—")]),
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
      setCount(`${data.orders.length} pedidos recientes`);
      setOrders(data.orders.map(shown));
    } catch (error) {
      // What went wrong, as the API's call names it.
      setMessage(reason(error));
    } finally {
      setReading(false);
    }
  }

  const first = useEffectEvent(() => void read());
  useEffect(() => first(), []);

  return (
    <Page title="Aule · Panel del equipo · Pedidos" current="/orders">
      <Message text={message} role="alert" />

      <section aria-labelledby="orders-title">
        <h2 id="orders-title">Pedidos de dispositivos</h2>
        <p>
          Preventa del primer lote, todavía sin fecha de entrega: a cada comprador se le escribe con la fecha cuando el primer lote supere sus
          pruebas en banco, y puede cancelar antes de la entrega con reembolso total. Envío incluido a Lima Metropolitana y Callao. Tres meses de
          tutoría por dispositivo.
        </p>
        <button id="refresh" type="button" disabled={reading} onClick={() => void read()}>
          Actualizar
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
