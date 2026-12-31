# Billing

The platform owns the payment ledger. The store is a client with its own narrow
bearer token, never the operator token. Mercado Pago credentials exist only in
platform and worker environment files. Neither Aule frontend receives a card,
card token, access token or webhook secret. Only the adult buyer's email goes to
the hosted checkout; shipping details remain in Aule and its company email.

## Current offer

- Device: S/100, a pre-order of the first batch with no delivery date yet (the
  buyer is written to with the date once the first batch passes its bench tests,
  and may cancel before delivery for a full refund), delivery included, only
  Lima Metropolitana and Callao. Three calendar months of tutoring per device.
- The browser tutor is in open beta. Families can sign up without approval.
  With the default settings (`AULE_CLOSED_BETA=0` and `AULE_FREE_ACCESS=0`),
  [trial and plan limits](README.md#api) apply. The team sets the trial's
  sessions and days, and a family's sessions a day, in the console.
  `AULE_UNPAID_MINUTES_PER_DAY` can cap the minutes that all the families
  without a plan, on their trial or under free access, take in a day.
- The team manages tiers in the console. The [family
  guides](../playground/README.md) say no price or quota: they link to the
  store's pricing page, which reads this catalog.
  A family can authorize monthly renewal or pay for one month at a time
  without renewal or a Mercado Pago account, using Yape, a card or cash.
- For temporary free access, set `AULE_FREE_ACCESS=1` on both platform and
  playground. The platform bypasses trial and plan limits but still records
  usage, and the family's sessions a day still hold. Monthly
  checkout and device-month redemption return 409 while free access is on.
  Included months remain reserved.
- The verified purchase-email account activates included months from
  **My plan and payments**. An explicit confirmation cancels existing renewal,
  preserves time already paid for and starts the included period after it.
  Redemption does not enroll the account in future charges.

## Routes

Guardian session: `GET /v1/me/billing`, `POST /v1/me/billing/{subscribe,month,cancel,refund,refresh,redeem}`.
The playground exposes these at `api/billing` and `api/billing/<action>` with
same-origin JSON checks for writes. The child's session and gates are unchanged.

A plan is bought by tier (`plan_tiers`, set by the team at `/v1/admin/tiers`,
see the platform's README). `GET /v1/me/billing` lists the tiers on sale
(`tiers`: active, with a price, the lowest position first) and keeps
`price_cents` as the first one's. `subscribe` takes `tier_id`, needed only
while more than one is on sale. The checkout records the tier and its price;
the provider's agreement is for that amount, every renewal is checked against
it and every paid month gives what the tier gave when it was bought (its caps
are kept on the checkout and on each month's subscription), whatever the team
changes later. A family with a plan in progress buys another tier only after
cancelling it (409); a checkout left pending at the provider is cancelled the
same way, from **My plan and payments**. The new tier's first month begins
where the paid months still running or waiting end, so no day is paid twice.
While `AULE_CLOSED_BETA=1`, a family the team has not accepted cannot
subscribe (403 `beta_pending`), and `GET /v1/me/billing` says `waitlist: true`.
A family that pays, links an Aule device or activates a device's months is let
into the beta, free access or not: what it bought always works. The team
cannot take it out again while it pays (409).

### A month paid at once

A card subscription (`subscribe`, Mercado Pago's `/preapproval`) can only be
paid with a card, and Mercado Pago asks the payer to sign in to an account.
`month` is the other way: a Checkout Pro preference (`/checkout/preferences`,
as for a device) for one month of the tier chosen, at its price, where the
family may pay as a guest with Yape, a card or cash. It takes `accept_month:
true` and `tier_id` as `subscribe` does, and answers the checkout with its
`checkout_url`. A month still to be paid, at the same tier and price, is the
one offered again: one checkout and one preference. After a creation whose
answer was lost, the preference is found by its reference (`find_order`), never
created a second time.

Its approved payment gives one calendar month, after the months already paid
or waiting their turn, exactly as a renewal's does (`apply_payment`, the
checkout's `kind` is `month`), and replaying it gives no more. Nothing renews
it. It is refused (409) while a renewal the family authorized may still
charge it; cancelling the renewal first keeps the time paid for. A family may
start a card subscription after paying a month: its first charge waits behind
the month. `GET /v1/me/billing` says `paid_until`, the end of the last month
paid for while one runs or waits.

The worker reminds the buyer, by email, of the family's last month paid at
once (`schedule`, `send_reminder`): five days before it ends, the day before,
and the day it ends, when sessions stop with no grace. Each step is sent once
(`subscriptions.reminded`), with the link back to the account to pay the next
month. A month paid after it, a longer plan or an authorized renewal leaves
nothing to tell; a month that ended more than a day ago is not told of. The
reminders are transactional mail, like receipts: sent to the address that
paid, in the checkout's language, without an unsubscribe link.

### Free days with a card

Off while the team's `card_trial_days` is null (`family_limits`): then no family
is offered any of this. While it is a number of days, a family that
never had a trial or paid has them once (`plans::card_trial_left`):
`GET /v1/me/billing` says how many in `trial_days`. `subscribe` and `month` take
`trial_days`, the days the page showed; if they are not what the family would
get now, 409 and nothing is bought. The checkout keeps them, in `trial_days` and
in the buyer's consent (`buyer.trial_days`). The code is `src/billing/trial.rs`.

**A renewal** charges after them. The agreement is made with
`auto_recurring.free_trial` (`{"frequency": N, "frequency_type": "days"}`).

- An agreement that comes back without exactly those days would charge on the
  first day: it is cancelled before anybody is sent to it, and `subscribe`
  answers 503. It is checked until the days begin and not after, so a provider
  that stops saying them does not leave a paying family without its months.
- An unfinished checkout with other days than those offered now is ended at
  the provider and another is made. The provider is asked first: one the family
  has just authorized stays.
- A creation the provider refuses (4xx) is closed, so the family can try again.
  It is still looked for during the 90 days, and not being there is no failure.
  If it is there after all, it is ended and what it charged is given back.
  After a timeout or a 5xx the agreement may exist: it is looked for and never
  made twice, as always.
- The first time it is seen `authorized`, in that transaction, the days begin:
  one `subscriptions` row, plan `card_trial`, until the provider's
  `next_payment_date`. The platform may learn of it days late, so that date is
  taken when it is still to come and is no sooner than a day before the days
  counted from the purchase, and no later than a day after them counted from
  now; if not, the row lasts the days promised from now. The checkout's
  `activated_at` is when they began, and what makes it happen once: if the row
  cannot be written, the checkout stays as it was and the next pass tries again.
- The first paid month begins where they end. Cancelling leaves them.
- Two days before they end the buyer is told the day, the amount, that it
  repeats every month and where to cancel (`card_trial_reminder`), once
  (`subscriptions.reminded`). A renewal cancelled since is not written to.
- A charge that fails (`rejected`) gives no month. The buyer is told that it
  failed, that sessions stop when the time they have runs out, that Mercado Pago
  may try again, and how to pay: the card of the subscription in their Mercado
  Pago account, or cancelling and paying a month. This mail is every renewal's,
  with free days or without.
- A charge approved after such a renewal was cancelled is given back, and gives
  no month. A renewal bought without free days is not: a payment of one that
  comes in late still counts, as before. A renewal cancelled in the provider's
  own page is dated when the platform learns of it.

**A month paid at once** cannot be charged later. It is paid on the first day,
and for as many days from its approval the family may have the money back:
`refund_until` says until when, and `POST /v1/me/billing/refund` asks for it
(409 when there is nothing to give back). That it was asked for is kept first,
in the month's `cancelled_at`, and then the provider is asked. If it fails, the
answer is still 200 with `refund_pending: true`, and each reconciliation asks
again until the payment says it was refunded. The month stays until then.

**One or the other.** Before a month is handed over, a renewal with free days
that was not finished is ended at the provider; if that fails, 503 and there is
no month. When a month is paid, one opened before that payment is ended too,
since the month's page may have been opened first. What stays possible is what
always was: a family that authorizes the renewal and then pays a month's page it
had left open pays both, and the renewal's month waits behind the other.

**Giving money back.** `Gateway::refund` posts to `/v1/payments/{id}/refunds`
without an amount, which is all of it, with an `X-Idempotency-Key` made from the
payment's id, so a try after a lost answer is the same refund. The key never
changes because the provider's
[reference](https://www.mercadopago.com.pe/developers/en/reference/online-payments/checkout-api-payments/create-refund/post)
(read on 2026-12-29) does not say that a payment cannot be given back beyond its
amount. It only names errors that suggest it, `4296 Charge-already-refunded` and
`4293 Invalid-payment-status-to-refund-charges`, and does not say what a repeated
key answers. Nothing is called refunded until the payment, read again, says so.
A refund comes out of the account's balance and is refused without enough of it.
The provider allows it for 90 days after the approval on
[one page](https://www.mercadopago.com.pe/developers/es/docs/checkout-api-payments/payment-management/cancellations-and-refunds/introduction)
and for 180 on
[another](https://www.mercadopago.com.pe/developers/en/docs/checkout-pro-preferences/additional-settings/refunds-and-cancellations);
the platform goes by the shorter: a month is reconciled for 90 days after it was
opened and a cancelled renewal for 90 days after it was cancelled. One still owed then
needs a person: it is a checkout with `trial_days` and `cancelled_at` whose
payment is `approved` (for a renewal, approved after `cancelled_at`).

**Trying it while it is off.** A guardian on the team (`plans::on_team`) may send
any `trial_days` from 1 to 30, as often as needed, and a `tier_id` that is not on
sale and has a price. Nobody else can. It is real money.

Store token: `GET /v1/store/catalog`, `POST /v1/store/orders`,
`GET /v1/store/order?id=<uuid>`.

The catalog includes the device, plans for sale, trial limits and enrollment
mode. This example shows open enrollment with illustrative prices.

```json
{ "available": true, "price_cents": 10000, "shipping_cents": 0, "currency": "PEN",
  "delivery": "…", "included_months": 3, "coverage": ["Lima Metropolitana", "Callao"],
  "plans": [{ "id": "mensual", "name": "Mensual", "price_cents": 5900, "currency": "PEN",
              "sessions_per_week": 3, "minutes_per_month": null }],
  "trial": { "sessions": 4, "days": 30, "card_days": null },
  "closed_beta": false }
```

`plans` are the tiers a family can buy (`plans::buyable_tiers`, as
`GET /v1/me/billing` lists them): active, with a price, by `position` and then
`id`. Only the team can grant a tier at no cost, so the catalog omits it.
`trial.card_days` is how many days a card has before its first charge, or null
while the trial asks for none; `sessions` and `days` are the trial without one.
With `closed_beta: false`, families need no approval and the trial starts
with the first session that counts. With `closed_beta: true`, it starts at
acceptance. The [trial and plan limits](README.md#api) still apply in open mode.

Orders persist before an external checkout is created. The caller supplies
a random UUID once per attempt. The platform rejects a replay with different
buyer details or quantity. The platform checks prices and delivery coverage.

A device order may carry `terms_version`: the date of the Terms the buyer
accepted, as the store publishes it (`2026-11-30`). It is optional, so an
older store keeps working; anything that is not a date is a 400. It is kept
with the order, in `buyer.offer.terms_version`, next to `terms_accepted`: the
Terms promise the buyer a record of the version they accepted.

A device order's buyer may carry `tipoDocumento`: the identity document the
receipt names. A boleta takes `DNI`, `CE` (carné de extranjería) or
`PASAPORTE`; a factura takes `RUC`. `documento` must then fit the type:

| `tipoDocumento` | Receipt | `documento` | SUNAT catalogue 06 code |
|---|---|---|---|
| `DNI` | boleta | 8 digits | 1 |
| `CE` | boleta | 1 to 12 letters (A–Z) and digits | 4 |
| `PASAPORTE` | boleta | 1 to 12 letters (A–Z) and digits | 7 |
| `RUC` | factura | 11 digits | 6 |

The lengths are SUNAT's for a receipt's buyer: DNI numeric 8 fixed, RUC
numeric 11 fixed, carné de extranjería and pasaporte alphanumeric up to 12,
variable ("Programa de Envío de Información - PEI", División Normativa de
Servicios, SUNAT: <https://cpe.sunat.gob.pe/sites/default/files/inline-files/pei%201.pdf>,
fields "Tipo de documento de identidad del cliente" and "Número de documento
de identidad del cliente"). SUNAT gives no fewest characters for the variable
ones. Without `tipoDocumento`, as an older store sends it, the rule is the one
from before: 8 digits for a boleta, 11 for a factura, and nothing is added to
the order. Anything else is a 400. The type is kept with the order in
`buyer.tipoDocumento`; the paid-order email names it with its SUNAT code, and
the console's order list shows it (a DNI or a RUC for an order without one).

Staff session: `GET /v1/admin/orders`, shown at the console's `/orders` page.
It contains adult delivery and requested tax-receipt details. A paid-order email
also goes to `AULE_ORDERS_EMAIL`. SUNAT tax receipts and shipping remain the
company's fulfillment process; a payment confirmation is not a tax invoice.

Public provider callback: `<AULE_PAYMENTS_PUBLIC_URL>/api/payments/webhook`
forwards to `/v1/payments/webhook`. The old store callback forwards to the same
ledger. Configure **payment**, **subscription_preapproval** and
**subscription_authorized_payment** in Mercado Pago, with the matching signing
secret. Require HTTPS and preserve `data.id`, `x-signature` and `x-request-id`.

## Complaints book

`POST /v1/store/complaints`, with the store's token, keeps a sheet of the
Libro de Reclamaciones and answers with its number. Peru's consumer code asks
a virtual complaints book for a correlative number and a record that stays;
the store used to mail each sheet, keep none, and number it with the date and
four random digits.

```json
{ "id": "7b0e…-uuid", "language": "es",
  "sheet": { "tipoDocumento": "DNI", "numeroDocumento": "12345678", "nombres": "…", "apellidos": "…",
             "email": "…", "telefono": "…", "direccion": "…", "departamento": "Lima",
             "tipoReclamo": "reclamo", "producto": "…", "monto": "…", "descripcion": "…", "pedido": "…",
             "menorEdad": false, "tutorNombres": "", "tutorApellidos": "", "tutorDocumento": "" } }
```

- `id` is the store's key for the sheet: a random UUID made once for a
  submission and sent again with every retry of it. The same key with the
  same sheet answers `200` with the sheet already kept, and stores nothing;
  with another sheet it is a `409`.
- `sheet` is the form's `ComplaintInput` (`lib/complaints.ts` in the store),
  as the store validated it. The platform checks it again: `tipoDocumento` is
  `DNI`, `CE`, `PASAPORTE` or `RUC`; `tipoReclamo` is `reclamo` or `queja`;
  `numeroDocumento` 6 to 20 characters, `nombres` and `apellidos` 2 to 120,
  `telefono` 6 to 30, `descripcion` 10 to 2000, `email` an address;
  `direccion` and `producto` up to 300, `departamento` and `pedido` up to 100,
  `monto` up to 60; `menorEdad` a boolean, and with it the three `tutor…`
  fields. Any other field is dropped. A refusal is a `400` whose message
  names the field (`sheet.descripcion is missing or not valid`) and nothing
  of what it held.
- The answer, `201` for a new sheet: `{ "id", "number", "created_at" }`, with
  `number` like `LR-2026-000001`: the sheet's place within its year, in the
  configured local time. It is the next of the year's count
  (`complaint_years`), which moves only up, under a lock, in the statement
  that stores the sheet: two at once never share a number, a sheet that fails
  leaves no gap, and a number once given is never given again, even when its
  sheet is deleted. The count is never behind the sheets the year kept. The
  store shows and mails that number.
- `401` without the store's token, `503` when the payments' settings, which
  hold that token, are not there. The body is 16 KiB at most.

Nothing of a sheet is logged: the log has its number. Sheets are linked to no
family and are not touched when an account is erased; how long they are kept
is the company's to decide, from what the regulation asks. The team reads
them in the database for now: there is no page for them yet.

A sheet the team files to try the form gets a number like any other, and the
store mails it. Do not delete it: mark it, and it keeps its number.

```sql
update complaints set test = true where number = 'LR-2026-000003';
```

A sheet is filed with `test` false; the customers' sheets are those `where
not test`.

Migration 0032 creates the table, `complaints`; nothing is in it until the
store files a sheet. An image from before it does not start on a database
that has run it. The entities add `complaint_years` and `complaints.test`
(false for the sheets already kept); an image from before them still starts,
but numbers from the sheets kept again.

A year with no count starts after the highest sheet it kept. A database whose
sheets were deleted before the count existed does not know their numbers:
once an image with the count has started, set the year's count to the highest
number that year gave (each is in the platform's log, `a complaint sheet was
stored`, and in the mail the store sent). For an invented `LR-2026-000007`:

```sql
insert into complaint_years (year, last_seq) values (2026, 7)
on conflict (year) do update set last_seq = greatest(complaint_years.last_seq, excluded.last_seq);
```

A value lower than the count changes nothing.

To go back: export the sheets first (they are a record the company must
keep), then, with the platform and the worker stopped, `drop table
complaint_years`, `drop table complaints` and `delete from _sqlx_migrations
where version = 32` in one transaction.

## Activation

1. Complete the account's phone/identity/email checks and create the application.
2. Put the payment fields documented in the root `.env.example` in a separate
   `/etc/aule/billing.env` (owner-only permissions). The server wrapper sets
   `AULE_BILLING_ENV_FILE`; Compose gives this file only to platform and worker.
   Do not put payment credentials in the shared `aule.env`. Configure
   `AULE_PLATFORM_URL` plus the same dedicated `AULE_STORE_TOKEN` in the store.
   Use the existing Linux host network and loopback; do not expose the platform port publicly.
3. Migrate/restart platform and worker, then playground, admin and store. The
   migration adds tables and indices; it does not rewrite existing access.
4. With sandbox credentials and `AULE_MP_LIVE_MODE=0`, complete hosted test
   checkout and verify the signed callback, persisted receipt, email, return
   status and the verified buyer's reserved months. Use provider test accounts.
5. Confirm production account readiness and collector ID before live mode.
   Payment activation is independent of enrollment and temporary free access.
   Automated tests make no real charges.

### Turning the free days with a card on

1. With platform and worker on an image that has them, run once the statement in
   [Changing the schema](README.md#changing-the-schema) that lets a subscription
   be a `card_trial`. Until then the platform refuses the setting (step 3) and
   sells no free days, the team's own tries included (step 2): the card would be
   charged when they end and the family would have had neither the days nor the
   month. If the check is ever narrowed again with cards already left, the
   reconciliation fails, says so in the log, and recovers by itself once the
   statement is run.
2. Try a real card and a real month from a team account, with a tier that is not
   on sale, and go through the list below.
3. Set `card_trial_days` in the console. Null turns it off again: the days going
   on, the charges after them and the refunds asked for go on as they were bought.

**What only a real card proves.** The tests use a fake provider that does what
the documentation says. Nobody has seen these on the live account:

- That `POST /preapproval` takes `free_trial` in days on an agreement without a
  plan, and that the answer and `GET /preapproval/{id}` say it back as it was
  sent. If they do not, every `subscribe` with free days answers 503.
- Whether `/preapproval/search` says it. The code reads the agreement by its id
  because it may not.
- That the provider's own page shows nothing to pay today, the right day and the
  right amount.
- Whether leaving the card makes a payment of its own (none, or a small one it
  gives back), and whether that is among the agreement's invoices. One of another
  amount gives nothing and stops nothing, but its reconciliation is said to fail
  each time.
- That `next_payment_date` is there while the days run, and is the day it charges.
- When on that day the charge comes, and that it is approved within the day
  `plans::standing` waits for it. It is the first `authorized_payment`, for the
  whole month.
- That cancelling during the days charges nothing. The provider does not say so
  in writing; if it charges, that it is given back as above.
- What happens to a charge under way when the renewal is cancelled.
- What a failed charge looks like (`rejected`, or an invoice without a payment),
  how many times and for how long it is tried again, and whether the agreement is
  then `paused` or `cancelled`. An invoice without a payment tells nobody.
- That a refund is given: its status and for how long it is `in_process`, that a
  month paid with Yape or cash can be given back, and what the family gets back.
- What the provider answers without enough balance, and whether asking again
  under the same idempotency key is then a new try or the same refusal. If it is
  the same refusal, a refund that failed once has to be made by hand, in the
  provider's page, unless the key is made to change with the day. For that, see
  also what a second refund of a payment already given back answers.
- That a refund made by hand in the provider's page is seen as any other.

## Processing and recovery

A signed event is acknowledged after its job is durable. The worker reads the
resource from Mercado Pago, verifies seller, environment, reference, amount and
currency, then writes the receipt and entitlement in one locked transaction.
Payment IDs are unique; duplicate events do not extend paid time. Cancellation
keeps paid access. Full refunds and chargebacks revoke only their own period,
and stale approvals cannot bring it back. A month paid at once refunded in full,
or charged back, loses its month and its checkout says `refunded`.

The worker rotates through due checkouts every minute (up to 20), checking each
at most every 15 minutes. Recent device orders and active subscriptions recover
missed events; cancelled subscriptions remain polled for 90 days. Signed events
still cover older receipts. Logs contain identifiers and safe error categories,
not provider bodies, buyer details or credentials. An answer that does not fit
is told by its path and field (`/preapproval: auto_recurring.currency_id`).

A checkout's payments are all gone through before the first error is said, so one
that cannot be kept does not hide the next. A payment of another amount gives
nothing.

After an ambiguous creation timeout, retry searches by the original reference;
it never blindly creates another subscription. `/preapproval/search` ignores
`external_reference`: on 2026-12-30 a made-up one answered 200 with every
agreement of the account. The platform goes through the pages, keeps the one with
the checkout's reference and reads it by its id. It reads 100 pages of 100 at
most, so past 10,000 agreements, cancelled ones included, a search fails ("more
than 100 pages"). Long before that it is slow: one request for each 100. Of the
filters Mercado Pago documents, `payer_email` is the one that could narrow it:
the checkout keeps the address the agreement was made with, until the account is
erased. Try first that it is applied. `status` would hide an agreement that
changed, and there is no filter by date. An unresolved `creating` checkout
needs provider reconciliation/support before clearing it. Email jobs retry on
SMTP failure and track delivery state in the ledger. A process crash after SMTP
acceptance but before commit can repeat an email; it cannot duplicate access.

Deleting a family first stops renewal, or fails without deleting the account.
Financial and device delivery records remain independent of learner records;
plan contact data is cleared and the family link becomes null. No child data is
in the billing tables. These retained business records need the company's normal
retention and fulfillment process.

## Validation and rollout state

Local PostgreSQL tests cover receipt validation, concurrent duplicates, stale
updates after refunds, ambiguous creation recovery, cancellation, account
erasure, delivery coverage, free-period reservations, one-time redemption,
months paid at once (a month each, in turn, refused while a renewal may charge),
their reminders (each step once, none after the next month is paid), and the
free days with a card: bought as offered, begun once, charged after, cancelled,
told, given back and tried by the team.
Frontend tests cover signed forwarding, origin checks, server pricing and
untrusted payment redirects. **Mock-provider tests are not a live integration
certification.** Account verification and hosted provider tests are required
before enabling sales; record their result in the release PR.

References: [Checkout Pro preferences](https://www.mercadopago.com.pe/developers/es/reference/preferences/_checkout_preferences/post),
[pending subscriptions](https://www.mercadopago.com.pe/developers/es/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments),
[webhooks](https://www.mercadopago.com.pe/developers/es/docs/subscriptions/additional-content/your-integrations/notifications/webhooks),
[refunds](https://www.mercadopago.com.pe/developers/es/reference/online-payments/checkout-api-payments/create-refund/post),
[API](https://www.mercadopago.com.pe/developers/en/reference/online-payments/subscriptions/overview).
