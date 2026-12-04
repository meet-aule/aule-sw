-- Written by hand from the entities (src/entity/plan_tier.rs, subscription.rs,
-- billing_checkout.rs, family.rs), in the form `cargo run --example migration`
-- writes; tests/schema.rs checks that they agree.
CREATE TABLE "plan_tiers" ( "id" text NOT NULL PRIMARY KEY, "name" text NOT NULL, "price_cents" integer NOT NULL, "currency" text NOT NULL, "minutes_per_month" integer, "sessions_per_week" integer, "active" boolean NOT NULL, "position" integer NOT NULL, "created_at" timestamp with time zone NOT NULL, "updated_at" timestamp with time zone NOT NULL );
ALTER TABLE "subscriptions" ADD COLUMN "tier_id" text;
ALTER TABLE "subscriptions" ADD COLUMN "tier_name" text;
ALTER TABLE "subscriptions" ADD COLUMN "price_cents" integer;
ALTER TABLE "subscriptions" ADD COLUMN "minutes_per_month" integer;
ALTER TABLE "subscriptions" ADD COLUMN "sessions_per_week" integer;
ALTER TABLE "subscriptions" ADD CONSTRAINT "fk-subscriptions-tier_id" FOREIGN KEY ("tier_id") REFERENCES "plan_tiers" ("id") ON DELETE RESTRICT;
ALTER TABLE "billing_checkouts" ADD COLUMN "tier_id" text;
ALTER TABLE "billing_checkouts" ADD COLUMN "tier_name" text;
ALTER TABLE "billing_checkouts" ADD COLUMN "minutes_per_month" integer;
ALTER TABLE "billing_checkouts" ADD COLUMN "sessions_per_week" integer;
ALTER TABLE "billing_checkouts" ADD CONSTRAINT "fk-billing_checkouts-tier_id" FOREIGN KEY ("tier_id") REFERENCES "plan_tiers" ("id") ON DELETE RESTRICT;
ALTER TABLE "families" ADD COLUMN "beta_accepted_at" timestamp with time zone;
ALTER TABLE "families" ADD COLUMN "beta_accepted_by" text;

-- Written by hand: what a tier may hold, and its defaults. A null cap is no
-- cap. A tier is never deleted, only made inactive, so the subscriptions and
-- checkouts that name it keep reading it.
ALTER TABLE "plan_tiers"
  ALTER COLUMN "currency" SET DEFAULT 'PEN',
  ALTER COLUMN "active" SET DEFAULT true,
  ALTER COLUMN "position" SET DEFAULT 0,
  ALTER COLUMN "created_at" SET DEFAULT now(),
  ALTER COLUMN "updated_at" SET DEFAULT now(),
  ADD CONSTRAINT "plan_tiers_id_check" CHECK ("id" ~ '^[a-z][a-z0-9_-]{0,31}$'),
  ADD CONSTRAINT "plan_tiers_name_check" CHECK (length("name") BETWEEN 1 AND 60),
  ADD CONSTRAINT "plan_tiers_price_cents_check" CHECK ("price_cents" >= 0),
  ADD CONSTRAINT "plan_tiers_minutes_per_month_check" CHECK ("minutes_per_month" > 0),
  ADD CONSTRAINT "plan_tiers_sessions_per_week_check" CHECK ("sessions_per_week" > 0);

-- What a plan bought or granted gives is kept with it, as the tier was then:
-- changing the tier later changes what is bought from then on, not this.
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_price_cents_check" CHECK ("price_cents" >= 0),
  ADD CONSTRAINT "subscriptions_minutes_per_month_check" CHECK ("minutes_per_month" > 0),
  ADD CONSTRAINT "subscriptions_sessions_per_week_check" CHECK ("sessions_per_week" > 0);
ALTER TABLE "billing_checkouts"
  ADD CONSTRAINT "billing_checkouts_minutes_per_month_check" CHECK ("minutes_per_month" > 0),
  ADD CONSTRAINT "billing_checkouts_sessions_per_week_check" CHECK ("sessions_per_week" > 0);

-- The one plan there was: S/59 a month for three sessions in any seven days,
-- with no cap on hours. Every subscription and plan checkout from before is
-- on it, named so the tier cannot go while they do.
INSERT INTO "plan_tiers" ("id", "name", "price_cents", "currency", "minutes_per_month", "sessions_per_week", "active", "position")
VALUES ('paid', 'Monthly plan', 5900, 'PEN', NULL, 3, true, 0);
UPDATE "subscriptions"
SET "tier_id" = 'paid', "tier_name" = 'Monthly plan', "price_cents" = 5900, "sessions_per_week" = 3
WHERE "tier_id" IS NULL;
UPDATE "billing_checkouts"
SET "tier_id" = 'paid', "tier_name" = 'Monthly plan', "sessions_per_week" = 3
WHERE "kind" = 'plan' AND "tier_id" IS NULL;

-- Every family already here is in the beta: closing it later locks out only
-- the families that sign up after this migration and are not accepted.
UPDATE "families" SET "beta_accepted_at" = now() WHERE "beta_accepted_at" IS NULL;
