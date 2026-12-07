-- A month of a plan paid at once through Checkout Pro, and the last reminder
-- of its end that was sent.
ALTER TABLE billing_checkouts DROP CONSTRAINT billing_kind;
ALTER TABLE billing_checkouts ADD CONSTRAINT billing_kind CHECK (kind IN ('plan', 'device', 'month'));
ALTER TABLE "subscriptions" ADD COLUMN "reminded" smallint;
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_reminded_check" CHECK ("reminded" BETWEEN 1 AND 3);
