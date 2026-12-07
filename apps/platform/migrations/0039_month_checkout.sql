-- A month paid once through Checkout Pro, with no renewal, is a checkout of
-- its own kind: it is paid like a device order and gives a month like a plan.
ALTER TABLE billing_checkouts DROP CONSTRAINT billing_kind;
ALTER TABLE billing_checkouts ADD CONSTRAINT billing_kind CHECK (kind IN ('plan', 'device', 'month'));
